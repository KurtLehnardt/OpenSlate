import { useMemo, type ReactNode } from 'react'
import { useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native'
import { useTabContentWidth } from '../../contexts/TabContentWidthContext'
import { useLayoutWidth } from '../../hooks/useLayoutWidth'
import { breakpoint, maxContentWidth, sidePadding, type ContentVariant } from '../../lib/layout'
import { useAppTheme } from '../../theme'
import { usePaneWidth } from './PaneWidthContext'

interface ScreenContainerProps {
  variant?: ContentVariant
  children: ReactNode
  style?: StyleProp<ViewStyle>
}

/**
 * Full-width background with content centred and capped at the variant's max
 * width. Side padding follows the breakpoint of the measured container width.
 */
export function ScreenContainer({ variant = 'list', children, style }: ScreenContainerProps) {
  const { colors } = useAppTheme()
  // Inside a TwoPane pane, start from the pane's width so the first frame is
  // not padded from the (wider) window width; onLayout takes over once measured.
  const paneWidth = usePaneWidth()
  const [width, onLayout] = useLayoutWidth(paneWidth ?? undefined)
  const padding = sidePadding(breakpoint(width))

  return (
    <View
      onLayout={onLayout}
      style={{ flex: 1, alignItems: 'center', backgroundColor: colors.background }}
    >
      <View
        style={[
          { flex: 1, width: '100%', maxWidth: maxContentWidth(variant), paddingHorizontal: padding },
          style,
        ]}
      >
        {children}
      </View>
    </View>
  )
}

/**
 * Style for a FlatList/ScrollView `contentContainerStyle`, so the scroll view
 * and its refresh control stay full-width while content is centred and capped.
 * Uses the width of the enclosing TwoPane pane when there is one, else the
 * tab content width (window minus the iPad rail), else the window width (a
 * scroll view's own width is not known here). `minSidePadding` raises the
 * side padding floor (e.g. auth screens keep 24 on phones).
 */
export function useContentStyle(variant: ContentVariant = 'list', minSidePadding = 0): ViewStyle {
  const paneWidth = usePaneWidth()
  const tabWidth = useTabContentWidth()
  const { width: windowWidth } = useWindowDimensions()
  const width = paneWidth ?? tabWidth ?? windowWidth
  return useMemo(
    () => ({
      width: '100%',
      maxWidth: maxContentWidth(variant),
      alignSelf: 'center',
      paddingHorizontal: Math.max(sidePadding(breakpoint(width)), minSidePadding),
    }),
    [variant, width, minSidePadding],
  )
}
