'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { extractFromImage, extractFromPdf } from '@/lib/ai'
import { getUsageSummary, meteredAiCall } from '@/lib/usage'
import type { Json, ExtractedItems } from '@/types/database'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getAuthUser() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user
}

async function verifyMembership(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string,
  userId: string
) {
  const { data: member } = await admin
    .from('members')
    .select('id, role')
    .eq('household_id', householdId)
    .eq('user_id', userId)
    .single()

  if (!member) return { error: 'You are not a member of this household' }
  return { member }
}

async function findOrCreateGroceryList(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string
) {
  const { data: existing } = await admin
    .from('lists')
    .select('id')
    .eq('household_id', householdId)
    .eq('is_default', true)
    .limit(1)

  if (existing && existing.length > 0) {
    return existing[0].id as string
  }

  const { data: namedList } = await admin
    .from('lists')
    .select('id')
    .eq('household_id', householdId)
    .ilike('name', 'grocery list')
    .limit(1)

  if (namedList && namedList.length > 0) {
    return namedList[0].id as string
  }

  const { data: newList, error } = await admin
    .from('lists')
    .insert({
      household_id: householdId,
      name: 'Grocery List',
      is_default: true,
      sort_order: 0,
    })
    .select('id')
    .single()

  if (error || !newList) {
    throw new Error(error?.message ?? 'Failed to create grocery list')
  }

  return newList.id as string
}

// ---------------------------------------------------------------------------
// Internal helper — processes a single import item without auth checks
// ---------------------------------------------------------------------------

async function _reviewImportItemInternal(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string,
  itemId: string,
  itemType: string,
  itemData: Record<string, unknown>,
  action: 'accept' | 'discard',
  editedData?: string
) {
  if (action === 'discard') {
    const { error } = await admin
      .from('import_items')
      .update({ status: 'discarded' })
      .eq('id', itemId)

    if (error) return { error: error.message }

    revalidatePath('/import')
    return { success: true }
  }

  // Accept: create entity based on type
  let data: Record<string, unknown>
  if (editedData) {
    try {
      data = JSON.parse(editedData) as Record<string, unknown>
    } catch {
      return { error: 'Invalid JSON in edited data' }
    }
    if (!data || typeof data !== 'object' || typeof data.title !== 'string' || !data.title) {
      return { error: 'Edited data must include a non-empty "title" string' }
    }
  } else {
    data = itemData
  }

  let targetId: string | null = null

  if (itemType === 'event') {
    const eventData = data as {
      title: string
      date?: string
      start_time?: string
      end_time?: string
      location?: string
      description?: string
      all_day?: boolean
    }

    const startTime = eventData.all_day
      ? `${eventData.date}T00:00:00`
      : `${eventData.date}T${eventData.start_time || '00:00'}:00`

    const endTime = eventData.end_time && eventData.date
      ? `${eventData.date}T${eventData.end_time}:00`
      : null

    const { data: event, error } = await admin
      .from('events')
      .insert({
        household_id: householdId,
        title: eventData.title,
        description: eventData.description || null,
        start_time: startTime,
        end_time: endTime,
        all_day: eventData.all_day ?? false,
        location: eventData.location || null,
      })
      .select('id')
      .single()

    if (error) return { error: error.message }
    targetId = event?.id ?? null
  } else if (itemType === 'task') {
    const taskData = data as {
      title: string
      description?: string
      category?: string
    }

    const { data: task, error } = await admin
      .from('tasks')
      .insert({
        household_id: householdId,
        title: taskData.title,
        description: taskData.description || null,
        category: taskData.category || null,
      })
      .select('id')
      .single()

    if (error) return { error: error.message }
    targetId = task?.id ?? null
  } else if (itemType === 'list_item') {
    const listItemData = data as {
      title: string
      list_name?: string
    }

    const listId = await findOrCreateGroceryList(admin, householdId)

    // Get max sort_order
    const { data: sortData } = await admin
      .from('list_items')
      .select('sort_order')
      .eq('list_id', listId)
      .order('sort_order', { ascending: false })
      .limit(1)

    const nextOrder = sortData && sortData.length > 0 ? sortData[0].sort_order + 1 : 0

    const { data: listItem, error } = await admin
      .from('list_items')
      .insert({
        list_id: listId,
        text: listItemData.title,
        sort_order: nextOrder,
      })
      .select('id')
      .single()

    if (error) return { error: error.message }
    targetId = listItem?.id ?? null
  }

  // Update import_items status + target_id
  const newStatus = editedData ? 'edited' : 'accepted'
  const { error: updateError } = await admin
    .from('import_items')
    .update({
      status: newStatus,
      target_id: targetId,
      ...(editedData ? { data: data as unknown as Json } : {}),
    })
    .eq('id', itemId)

  if (updateError) return { error: updateError.message }

  revalidatePath('/import')
  if (itemType === 'event') revalidatePath('/calendar')
  if (itemType === 'task') revalidatePath('/chores')
  if (itemType === 'list_item') revalidatePath('/lists')

  return { success: true, targetId }
}

