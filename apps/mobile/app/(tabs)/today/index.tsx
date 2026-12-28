import React from 'react'
import { Redirect } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { TodayView } from '../../../components/today/TodayView'
import { useTodaySettings, useTodayTiles } from '../../../hooks/useTodaySettings'
import { HOME_PATH } from '../../../lib/shell/route'
import { useAppTheme } from '../../../theme'

/** The Today tab. Where it is turned off the route still exists, and a link to it opens the calendar. */
export default function TodayScreen() {
  const { colors } = useAppTheme()
  const { show, loading } = useTodaySettings()
  const tiles = useTodayTiles(show)
  if (!show && !loading) return <Redirect href={HOME_PATH as never} />
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      {show && tiles ? <TodayView tileSettings={tiles} /> : null}
    </SafeAreaView>
  )
}
