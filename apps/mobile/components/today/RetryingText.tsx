import React, { type ComponentProps } from 'react'
import { StyleSheet } from 'react-native'
import { TodayText } from './TodayText'

interface RetryingTextProps extends Pick<ComponentProps<typeof TodayText>, 'tone' | 'style'> {
  words: string
  /** What is said instead while it is being read again. No longer than `words`. */
  again: string
  retrying: boolean
}

/** `words`, which keep their room while `again` stands in their place: the button must not move under the finger. */
export function RetryingText({ words, again, retrying, tone, style }: RetryingTextProps) {
  return (
    <>
      <TodayText tone={tone} style={[style, retrying && styles.hidden]} accessibilityElementsHidden={retrying} importantForAccessibility={retrying ? 'no-hide-descendants' : 'auto'}>
        {words}
      </TodayText>
      {retrying ? (
        <TodayText tone={tone} style={[style, styles.over]}>
          {again}
        </TodayText>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
  over: { position: 'absolute', top: 0, left: 0, right: 0 },
})