// ---------------------------------------------------------------------------
// Upload & Process Import
// ---------------------------------------------------------------------------

export async function uploadAndProcessImport(formData: FormData) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const file = formData.get('file') as File | null

  if (!householdId) return { error: 'Household ID is required' }
  if (!file) return { error: 'File is required' }

  // Membership check
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  // The quota is claimed below, immediately around the AI call, rather than
  // here: this used to be a flat 10-imports-per-household-per-day count of
  // `imports` rows, which was both tier-blind and read-then-write racy. See
  // lib/usage.ts.

  // Validate file type
  const mimeType = file.type
  const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']
  if (!allowedTypes.includes(mimeType)) {
    return { error: 'Invalid file type. Accepted: JPEG, PNG, GIF, WebP, or PDF.' }
  }
  const isImage = mimeType.startsWith('image/')
  const isPdf = mimeType === 'application/pdf'

  // Validate file size (10 MB)
  if (file.size > 10 * 1024 * 1024) {
    return { error: 'File too large. Maximum size is 10MB.' }
  }

  // Determine extension
  const ext = isPdf ? 'pdf' : mimeType.split('/')[1] || 'bin'
  const uuid = crypto.randomUUID()
  const storagePath = `imports/${householdId}/${uuid}.${ext}`
  const source = isPdf ? 'pdf' : 'photo'

  // Upload to Supabase Storage
  const { error: uploadError } = await admin.storage
    .from('imports')
    .upload(storagePath, file, { contentType: mimeType, upsert: false })

  if (uploadError) return { error: uploadError.message }

  // Insert imports row
  const { data: importRow, error: insertError } = await admin
    .from('imports')
    .insert({
      household_id: householdId,
      uploaded_by: membership.member!.id,
      source,
      storage_path: storagePath,
      original_filename: file.name,
      status: 'processing',
    })
    .select()
    .single()

  if (insertError || !importRow) {
    return { error: insertError?.message ?? 'Failed to create import record' }
  }

  try {
    // Read file as base64
    const arrayBuffer = await file.arrayBuffer()
    const base64 = Buffer.from(arrayBuffer).toString('base64')

    const metered = await meteredAiCall(
      householdId,
      isImage ? 'magic_import_image' : 'magic_import_pdf',
      'member' in membership ? membership.member.id : null,
      () => (isImage ? extractFromImage(base64, mimeType) : extractFromPdf(base64))
    )

    if ('error' in metered) {
      // Mark the import row failed rather than leaving it stuck in
      // 'processing' — the row was created before the gate ran.
      await admin
        .from('imports')
        .update({ status: 'failed', error_message: metered.error.message })
        .eq('id', importRow.id)
      return { error: metered.error.message }
    }

    const extracted: ExtractedItems = metered.value

    // Insert import_items rows
    if (extracted.items.length > 0) {
      const itemRows = extracted.items.map((item) => ({
        import_id: importRow.id,
        item_type: item.type,
        data: item.data as unknown as Json,
        status: 'pending',
      }))

      const { error: itemsError } = await admin.from('import_items').insert(itemRows)
      if (itemsError) throw new Error(itemsError.message)
    }

    // Update import status to ready
    await admin
      .from('imports')
      .update({
        status: 'ready',
        extracted_data: extracted as unknown as Json,
      })
      .eq('id', importRow.id)

    revalidatePath('/import')
    return { importId: importRow.id }
  } catch (e) {
    // Set status to failed
    await admin
      .from('imports')
      .update({
        status: 'failed',
        error_message: (e as Error).message,
      })
      .eq('id', importRow.id)

    revalidatePath('/import')
    return { error: (e as Error).message }
  }
}

