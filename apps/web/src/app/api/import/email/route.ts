import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { extractFromText } from '@/lib/ai'
import { timingSafeEqual } from 'crypto'
import type { Json } from '@/types/database'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST handler for inbound email webhooks (SendGrid Inbound Parse format).
 */
export async function POST(request: NextRequest) {
  // 1. Verify webhook secret from query param or header
  const webhookSecret = process.env.IMPORT_WEBHOOK_SECRET
  if (!webhookSecret) {
    console.error('IMPORT_WEBHOOK_SECRET not configured')
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 })
  }

  const paramSecret = request.nextUrl.searchParams.get('secret')
  const headerSecret = request.headers.get('x-webhook-secret')
  const providedSecret = paramSecret || headerSecret || ''

  // Use timing-safe comparison to prevent timing attacks
  const secretBuffer = Buffer.from(webhookSecret, 'utf8')
  const providedBuffer = Buffer.from(providedSecret, 'utf8')

  if (
    secretBuffer.length !== providedBuffer.length ||
    !timingSafeEqual(secretBuffer, providedBuffer)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    // 2. Parse multipart form data (SendGrid Inbound Parse format)
    const formData = await request.formData()
    const from = formData.get('from') as string | null
    const to = formData.get('to') as string | null
    const subject = formData.get('subject') as string | null
    const textBody = formData.get('text') as string | null
    const htmlBody = formData.get('html') as string | null

    if (!to) {
      // Silently drop — no target address
      return NextResponse.json({ ok: true })
    }

    const admin = createAdminClient()

    // 3. Look up email_forwarding table by the 'to' address
    // Extract email address from "Name <email>" format if needed
    const toAddress = to.includes('<')
      ? to.match(/<([^>]+)>/)?.[1] ?? to
      : to.trim()

    const { data: forwarding } = await admin
      .from('email_forwarding')
      .select('*')
      .eq('forwarding_address', toAddress.toLowerCase())
      .single()

    // 4. If not found or not active, return 200 (silently drop)
    if (!forwarding || !forwarding.is_active) {
      return NextResponse.json({ ok: true })
    }

    const householdId = forwarding.household_id

    // 4b. Rate limit: max 10 imports per household per day (all sources)
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())

    const { count: todayCount } = await admin
      .from('imports')
      .select('id', { count: 'exact', head: true })
      .eq('household_id', householdId)
      .gte('created_at', `${today}T00:00:00Z`)

    if ((todayCount ?? 0) >= 10) {
      console.log(`Email import rate-limited for household ${householdId} (${todayCount}/10 today)`)
      return NextResponse.json({ ok: true })
    }

    // 5. Create imports row with source 'email'
    const body = textBody || htmlBody || ''
    const originalFilename = subject ? `Email: ${subject}` : `Email from ${from || 'unknown'}`

    const { data: importRow, error: insertError } = await admin
      .from('imports')
      .insert({
        household_id: householdId,
        source: 'email',
        original_filename: originalFilename,
        status: 'processing',
      })
      .select()
      .single()

    if (insertError || !importRow) {
      console.error('Failed to create import record:', insertError)
      return NextResponse.json({ ok: true })
    }

    try {
      // 6. Store email body in Supabase Storage
      const storagePath = `imports/${householdId}/${importRow.id}.txt`
      const emailContent = [
        `From: ${from || 'unknown'}`,
        `Subject: ${subject || '(no subject)'}`,
        `Date: ${new Date().toISOString()}`,
        '',
        body,
      ].join('\n')

      await admin.storage
        .from('imports')
        .upload(storagePath, emailContent, {
          contentType: 'text/plain',
          upsert: false,
        })

      // Update storage_path on the import
      await admin
        .from('imports')
        .update({ storage_path: storagePath })
        .eq('id', importRow.id)

      // 7. Call extractFromText with body text + subject
      const extracted = await extractFromText(body, subject || undefined)

      // 8. Insert import_items
      if (extracted.items.length > 0) {
        const itemRows = extracted.items.map((item) => ({
          import_id: importRow.id,
          item_type: item.type,
          data: item.data as unknown as Json,
          status: 'pending',
        }))

        const { error: itemsError } = await admin.from('import_items').insert(itemRows)
        if (itemsError) {
          throw new Error(itemsError.message)
        }
      }

      // 9. Update import status to 'ready'
      await admin
        .from('imports')
        .update({
          status: 'ready',
          extracted_data: extracted as unknown as Json,
        })
        .eq('id', importRow.id)
    } catch (e) {
      // Set status to failed
      console.error('Email import processing failed:', e)
      await admin
        .from('imports')
        .update({
          status: 'failed',
          error_message: (e as Error).message,
        })
        .eq('id', importRow.id)
    }

    // 10. Return 200
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('Email webhook error:', e)
    // Always return 200 to prevent SendGrid retries
    return NextResponse.json({ ok: true })
  }
}
