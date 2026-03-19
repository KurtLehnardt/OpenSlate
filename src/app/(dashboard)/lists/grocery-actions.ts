'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { encrypt, decrypt } from '@/lib/crypto'
import {
  exchangeGroceryCode,
  refreshGroceryToken,
  matchListItemsToProducts,
  normalizeGroceryItems,
  createGroceryCart,
  type GroceryCartItem,
  type GroceryService,
  type NormalizedItem,
} from '@/lib/grocery'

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

export async function getGroceryConnection(householdId: string) {
  const { member, admin } = await requireHouseholdMember(householdId)

  const { data: connection } = await admin
    .from('walmart_connections')
    .select('*')
    .eq('household_id', householdId)
    .eq('member_id', member.id)
    .eq('is_active', true)
    .limit(1)
    .single()

  return { connection: connection ?? null }
}

export async function getHouseholdGroceryConnection(householdId: string) {
  const { admin } = await requireHouseholdMember(householdId)

  const { data: connection } = await admin
    .from('walmart_connections')
    .select('*')
    .eq('household_id', householdId)
    .eq('is_active', true)
    .limit(1)
    .single()

  return { connected: !!connection }
}

export async function connectGrocery(householdId: string, code: string) {
  const { member, admin } = await requireHouseholdMember(householdId)

  try {
    const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/api/grocery/callback`
    const tokens = await exchangeGroceryCode(code, redirectUri)

    const encryptedAccess = encrypt(tokens.access_token)
    const encryptedRefresh = encrypt(tokens.refresh_token)

    const { error } = await admin
      .from('walmart_connections')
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
    return { error: err instanceof Error ? err.message : 'Failed to connect grocery service' }
  }
}

export async function disconnectGrocery(householdId: string) {
  const { member, admin } = await requireHouseholdMember(householdId)

  const { error } = await admin
    .from('walmart_connections')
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
    .from('walmart_connections')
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
    if (connection.oauth_refresh_token) {
      try {
        const refreshToken = decrypt(connection.oauth_refresh_token)
        const newTokens = await refreshGroceryToken(refreshToken)

        await admin
          .from('walmart_connections')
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
// Get household's preferred delivery service
// ---------------------------------------------------------------------------

export async function getPreferredDeliveryService(householdId: string): Promise<GroceryService> {
  const { admin } = await requireHouseholdMember(householdId)

  const { data: household } = await admin
    .from('households')
    .select('settings')
    .eq('id', householdId)
    .single()

  const settings = household?.settings as Record<string, unknown> | null
  const service = settings?.preferred_delivery_service as string | undefined
  if (service === 'walmart' || service === 'instacart' || service === 'amazon_fresh' || service === 'none') {
    return service
  }
  return 'walmart'
}

// ---------------------------------------------------------------------------
// Export to grocery service
// ---------------------------------------------------------------------------

export async function previewGroceryExport(
  householdId: string,
  listId: string
): Promise<{
  items: GroceryCartItem[]
  normalizedItems?: NormalizedItem[]
  error?: string
}> {
  await requireHouseholdMember(householdId)

  const { accessToken } = await getDecryptedToken(householdId)
  if (!accessToken) {
    return { items: [], error: 'Grocery service not connected. Please connect in Settings.' }
  }

  const admin = createAdminClient()

  const { data: listItems } = await admin
    .from('list_items')
    .select('text')
    .eq('list_id', listId)
    .eq('checked', false)
    .order('sort_order', { ascending: true })

  if (!listItems || listItems.length === 0) {
    return { items: [], error: 'No unchecked items in this list.' }
  }

  const rawTexts = listItems.map((i) => i.text)

  // Try AI normalization first, fall back to naive matching
  try {
    const normalized = await normalizeGroceryItems(rawTexts)
    // Convert normalized items to GroceryCartItems for backward compat
    const cartItems: GroceryCartItem[] = normalized.map((ni, idx) => ({
      product: {
        id: `ai_prod_${idx}`,
        name: ni.productName,
        image_url: '/placeholder-product.png',
        price_cents: Math.round(ni.estimatedPrice * 100),
        unit: ni.unit,
        in_stock: true,
      },
      quantity: ni.quantity,
      original_item_text: ni.originalItems.join(', '),
    }))
    return { items: cartItems, normalizedItems: normalized }
  } catch (err) {
    console.error('[grocery] AI normalization failed, falling back to naive matching:', err)
    // Fallback to naive matching
    const matched = await matchListItemsToProducts(
      accessToken,
      listItems.map((i) => ({ text: i.text }))
    )
    return { items: matched }
  }
}

export async function previewMealPlanGroceryExport(
  householdId: string,
  weekStart: string,
  weekEnd: string
): Promise<{
  items: GroceryCartItem[]
  normalizedItems?: NormalizedItem[]
  error?: string
}> {
  await requireHouseholdMember(householdId)

  const { accessToken } = await getDecryptedToken(householdId)
  if (!accessToken) {
    return { items: [], error: 'Grocery service not connected. Please connect in Settings.' }
  }

  const admin = createAdminClient()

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

  const rawTexts = allIngredients.map((i) => i.text)

  // Try AI normalization first, fall back to naive matching
  try {
    const normalized = await normalizeGroceryItems(rawTexts)
    const cartItems: GroceryCartItem[] = normalized.map((ni, idx) => ({
      product: {
        id: `ai_prod_${idx}`,
        name: ni.productName,
        image_url: '/placeholder-product.png',
        price_cents: Math.round(ni.estimatedPrice * 100),
        unit: ni.unit,
        in_stock: true,
      },
      quantity: ni.quantity,
      original_item_text: ni.originalItems.join(', '),
    }))
    return { items: cartItems, normalizedItems: normalized }
  } catch (err) {
    console.error('[grocery] AI normalization failed for meal plan, falling back:', err)
    const matched = await matchListItemsToProducts(accessToken, allIngredients)
    return { items: matched }
  }
}

export async function exportListToGrocery(
  householdId: string,
  listId: string,
  selectedItems: { product_id: string; quantity: number; original_text: string }[]
) {
  const { member, admin } = await requireHouseholdMember(householdId)

  const { accessToken } = await getDecryptedToken(householdId)
  if (!accessToken) {
    return { error: 'Grocery service not connected.' }
  }

  if (selectedItems.length === 0) {
    return { error: 'No items selected.' }
  }

  const service = await getPreferredDeliveryService(householdId)

  try {
    const cart = await createGroceryCart(accessToken, selectedItems, service)

    const { data: exportRecord, error } = await admin
      .from('walmart_exports')
      .insert({
        household_id: householdId,
        list_id: listId,
        walmart_order_url: cart.checkout_url,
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
    return { error: err instanceof Error ? err.message : 'Failed to create grocery cart' }
  }
}

export async function exportMealPlanToGrocery(
  householdId: string,
  mealPlanDate: string,
  selectedItems: { product_id: string; quantity: number; original_text: string }[]
) {
  const { member, admin } = await requireHouseholdMember(householdId)

  const { accessToken } = await getDecryptedToken(householdId)
  if (!accessToken) {
    return { error: 'Grocery service not connected.' }
  }

  if (selectedItems.length === 0) {
    return { error: 'No items selected.' }
  }

  const service = await getPreferredDeliveryService(householdId)

  try {
    const cart = await createGroceryCart(accessToken, selectedItems, service)

    const { data: exportRecord, error } = await admin
      .from('walmart_exports')
      .insert({
        household_id: householdId,
        meal_plan_date: mealPlanDate,
        walmart_order_url: cart.checkout_url,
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
    return { error: err instanceof Error ? err.message : 'Failed to create grocery cart' }
  }
}

export async function getGroceryExports(householdId: string) {
  const { admin } = await requireHouseholdMember(householdId)

  const { data: exports, error } = await admin
    .from('walmart_exports')
    .select('*')
    .eq('household_id', householdId)
    .order('created_at', { ascending: false })
    .limit(20)

  if (error) {
    return { error: error.message, exports: [] }
  }

  return { exports: exports ?? [] }
}

export async function getGroceryExportStatus(exportId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const { data: exportRecord, error } = await admin
    .from('walmart_exports')
    .select('*')
    .eq('id', exportId)
    .single()

  if (error || !exportRecord) {
    return { error: 'Export not found' }
  }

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