// ---------------------------------------------------------------------------
// Get Imports
// ---------------------------------------------------------------------------

export async function getImports(householdId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated', imports: [] }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error, imports: [] }

  const { data: imports, error } = await admin
    .from('imports')
    .select('*, import_items(id)')
    .eq('household_id', householdId)
    .order('created_at', { ascending: false })

  if (error) return { error: error.message, imports: [] }

  const result = (imports ?? []).map((imp) => ({
    ...imp,
    item_count: Array.isArray(imp.import_items) ? imp.import_items.length : 0,
    import_items: undefined,
  }))

  return { imports: result }
}

// ---------------------------------------------------------------------------
// Get Single Import
// ---------------------------------------------------------------------------

export async function getImport(importId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const { data: importRow, error } = await admin
    .from('imports')
    .select('*, import_items(*)')
    .eq('id', importId)
    .single()

  if (error || !importRow) return { error: 'Import not found' }

  // Verify membership
  const membership = await verifyMembership(admin, importRow.household_id, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  return { import: importRow }
}

// ---------------------------------------------------------------------------
// Review Import Item (public — authenticates per call)
// ---------------------------------------------------------------------------

export async function reviewImportItem(
  itemId: string,
  action: 'accept' | 'discard',
  editedData?: string
) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  // Fetch the import item + parent import
  const { data: item } = await admin
    .from('import_items')
    .select('*, imports!inner(household_id)')
    .eq('id', itemId)
    .single()

  if (!item) return { error: 'Import item not found' }

  const householdId = (item.imports as unknown as { household_id: string }).household_id

  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  return _reviewImportItemInternal(
    admin,
    householdId,
    itemId,
    item.item_type,
    item.data as Record<string, unknown>,
    action,
    editedData
  )
}

// ---------------------------------------------------------------------------
// Accept All Import Items
// ---------------------------------------------------------------------------

export async function acceptAllImportItems(importId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  // Fetch import + pending items
  const { data: importRow } = await admin
    .from('imports')
    .select('household_id')
    .eq('id', importId)
    .single()

  if (!importRow) return { error: 'Import not found' }

  const membership = await verifyMembership(admin, importRow.household_id, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  const { data: pendingItems } = await admin
    .from('import_items')
    .select('*')
    .eq('import_id', importId)
    .eq('status', 'pending')

  if (!pendingItems || pendingItems.length === 0) {
    await admin.from('imports').update({ status: 'completed' }).eq('id', importId)
    revalidatePath('/import')
    return { success: true, accepted: 0 }
  }

  let accepted = 0
  const errors: string[] = []

  for (const item of pendingItems) {
    const result = await _reviewImportItemInternal(
      admin,
      importRow.household_id,
      item.id,
      item.item_type,
      item.data as Record<string, unknown>,
      'accept'
    )
    if (result.success) {
      accepted++
    } else if (result.error) {
      errors.push(`${item.item_type}: ${result.error}`)
    }
  }

  // Update import status to completed
  await admin.from('imports').update({ status: 'completed' }).eq('id', importId)

  revalidatePath('/import')
  return { success: true, accepted, errors: errors.length > 0 ? errors : undefined }
}

// ---------------------------------------------------------------------------
// Get Remaining Imports
// ---------------------------------------------------------------------------

export async function getRemainingImports(householdId: string) {
  const user = await getAuthUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()
  const membership = await verifyMembership(admin, householdId, user.id)
  if ('error' in membership && !('member' in membership)) return { error: membership.error }

  // Counting `imports` rows answered a different question from the one the gate
  // asks — it counted uploads, including ones whose AI call never ran. Report
  // the meter the gate actually consults.
  const summary = await getUsageSummary(householdId)
  return {
    used: summary.magic_imports.used,
    limit: summary.magic_imports.limit,
    remaining: summary.magic_imports.remaining,
  }
}
