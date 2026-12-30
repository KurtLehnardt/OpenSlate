/**
 * The dinner tile when tonight is not planned (docs/specs/recipe-ideas.md 5.1): the idea that Meals shows first, one
 * reason, its warnings, "Plan it" and "Another idea". It is mounted only then, so that a planned dinner costs nothing.
 * Without an idea it draws `children`, the tile that says "Not planned".
 */
import React, { useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'
import { useIdeaSettings } from '../../hooks/useIdeaSettings'
import { useSuggestions } from '../../hooks/useSuggestions'
import { planAndTell } from '../../lib/recipe-ideas/plan-toast'
import { shownIdea, tileIdeaWords } from '../../lib/today/dinner'
import { buttonsStacked, type TodayMetrics } from '../../lib/today/layout'
import { TileButton, TileCard, TileHeading, TileOpen, tileText } from './TileCard'
import { TodayText } from './TodayText'
import { useTodayToast } from './TodayToasts'

const PLAN = 'Plan it'
const ANOTHER = 'Another idea'
/** A long title must be read from across the kitchen: it gets a third line, not smaller letters. */
const TITLE_LINES = 3

interface Props {
  metrics: TodayMetrics
  width: number
  /** As a tap on the words of the planned tile. */
  onOpen: () => void
  children: ReactNode
}

export function DinnerIdea(props: Props) {
  // Nothing of the suggestions is read while they are switched off.
  return useIdeaSettings()?.enabled ? <Suggested {...props} /> : <>{props.children}</>
}

function Suggested({ metrics, width, onOpen, children }: Props) {
  const { ideas, warnings, foodRules, planning, plan, undo, dinnerName, dinnerOn, today } = useSuggestions(true, true)
  const showToast = useTodayToast()
  const [chosen, setChosen] = useState<string | null>(null)
  const now = shownIdea(ideas, chosen)
  // While the dinner is written, and until the tile has read it, the idea stays as it is: "Not planned" must not come up
  // in between.
  const kept = useRef(now)
  if (!planning && !dinnerOn?.(today)) kept.current = now
  const shown = kept.current
  if (!shown) return <>{children}</>

  const { idea, next } = shown
  const settings = { warning: warnings.length > 0, foodRules }
  const words = tileIdeaWords(idea, settings)
  const stacked = buttonsStacked(metrics, width, next ? [PLAN, ANOTHER] : [PLAN])
  const planIt = () => void planAndTell({ idea, when: 'today', dinnerName, plan, undo, showToast })
  // The tile changes without a word, so VoiceOver is told the dish it shows now, and what to know before planning it.
  const another = (recipeId: string) => {
    setChosen(recipeId)
    const to = shownIdea(ideas, recipeId)?.idea
    if (to) AccessibilityInfo.announceForAccessibility([`${to.title}.`, ...tileIdeaWords(to, settings).warnings].join(' '))
  }

  return (
    <TileCard metrics={metrics}>
      <TileHeading metrics={metrics} icon="silverware-fork-knife" label={words.heading} lines={2} />
      <TileOpen metrics={metrics} label={words.label} hint="Opens the meal planner" onPress={onOpen}>
        <TodayText style={[tileText(metrics.size.dish), styles.dish]} numberOfLines={metrics.uncut ? undefined : TITLE_LINES}>
          {idea.title}
        </TodayText>
        {words.reason ? <TodayText style={tileText(metrics.size.sides)}>{words.reason}</TodayText> : null}
        {/* No line limit, and below a title that has one: a long title never pushes a warning away. */}
        {words.warnings.map((text) => (
          <TodayText key={text} style={[tileText(metrics.size.sides), styles.warning]}>
            {text}
          </TodayText>
        ))}
      </TileOpen>
      <View style={[stacked ? styles.stacked : styles.row, { gap: metrics.tileGap, marginTop: metrics.tile.gap }]}>
        <TileButton metrics={metrics} strong text={PLAN} label={PLAN} hint={`Plans ${idea.title} for tonight`} onPress={planIt} disabled={planning} busy={planning} />
        {next ? <TileButton metrics={metrics} text={ANOTHER} label={ANOTHER} onPress={() => another(next)} disabled={planning} /> : null}
      </View>
    </TileCard>
  )
}

const styles = StyleSheet.create({
  dish: { fontWeight: '700' },
  warning: { fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center' },
  stacked: { alignItems: 'flex-start' },
})
