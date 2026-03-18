'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { encrypt, decrypt } from '@/lib/crypto'
import {
  exchangeInstacartCode,
  refreshInstacartToken,
  matchListItemsToProducts,
  createInstacartCart,
  type InstacartCartItem,
} from '@/lib/instacart'

// ---------------------------------------------------------------------------
// Auth helper
// ---------------------------------------------------------------------------

async function requireHouseholdMember(householdId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    throw new Error('Not authenticated')
  }

  const admin = createAdminClient()
  const { data: member } = await admin
    .from('members')
    .select('id, role, household_id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (!member) {
    throw new Error('You are not a member of this household')
  }

  return { user, member, admin }
}

// ---------------------------------------------------------------------------
// Connection management
// ---------------------------------------------------------------------------

/**
 * Get the active Instacart connection for this household/member.
 */
export async function getInstacartConnection(householdId: string) {
  const { member, admin } = await requireHouseholdMember(householdId)

  const { data: connection } = await admin
    .from('instacart_connections')
    .select('*')
    .eq('household_id', householdId)
    .eq('member_id', member.id)
    .eq('is_active', true)
    .limit(1)
    .single()

  return { connection: connection ?? null }
}

/**
 * Check if anyone in the household has an active Instacart connection.
 */
export async function getHouseholdInstacartConnection(householdId: string) {
  const { admin } = await requireHouseholdMember(householdId)

  const { data: connection } = await admin
    .from('instacart_connections')
    .select('*')
    .eq('household_id', householdId)
    .eq('is_active', true)
    .limit(1)
    .single()

  return { connected: !!connection }
}

/**
 * Complete OAuth flow: exchange code for tokens and store connection.
 * TODO: Called from the OAuth callback route once Instacart partnership is active.
 */
