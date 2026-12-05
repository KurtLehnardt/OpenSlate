import { createContext, useContext, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useLayoutWidth } from '../../hooks/useLayoutWidth'
import { isSplit } from '../../lib/layout'
import { useAppTheme } from '../../theme'

// TwoPane: measures its own width (not the window's). When isSplit(width) it
// renders master (fixed masterWidth) | hairline | detail (flex). Otherwise it
// renders only master, or only detail when showDetail is true (compact push).
// Children read the state with useTwoPane(): { isSplit }.
const TwoPaneContext = createContext<{ isSplit: boolean }>({ isSplit: false })

export function useTwoPane(): { isSplit: boolean } {
  return useContext(TwoPaneContext)
}

interface TwoPaneProps {
  master: ReactNode
  detail: ReactNode
  masterWidth?: number
  showDetail?: boolean
}

export function TwoPane({ master, detail, masterWidth = 340, showDetail = false }: TwoPaneProps) {
  const { colors } = useAppTheme()
  const [width, onLayout] = useLayoutWidth()
  const split = isSplit(width)

  return (
    <TwoPaneContext.Provider value={{ isSplit: split }}>
      <View onLayout={onLayout} style={styles.row}>
        {split ? (
          <>
            <View style={{ width: masterWidth }}>{master}</View>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <View style={styles.flex}>{detail}</View>
          </>
        ) : (
          <View style={styles.flex}>{showDetail ? detail : master}</View>
        )}
      </View>
    </TwoPaneContext.Provider>
  )
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row' },
  flex: { flex: 1 },
  divider: { width: StyleSheet.hairlineWidth },
})
