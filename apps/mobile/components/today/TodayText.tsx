import React, { type ComponentProps } from 'react'
import { Text } from '../ui/Text'
import { MAX_TOTAL_TEXT_SCALE } from '../../lib/text-size'
import { useAppTheme, type Palette } from '../../theme'

interface TodayTextProps extends ComponentProps<typeof Text> {
  tone?: Extract<keyof Palette, 'textPrimary' | 'textSecondary' | 'primaryDark' | 'textOnAccent' | 'successText'>
}

/** Every text of the Today screen: a colour of the theme, and the text size setting and Dynamic Type up to the app's limit. */
export function TodayText({ tone = 'textPrimary', style, ...props }: TodayTextProps) {
  const { colors } = useAppTheme()
  return <Text maxFontSizeMultiplier={MAX_TOTAL_TEXT_SCALE} {...props} style={[style, { color: colors[tone] }]} />
}