export async function connectInstacart(householdId: string, code: string) {
  const { member, admin } = await requireHouseholdMember(householdId)

  try {
    const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/api/instacart/callback`
    const tokens = await exchangeInstacartCode(code, redirectUri)

    // Encrypt tokens before storage
    const encryptedAccess = encrypt(tokens.access_token)
    const encryptedRefresh = encrypt(tokens.refresh_token)

    // Upsert connection
    const { error } = await admin
      .from('instacart_connections')
      .upsert(
        {
          household_id: householdId,
          member_id: member.id,
          oauth_token: encryptedAccess,
          oauth_refresh_token: encryptedRefresh,
          is_active: true,
        },
        { onConflict: 'household_id,member_id' }
      )

    if (error) {
      return { error: error.message }
    }

    revalidatePath('/household/settings')
    return { success: true }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to connect Instacart' }
  }
}

/**
 * Disconnect Instacart for the current member.
 */
export async function disconnectInstacart(householdId: string) {
  const { member, admin } = await requireHouseholdMember(householdId)

  const { error } = await admin
    .from('instacart_connections')
    .update({ is_active: false })
    .eq('household_id', householdId)
    .eq('member_id', member.id)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/household/settings')
  return { success: true }
}

// ---------------------------------------------------------------------------
// Token helpers
// ---------------------------------------------------------------------------

async function getDecryptedToken(householdId: string): Promise<{
  accessToken: string | null
  connectionId: string | null
}> {
  const admin = createAdminClient()

  const { data: connection } = await admin
    .from('instacart_connections')
    .select('id, oauth_token, oauth_refresh_token')
    .eq('household_id', householdId)
    .eq('is_active', true)
    .limit(1)
    .single()

  if (!connection?.oauth_token) {
    return { accessToken: null, connectionId: null }
  }

  try {
    const accessToken = decrypt(connection.oauth_token)
    return { accessToken, connectionId: connection.id }
  } catch {
    // Token may be expired — try refresh
    if (connection.oauth_refresh_token) {
      try {
        const refreshToken = decrypt(connection.oauth_refresh_token)
        const newTokens = await refreshInstacartToken(refreshToken)

        await admin
          .from('instacart_connections')
          .update({
            oauth_token: encrypt(newTokens.access_token),
            oauth_refresh_token: encrypt(newTokens.refresh_token),
          })
          .eq('id', connection.id)

        return { accessToken: newTokens.access_token, connectionId: connection.id }
      } catch {
        return { accessToken: null, connectionId: null }
      }
    }
    return { accessToken: null, connectionId: null }
  }
}

// ---------------------------------------------------------------------------
// Export to Instacart
// ---------------------------------------------------------------------------

/**
 * Match list items to Instacart products (preview before export).
 */
export async function previewInstacartExport(
  householdId: string,
  listId: string
): Promise<{
  items: InstacartCartItem[]
  error?: string
}> {
  await requireHouseholdMember(householdId)

  const { accessToken } = await getDecryptedToken(householdId)
  if (!accessToken) {
    return { items: [], error: 'Instacart not connected. Please connect in Settings.' }
  }

  const admin = createAdminClient()

  // Get unchecked list items
  const { data: listItems } = await admin
    .from('list_items')
    .select('text')
    .eq('list_id', listId)
    .eq('checked', false)
    .order('sort_order', { ascending: true })

  if (!listItems || listItems.length === 0) {
    return { items: [], error: 'No unchecked items in this list.' }
  }

  const matched = await matchListItemsToProducts(
    accessToken,
    listItems.map((i) => ({ text: i.text }))
  )

  return { items: matched }
}

/**
 * Preview export for a meal plan week's ingredients.
 */
export async function previewMealPlanInstacartExport(
  householdId: string,
  weekStart: string,
  weekEnd: string
): Promise<{
  items: InstacartCartItem[]
  error?: string
}> {
  await requireHouseholdMember(householdId)

  const { accessToken } = await getDecryptedToken(householdId)
  if (!accessToken) {
    return { items: [], error: 'Instacart not connected. Please connect in Settings.' }
  }

  const admin = createAdminClient()

  // Get meals for the week
  const { data: meals } = await admin
    .from('meals')
    .select('recipe_id')
    .eq('household_id', householdId)
    .gte('date', weekStart)
    .lte('date', weekEnd)

  if (!meals || meals.length === 0) {
    return { items: [], error: 'No meals planned for this week.' }
  }

  const recipeIds = meals
    .map((m) => m.recipe_id)
    .filter((id): id is string => id !== null)

  if (recipeIds.length === 0) {
    return { items: [], error: 'No recipes linked to this week\'s meals.' }
  }

  const { data: recipes } = await admin
    .from('recipes')
    .select('ingredients')
    .in('id', recipeIds)

  if (!recipes || recipes.length === 0) {
    return { items: [], error: 'No recipe ingredients found.' }
  }

  // Flatten ingredients from all recipes
  const allIngredients: { text: string }[] = []
  for (const recipe of recipes) {
    const ingredients = recipe.ingredients
    if (Array.isArray(ingredients)) {
      for (const ing of ingredients) {
        if (typeof ing === 'object' && ing !== null && 'item' in ing) {
          const item = ing as { item: string; quantity?: string; unit?: string }
          const text = [item.quantity, item.unit, item.item]
            .filter(Boolean)
            .join(' ')
          allIngredients.push({ text })
        }
      }
    }
  }

  if (allIngredients.length === 0) {
    return { items: [], error: 'No ingredients found in recipes.' }
  }

  const matched = await matchListItemsToProducts(accessToken, allIngredients)
  return { items: matched }
}

/**
 * Export a grocery list to Instacart — creates a cart and records the export.
 */
export async function exportListToInstacart(
  householdId: string,
  listId: string,
  selectedItems: { product_id: string; quantity: number; original_text: string }[]
) {
  const { member, admin } = await requireHouseholdMember(householdId)

  const { accessToken } = await getDecryptedToken(householdId)
  if (!accessToken) {
    return { error: 'Instacart not connected.' }
  }

  if (selectedItems.length === 0) {
    return { error: 'No items selected.' }
  }

  try {
    const cart = await createInstacartCart(accessToken, selectedItems)

    // Record the export
    const { data: exportRecord, error } = await admin
      .from('instacart_exports')
      .insert({
        household_id: householdId,
        list_id: listId,
        instacart_order_url: cart.checkout_url,
        status: 'exported',
        exported_by: member.id,
      })
      .select()
      .single()

    if (error) {
      return { error: error.message }
    }

    revalidatePath('/lists')
    return {
      success: true,
      export: exportRecord,
      checkout_url: cart.checkout_url,
      estimated_delivery: cart.estimated_delivery,
      total_cents: cart.total_cents,
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to create Instacart cart' }
  }
}

/**
 * Export meal plan ingredients to Instacart.
 */
export async function exportMealPlanToInstacart(
  householdId: string,
  mealPlanDate: string,
  selectedItems: { product_id: string; quantity: number; original_text: string }[]
) {
  const { member, admin } = await requireHouseholdMember(householdId)

  const { accessToken } = await getDecryptedToken(householdId)
  if (!accessToken) {
    return { error: 'Instacart not connected.' }
  }

  if (selectedItems.length === 0) {
    return { error: 'No items selected.' }
  }

  try {
    const cart = await createInstacartCart(accessToken, selectedItems)

    const { data: exportRecord, error } = await admin
      .from('instacart_exports')
      .insert({
        household_id: householdId,
        meal_plan_date: mealPlanDate,
        instacart_order_url: cart.checkout_url,
        status: 'exported',
        exported_by: member.id,
      })
      .select()
      .single()

    if (error) {
      return { error: error.message }
    }

    revalidatePath('/meals')
    return {
      success: true,
      export: exportRecord,
      checkout_url: cart.checkout_url,
      estimated_delivery: cart.estimated_delivery,
      total_cents: cart.total_cents,
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to create Instacart cart' }
  }
}

/**
 * Get export history for a household.
 */
export async function getInstacartExports(householdId: string) {
  const { admin } = await requireHouseholdMember(householdId)

  const { data: exports, error } = await admin
    .from('instacart_exports')
    .select('*')
    .eq('household_id', householdId)
    .order('created_at', { ascending: false })
    .limit(20)

  if (error) {
    return { error: error.message, exports: [] }
  }

  return { exports: exports ?? [] }
}

/**
 * Get a single export's status.
 */
export async function getInstacartExportStatus(exportId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const { data: exportRecord, error } = await admin
    .from('instacart_exports')
    .select('*')
    .eq('id', exportId)
    .single()

  if (error || !exportRecord) {
    return { error: 'Export not found' }
  }

  // Verify caller is a member of the export's household
  const { data: callerMember } = await admin
    .from('members')
    .select('id')
    .eq('household_id', exportRecord.household_id)
    .eq('user_id', user.id)
    .single()

  if (!callerMember) {
    return { error: 'You are not a member of this household' }
  }

  return { export: exportRecord }
}
