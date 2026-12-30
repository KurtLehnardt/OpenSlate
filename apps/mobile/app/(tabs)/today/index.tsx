import React from 'react'
import { View } from 'react-native'
import { Redirect } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeldCommands } from '../../../components/commands/HeldCommands'
import { PartBoundary } from '../../../components/PartBoundary'
import { MoreButton } from '../../../components/today/MoreButton'
import { TodayNotice } from '../../../components/today/TodayNotice'
import { TodayRetry } from '../../../components/today/TodayRetry'
import { TodayText } from '../../../components/today/TodayText'
import { TodayView } from '../../../components/today/TodayView'
import { useTodaySettings, useTodayTiles } from '../../../hooks/useTodaySettings'
import { CALENDAR_PATH } from '../../../lib/shell/route'
import { useAppTheme } from '../../../theme'

const LINE = { fontSize: 20, paddingHorizontal: 16, paddingVertical: 8 }

/** On an iPhone there is no other way to the settings than the button. */
function WithoutView({ more }: { more: boolean }) {
  return (
    <>
      <TodayText style={LINE}>Today could not be shown.</TodayText>
      {more ? (
        <View style={{ paddingHorizontal: 16 }}>
          <MoreButton />
        </View>
      ) : null}
    </>
  )
}

/** The Today tab. Where it is turned off the route still exists, and a link to it opens the calendar. */
export default function TodayScreen() {
  const { colors } = useAppTheme()
  const { show, moreOnToday, notice, loading } = useTodaySettings()
  const tiles = useTodayTiles(show)
  if (!show && !loading) return <Redirect href={CALENDAR_PATH as never} />
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'left', 'right']}>
      {/* Above the page, which measures the room that is left. */}
      <PartBoundary scope="today-held" Watch={TodayRetry} fallback={<TodayText style={LINE}>What was said to Siri could not be shown.</TodayText>}>
        <HeldCommands />
      </PartBoundary>
      {notice ? <TodayNotice moreOnToday={moreOnToday} /> : null}
      {show && tiles ? (
        // For what the parts inside do not catch, so that the tabs and the notice stay.
        <PartBoundary scope="today" Watch={TodayRetry} fallback={<WithoutView more={moreOnToday} />}>
          <TodayView tileSettings={tiles} more={moreOnToday} />
        </PartBoundary>
      ) : null}
    </SafeAreaView>
  )
}
