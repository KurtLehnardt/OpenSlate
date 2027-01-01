import React, { useMemo } from 'react'
import { View, type StyleProp, type TextStyle } from 'react-native'
import { textBlocks } from '../../lib/text-blocks'
import { useAppTheme } from '../../theme'
import { Text } from './Text'

/**
 * A text that can be many screens long, one Text for each block of lines, because an old iPad may draw a single very high
 * one blank. VoiceOver reads the blocks one after the other. A line end between two blocks is the step to the next Text.
 */
export function TextBlocks({ text, style, testID }: { text: string; style?: StyleProp<TextStyle>; testID?: string }) {
  const { colors } = useAppTheme()
  const blocks = useMemo(() => textBlocks(text), [text])
  return (
    <View testID={testID}>
      {blocks.map((block, i) => (
        <Text key={i} selectable style={[{ color: colors.textPrimary }, style]}>
          {block.replace(/\n$/, '')}
        </Text>
      ))}
    </View>
  )
}
