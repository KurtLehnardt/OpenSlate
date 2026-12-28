/**
 * Tonight's dinner (docs/specs/today-screen.md 3.3 to 3.5): the dish, its side dishes and who it is for, or "Not
 * planned" and the way to plan it. What it shows is left out of the agenda, and nothing of it while the dinner
 * category is hidden.
 */
import React, { memo, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useMealSeriesQuery } from '../../hooks/queries/useMealSeriesQuery'
import { useMealsQuery } from '../../hooks/queries/useMealsQuery'
import { dayKeyLabel } from '../../lib/dates'
import { mealSlotTime } from '../../lib/meal-event-time'
import { occurrencesBySlot, slotKeyOf, slotView } from '../../lib/meal-repeat'
import { categoriesOf, categoryTint, type MealCategory } from '../../lib/meal-plan/categories'
import { cellSentence } from '../../lib/meal-sheet'
import { dinnerEvents, sidesLine } from '../../lib/today/dinner'
import { buttonBelow, MAX_AVATARS } from '../../lib/today/layout'
import { useAppTheme } from '../../theme'
import { MemberAvatarStack } from '../household/MemberAvatarStack'
import type { ShownTile, TileProps, TodayTile } from './tile'
import { TileButton, TileCard, TileHeading, TileOpen, tileText, TileUnread, TileWaiting, useTileRead } from './TileCard'
import { TodayText } from './TodayText'

const NOT_PLANNED = 'Not planned'
/** The tile says nothing about diets: the meal planner does. */
const NO_RECIPES: Parameters<typeof slotView>[0]['recipesById'] = new Map()

/** There are always four categories. */
const dinnerOf = (settings: unknown): MealCategory => categoriesOf(settings).find((c) => c.key === 'dinner')!

function useDinnerTile(on: boolean): ShownTile | null {
  const { household, timezone } = useHousehold()
  const { name, hidden } = dinnerOf(household?.settings)
  const time = mealSlotTime(household?.settings, 'dinner')
  const shown = on && !hidden
  return useMemo(() => (shown ? { leftOut: dinnerEvents({ name, time, timezone }) } : null), [shown, name, time, timezone])
}

function DinnerTileView({ today, metrics, width }: TileProps) {
  const router = useRouter()
  const { colors } = useAppTheme()
  const { household, members } = useHousehold()
  const meals = useMealsQuery(today, today)
  const series = useMealSeriesQuery(today, today)
  const read = useTileRead([meals, series])
  const settings = household?.settings
  const category = dinnerOf(settings)
  const slot = useMemo(() => {
    if (!meals.data || !series.data) return null
    const ids = members.map((m) => m.id)
    return slotView({
      meal: meals.data.find((m) => m.date === today && m.meal_type === 'dinner'),
      series: occurrencesBySlot(series.data, today, today).get(slotKeyOf(today, 'dinner')) ?? [],
      recipesById: NO_RECIPES,
      settings,
      members,
      selection: [],
      activeMemberIds: ids,
    })
  }, [meals.data, series.data, today, settings, members])

  const open = () => router.navigate(`/(tabs)/meals?week=${today}` as never)
  const hint = 'Opens the meal planner'
  const lines = (n: number) => (metrics.uncut ? undefined : n)
  const heading = <TileHeading metrics={metrics} icon="silverware-fork-knife" label={category.name} tone={slot ? 'textPrimary' : 'textSecondary'} />

  if (slot) {
    const titled = (d: (typeof slot.dishes)[number]) => d.title.trim() || category.name
    const dishes = slot.dishes.map((d) => ({ ...d, title: titled(d) }))
    const sides = sidesLine(slot.rows.map((r) => r.dishes.map(titled)))
    return (
      <TileCard metrics={metrics} tint={categoryTint(colors, category)}>
        {heading}
        <TileOpen metrics={metrics} label={cellSentence(category.name, dayKeyLabel(today), dishes, slot.members.map((m) => m.name))} hint={hint} onPress={open}>
          <TodayText style={[tileText(metrics.size.dish), styles.dish]} numberOfLines={lines(2)}>
            {dishes[0]!.title}
          </TodayText>
          {/* Another meal has a line's room of its own, so that its name is not cut away. */}
          {sides ? (
            <TodayText style={tileText(metrics.size.sides)} numberOfLines={lines(slot.rows.length > 1 ? 2 : 1)}>
              {sides}
            </TodayText>
          ) : null}
          {/* Below the words, so that it takes no room from the dish. The label above names them. */}
          {slot.members.length > 0 ? (
            <View style={{ marginTop: metrics.tile.gap }}>
              <MemberAvatarStack members={slot.members} size={metrics.avatar} max={MAX_AVATARS} fixed />
            </View>
          ) : null}
        </TileOpen>
      </TileCard>
    )
  }

  const below = buttonBelow(metrics, width, [{ text: NOT_PLANNED, size: metrics.size.message }], { text: 'Plan' })
  return (
    <TileCard metrics={metrics}>
      {heading}
      {read.failed ? (
        <TileUnread metrics={metrics} what="dinner" read={read} />
      ) : !read.answered ? (
        <TileWaiting metrics={metrics} what="dinner" />
      ) : (
        <View style={[below ? styles.stacked : styles.row, { gap: metrics.tileGap }]}>
          <TileOpen metrics={metrics} label={`${category.name}: ${NOT_PLANNED}`} hint={hint} onPress={open} style={below ? undefined : styles.fill}>
            <TodayText style={[tileText(metrics.size.message), styles.message]}>{NOT_PLANNED}</TodayText>
          </TileOpen>
          <TileButton metrics={metrics} text="Plan" label={`Plan ${category.name}`} onPress={open} />
        </View>
      )}
    </TileCard>
  )
}

export const dinnerTile: TodayTile = { name: 'dinner', label: 'Dinner', column: 'right', useTile: useDinnerTile, Tile: memo(DinnerTileView) }

const styles = StyleSheet.create({
  dish: { fontWeight: '700' },
  message: { fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center' },
  stacked: { alignItems: 'flex-start' },
  fill: { flex: 1 },
})
