import React, { useEffect, useMemo } from 'react'
import { AccessibilityInfo, Platform, StyleSheet, TouchableOpacity, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useAnswerTodayNotice } from '../../hooks/useTodaySettings'
import { CALENDAR_PATH } from '../../lib/shell/route'
import { todayNoticeText } from '../../lib/today/settings'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { TodayText } from './TodayText'


/**
 * Says once that a shared display now opens on Today, and offers the calendar instead (docs/specs/today-screen.md 5.3).
 * It stays until one of its buttons is tapped, also after a restart, because on the wall nobody may be there to read it.
 * It is announced when it appears (VoiceOver; Android's live region speaks it), as components/tasks/DeviceModeNotice.tsx is.
 */
export function TodayNotice({ moreOnToday }: { moreOnToday: boolean }) {
  const { colors } = useAppTheme()
  // Read from close by there, and the page below needs the room.
  const styles = useMemo(() => makeStyles(colors, moreOnToday ? 17 : 20), [colors, moreOnToday])
  const text = todayNoticeText(moreOnToday)
  const router = useRouter()
  const answer = useAnswerTodayNotice()
  useEffect(() => {
    if (Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(text)
  }, [text])
  const openOnCalendar = () => {
    void answer('calendar')
    router.navigate(CALENDAR_PATH as never)
  }
  return (
    <View style={styles.notice} accessibilityRole="summary" accessibilityLiveRegion="polite" testID="today-notice">
      <TodayText style={styles.text}>{text}</TodayText>
      <View style={styles.actions}>
        <TouchableOpacity style={styles.action} onPress={openOnCalendar} accessibilityRole="button" accessibilityLabel="Open on Calendar">
          <TodayText tone="primaryDark" style={styles.actionText}>
            Open on Calendar
          </TodayText>
        </TouchableOpacity>
        <TouchableOpacity style={styles.action} onPress={() => void answer('today')} accessibilityRole="button" accessibilityLabel="Keep Today">
          <TodayText tone="primaryDark" style={styles.actionText}>
            Keep Today
          </TodayText>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const makeStyles = (colors: Palette, fontSize: number) =>
  StyleSheet.create({
    notice: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: 16,
      marginHorizontal: 16,
      marginTop: 8,
      paddingHorizontal: 16,
      paddingVertical: 4,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    text: { flexGrow: 1, flexShrink: 1, flexBasis: 280, fontSize, paddingVertical: 6 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 24 },
    action: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, justifyContent: 'center' },
    actionText: { fontSize: Math.min(18, fontSize), fontWeight: '600' },
  })
