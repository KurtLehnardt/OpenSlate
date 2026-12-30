import React from 'react'
import { Redirect } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeldCommands } from '../../../components/commands/HeldCommands'
import { PartBoundary } from '../../../components/PartBoundary'
import { TodayNotice } from '../../../components/today/TodayNotice'
import { TodayRetry } from '../../../components/today/TodayRetry'
import { TodayText } from '../../../components/today/TodayText'
import { TodayView } from '../../../components/today/TodayView'
import { useTodaySettings, useTodayTiles } from '../../../hooks/useTodaySettings'
import { CALENDAR_PATH } from '../../../lib/shell/route'
import { useAppTheme } from '../../../theme'

const LINE = { fontSize: 20, paddingHorizontal: 16, paddingVertical: 8 }

/** The Today tab. Where it is turned off the route still exists, and a link to it opens the calendar. */
export default function TodayScreen() {
  const { colors } = useAppTheme()
  const { show, notice, loading } = useTodaySettings()
  const tiles = useTodayTiles(show)
  if (!show && !loading) return <Redirect href={CALENDAR_PATH as never} />
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      {/* Above the page, which measures the room that is left. */}
      <PartBoundary scope="today-held" Watch={TodayRetry} fallback={<TodayText style={LINE}>What was said to Siri could not be shown.</TodayText>}>
        <HeldCommands />
      </PartBoundary>
      {notice ? <TodayNotice /> : null}
      {show && tiles ? (
        // For what the parts inside do not catch, so that the tabs and the notice stay.
        <PartBoundary scope="today" Watch={TodayRetry} fallback={<TodayText style={LINE}>Today could not be shown.</TodayText>}>
          <TodayView tileSettings={tiles} />
        </PartBoundary>
      ) : null}
    </SafeAreaView>
  )
}
