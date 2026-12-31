import React, { type ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { Redirect } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeldCommands } from '../../../components/commands/HeldCommands'
import { PartBoundary } from '../../../components/PartBoundary'
import { MoreButton } from '../../../components/today/MoreButton'
import { TodayNotice } from '../../../components/today/TodayNotice'
import { TodayRetry } from '../../../components/today/TodayRetry'
import { TodayText } from '../../../components/today/TodayText'
import { TodayView } from '../../../components/today/TodayView'
import { isPadDevice } from '../../../hooks/useDeviceMode'
import { useTodaySettings, useTodayTiles } from '../../../hooks/useTodaySettings'
import { CALENDAR_PATH } from '../../../lib/shell/route'
import { useAppTheme } from '../../../theme'

const LINE = { fontSize: 20, paddingHorizontal: 16, paddingVertical: 8 }

/** Where the page would be. On an iPhone there is no other way to the settings than the button. */
function WithoutView({ more, above }: { more: boolean; above?: ReactNode }) {
  const line = <TodayText style={LINE}>Today could not be shown.</TodayText>
  if (!more) return line
  return (
    <ScrollView testID="today-page">
      {above}
      {line}
      <View style={{ paddingHorizontal: 16 }}>
        <MoreButton />
      </View>
    </ScrollView>
  )
}

/** The Today tab. Where it is turned off the route still exists, and a link to it opens the calendar. */
export default function TodayScreen() {
  const { colors } = useAppTheme()
  const { show, moreOnToday, notice, loading } = useTodaySettings()
  const tiles = useTodayTiles(show)
  if (!show && !loading) return <Redirect href={CALENDAR_PATH as never} />
  const above = (
    <>
      <PartBoundary scope="today-held" Watch={TodayRetry} fallback={<TodayText style={LINE}>What was said to Siri could not be shown.</TodayText>}>
        <HeldCommands />
      </PartBoundary>
      {notice ? <TodayNotice moreOnToday={moreOnToday} /> : null}
    </>
  )
  // On an iPad they stand above the page, which measures the room that is left. An iPhone on its side with large text may
  // have none left, so there they scroll with the page and its button to More.
  const scrolls = !isPadDevice()
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'left', 'right']}>
      {scrolls ? null : above}
      {show && tiles ? (
        // For what the parts inside do not catch, so that the tabs and the notice stay.
        <PartBoundary scope="today" Watch={TodayRetry} fallback={<WithoutView more={moreOnToday} above={scrolls ? above : undefined} />}>
          <TodayView tileSettings={tiles} more={moreOnToday} above={scrolls ? above : undefined} />
        </PartBoundary>
      ) : null}
    </SafeAreaView>
  )
}
