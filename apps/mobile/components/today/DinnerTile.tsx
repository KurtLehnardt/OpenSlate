/**
 * Tonight's dinner (docs/specs/today-screen.md 3.3 to 3.5): the dish, its side dishes and who it is for. When none is
 * planned, a suggestion (DinnerIdea.tsx), or "Not planned" and the way to plan it. What it shows of a planned dinner is
 * left out of the agenda, and nothing of it while the dinner category is hidden.
 */
import React, { memo } from 'react'
import { StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useDinnerShown, usePlannedDinner } from '../../hooks/useTodayDinner'
import { dayKeyLabel } from '../../lib/dates'
import { categoryTint } from '../../lib/meal-plan/categories'
import { cellSentence } from '../../lib/meal-sheet'
import { dinnerWords } from '../../lib/today/dinner'
import { buttonBelow, MAX_AVATARS } from '../../lib/today/layout'
import { useAppTheme } from '../../theme'
import { MemberAvatarStack } from '../household/MemberAvatarStack'
import { DinnerIdea } from './DinnerIdea'
import type { TileProps, TodayTile } from './tile'
import { TileButton, TileCard, TileHeading, TileOpen, tileText, TileUnread, TileWaiting } from './TileCard'
import { TodayText } from './TodayText'

const NOT_PLANNED = 'Not planned'

function DinnerTileView({ today, metrics, width }: TileProps) {
  const router = useRouter()
  const { colors } = useAppTheme()
  const { category, slot, read } = usePlannedDinner(today)

  const open = () => router.navigate(`/(tabs)/meals?week=${today}` as never)
  const hint = 'Opens the meal planner'
  const lines = (n: number) => (metrics.uncut ? undefined : n)
  const heading = <TileHeading metrics={metrics} icon="silverware-fork-knife" label={category.name} tone={slot ? 'textPrimary' : 'textSecondary'} />

  if (slot) {
    const { titles, sides } = dinnerWords(slot, category.name)
    const dishes = slot.dishes.map((d, i) => ({ ...d, title: titles[i]! }))
    return (
      <TileCard metrics={metrics} tint={categoryTint(colors, category)}>
        {heading}
        <TileOpen metrics={metrics} label={cellSentence(category.name, dayKeyLabel(today), dishes, slot.members.map((m) => m.name))} hint={hint} onPress={open}>
          <TodayText style={[tileText(metrics.size.dish), styles.dish]} numberOfLines={lines(2)}>
            {titles[0]}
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
  const notPlanned = (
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
  if (read.failed || !read.answered) return notPlanned
  // A new day starts again with the first idea.
  return (
    <DinnerIdea key={today} metrics={metrics} width={width} onOpen={open}>
      {notPlanned}
    </DinnerIdea>
  )
}

export const dinnerTile: TodayTile = { name: 'dinner', label: 'Dinner', column: 'right', useTile: useDinnerShown, Tile: memo(DinnerTileView) }

const styles = StyleSheet.create({
  dish: { fontWeight: '700' },
  message: { fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center' },
  stacked: { alignItems: 'flex-start' },
  fill: { flex: 1 },
})
