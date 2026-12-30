import React from 'react'
import { Redirect } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeldCommands } from '../../../components/commands/HeldCommands'
import { TodayNotice } from '../../../components/today/TodayNotice'
import { TodayView } from '../../../components/today/TodayView'
import { useTodaySettings, useTodayTiles } from '../../../hooks/useTodaySettings'
import { CALENDAR_PATH } from '../../../lib/shell/route'
import { useAppTheme } from '../../../theme'

/** The Today tab. Where it is turned off the route still exists, and a link to it opens the calendar. */
export default function TodayScreen() {
  const { colors } = useAppTheme()
  const { show, notice, loading } = useTodaySettings()
  const tiles = useTodayTiles(show)
  if (!show && !loading) return <Redirect href={CALENDAR_PATH as never} />
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      {/* Above the page, which measures the room that is left. */}
      <HeldCommands />
      {notice ? <TodayNotice /> : null}
      {show && tiles ? <TodayView tileSettings={tiles} /> : null}
    </SafeAreaView>
  )
}
