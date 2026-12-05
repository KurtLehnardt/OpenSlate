import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Keyboard, StyleSheet, View } from 'react-native'
import { useLayoutWidth } from '../../hooks/useLayoutWidth'
import { DEFAULT_MASTER_WIDTH, isSplit } from '../../lib/layout'
import { useAppTheme } from '../../theme'
import { PaneWidthContext } from './PaneWidthContext'

/**
 * Master | hairline | detail. Measures its own width (not the window's).
 *
 * The tree is identical in every mode (root row, master wrapper, divider,
 * detail wrapper); panes are hidden with display:'none', never unmounted, so
 * React state (form input, selection) survives rotation or Split View
 * resizes. Native scroll position does NOT: on iOS a display:none view is
 * detached from the window and its UIScrollView resets to the top when it is
 * shown again. A pane that becomes hidden also dismisses the keyboard and is
 * hidden from accessibility (VoiceOver would otherwise still reach it).
 * - split (width >= masterWidth + 480): both panes visible side by side.
 * - not split: master visible, detail hidden; with showDetail the detail is
 *   visible and the master hidden.
 *
 * In compact mode callers should prefer router.push for the detail screen
 * over showDetail. TwoPane must be the screen root, not nested inside a
 * ScreenContainer 'list' (that would cap and pad the measured width).
 *
 * Children read the split state with useTwoPane() and their pane's width via
 * PaneWidthContext (consumed by useContentStyle).
 */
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

export function TwoPane({
  master,
  detail,
  masterWidth = DEFAULT_MASTER_WIDTH,
  showDetail = false,
}: TwoPaneProps) {
  const { colors } = useAppTheme()
  const [width, onLayout] = useLayoutWidth()
  const split = isSplit(width, masterWidth)

  const ctx = useMemo(() => ({ isSplit: split }), [split])

  const dividerWidth = StyleSheet.hairlineWidth
  const masterPaneWidth = split ? masterWidth : width
  const detailPaneWidth = split ? Math.max(0, width - masterWidth - dividerWidth) : width

  const masterStyle = useMemo(
    () =>
      split
        ? { width: masterWidth }
        : showDetail
          ? styles.hidden
          : styles.flex,
    [split, showDetail, masterWidth],
  )
  const dividerStyle = useMemo(
    () => [styles.divider, { backgroundColor: colors.border }, !split && styles.hidden],
    [split, colors.border],
  )
  const detailStyle = split || showDetail ? styles.flex : styles.hidden

  const masterHidden = !split && showDetail
  const detailHidden = !split && !showDetail

  // A hidden pane can still own the keyboard (focused TextInput); close it
  // when a pane goes from visible to hidden. Skips the first render.
  const prevHidden = useRef({ masterHidden, detailHidden })
  useEffect(() => {
    const prev = prevHidden.current
    if ((masterHidden && !prev.masterHidden) || (detailHidden && !prev.detailHidden)) {
      Keyboard.dismiss()
    }
    prevHidden.current = { masterHidden, detailHidden }
  }, [masterHidden, detailHidden])

  return (
    <TwoPaneContext.Provider value={ctx}>
      <View onLayout={onLayout} style={styles.row}>
        <View
          style={masterStyle}
          accessibilityElementsHidden={masterHidden}
          importantForAccessibility={masterHidden ? 'no-hide-descendants' : 'auto'}
        >
          <PaneWidthContext.Provider value={masterPaneWidth}>{master}</PaneWidthContext.Provider>
        </View>
        <View style={dividerStyle} />
        <View
          style={detailStyle}
          accessibilityElementsHidden={detailHidden}
          importantForAccessibility={detailHidden ? 'no-hide-descendants' : 'auto'}
        >
          <PaneWidthContext.Provider value={detailPaneWidth}>{detail}</PaneWidthContext.Provider>
        </View>
      </View>
    </TwoPaneContext.Provider>
  )
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row' },
  flex: { flex: 1 },
  hidden: { display: 'none' },
  divider: { width: StyleSheet.hairlineWidth },
})
