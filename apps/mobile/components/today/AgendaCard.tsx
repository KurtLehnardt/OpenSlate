import React, { memo, useSyncExternalStore, type ReactNode } from 'react'
import { TouchableOpacity, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { Text } from '../ui/Text'
import { MemberAvatarStack } from '../household/MemberAvatarStack'
import type { CalendarEventData } from '../../hooks/queries/useEventsQuery'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import type { AgendaCard as Card } from '../../lib/today/agenda'
import type { TodayClock } from '../../lib/today/clock'
import { MAX_AVATARS } from '../../lib/today/layout'
import { cardDetail, cardSentence, nextLabel, untilText } from '../../lib/today/words'
import { useAppTheme } from '../../theme'
import { linesOf, type AgendaPart } from './AgendaRows'
import type { TodayStyles } from './styles'

interface CardFrameProps {
  label: string
  /** The rest of the VoiceOver label. */
  sentence: string
  onPress: () => void
  styles: TodayStyles
  avatars: ReactNode
  children: ReactNode
}

function CardFrame({ label, sentence, onPress, styles, avatars, children }: CardFrameProps) {
  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${sentence}`}
      accessibilityHint="Opens the event"
    >
      <View style={styles.cardHead}>
        <Text style={[styles.cardLabel, styles.words]} maxFontSizeMultiplier={MAX_TOTAL_TEXT_SCALE}>
          {label}
        </Text>
        {avatars}
      </View>
      {children}
    </TouchableOpacity>
  )
}

/**
 * The card with the countdown. This is one of the two parts of the screen that are drawn each minute (the other is the
 * clock): its title, details and avatars come ready made and stay.
 */
export function NextLabel({ clock, start, ...frame }: Omit<CardFrameProps, 'label'> & { clock: TodayClock; start: number }) {
  const minute = useSyncExternalStore(clock.subscribeMinute, clock.minute)
  return <CardFrame {...frame} label={nextLabel(start, minute)} />
}

interface AgendaCardProps extends AgendaPart {
  card: Card<CalendarEventData>
  clock: TodayClock
  today: string
  /** Today has all-day events, so "nothing planned" would not be true. */
  hasAllDay: boolean
}

/** The large card: the next event, the one that is on when nothing more starts, or that the day is free (3.4, 3.5). */
export const AgendaCard = memo(function AgendaCard({ card, clock, today, hasAllDay, metrics, styles, formatHHmm, onOpen }: AgendaCardProps) {
  const { colors } = useAppTheme()
  if (!('event' in card)) {
    return (
      <View style={styles.calm}>
        <MaterialCommunityIcons
          name="white-balance-sunny"
          size={metrics.calm.icon}
          color={colors.primaryDark}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
        <Text style={styles.calmTitle} maxFontSizeMultiplier={MAX_TOTAL_TEXT_SCALE}>
          {card.kind === 'over' ? 'Nothing more today' : hasAllDay ? 'Nothing else today' : 'Nothing planned today'}
        </Text>
      </View>
    )
  }
  const { event } = card
  const detail = cardDetail(card, formatHHmm)
  const frame = {
    sentence: cardSentence(card, formatHHmm),
    onPress: () => onOpen(event),
    styles,
    avatars: event.assignees?.length ? <MemberAvatarStack members={event.assignees} size={metrics.size.cardAvatar} max={MAX_AVATARS} /> : null,
    children: (
      <>
        <Text style={styles.cardTitle} numberOfLines={linesOf(metrics, 2)} maxFontSizeMultiplier={MAX_TOTAL_TEXT_SCALE}>
          {event.title}
        </Text>
        {detail ? (
          <Text style={styles.cardDetail} numberOfLines={linesOf(metrics, 1)} maxFontSizeMultiplier={MAX_TOTAL_TEXT_SCALE}>
            {detail}
          </Text>
        ) : null}
      </>
    ),
  }
  return card.kind === 'next' ? (
    <NextLabel {...frame} clock={clock} start={card.start} />
  ) : (
    <CardFrame {...frame} label={`Now, ${untilText(event, today, formatHHmm)}`} />
  )
})
