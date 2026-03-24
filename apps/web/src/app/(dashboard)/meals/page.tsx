import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { MealsView } from '@/components/meals/meals-view'
import type { GroceryService } from '@/lib/grocery'
import { isE2ETestMode } from '@/lib/e2e-helpers'

export default async function MealsPage() {
  if (isE2ETestMode()) {
    const now = new Date()
    const dayOfWeek = now.getDay()
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
    const monday = new Date(now)
    monday.setDate(now.getDate() + mondayOffset)
    const weekStart = monday.toISOString().split('T')[0]
    return (
      <MealsView
        initialMeals={[]}
        initialRecipes={[]}
        householdId="e2e-household-001"
        initialWeekStart={weekStart}
      />
    )
  }

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('id, household_id')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) redirect('/household/create')

  const householdId = member.household_id

  // Compute current week start (Monday)
  const now = new Date()
  const dayOfWeek = now.getDay() // 0=Sun, 1=Mon...
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
  const monday = new Date(now)
  monday.setDate(now.getDate() + mondayOffset)
  const weekStart = monday.toISOString().split('T')[0]

  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  const weekEnd = sunday.toISOString().split('T')[0]

  // Parallelize independent DB queries
  const [{ data: householdData }, { data: rawMeals }, { data: recipes }] = await Promise.all([
    admin
      .from('households')
      .select('settings')
      .eq('id', householdId)
      .single(),
    admin
      .from('meals')
      .select('*')
      .eq('household_id', householdId)
      .gte('date', weekStart)
      .lte('date', weekEnd)
      .order('date', { ascending: true }),
    admin
      .from('recipes')
      .select('*')
      .eq('household_id', householdId)
      .order('created_at', { ascending: false }),
  ])

  const householdSettings = householdData?.settings as Record<string, unknown> | null
  const preferredDeliveryService = (householdSettings?.preferred_delivery_service as GroceryService) ?? 'walmart'

  // Build recipe lookup for meal display
  const recipeMap = new Map((recipes ?? []).map((r) => [r.id, { id: r.id, title: r.title }]))

  const meals = (rawMeals ?? []).map((m) => ({
    ...m,
    recipe: m.recipe_id ? recipeMap.get(m.recipe_id) ?? null : null,
  }))

  return (
    <MealsView
      initialMeals={meals}
      initialRecipes={recipes ?? []}
      householdId={householdId}
      initialWeekStart={weekStart}
      preferredDeliveryService={preferredDeliveryService}
    />
  )
}
