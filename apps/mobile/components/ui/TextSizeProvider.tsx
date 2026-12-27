/** Hands the text size and spacing settings (#255) to the app's Text and to useTextSize. */
import React, { useMemo } from 'react'
import { useWindowDimensions } from 'react-native'
import { useTextDisplay } from '../../hooks/useTextDisplay'
import { TEXT_SCALE } from '../../lib/text-size'
import { TextSizeContext } from './Text'

export function TextSizeProvider({ children }: { children: React.ReactNode }) {
  const { textSize, spacing } = useTextDisplay()
  const { fontScale } = useWindowDimensions()
  const textScale = TEXT_SCALE[textSize]
  // At the normal size Dynamic Type is iOS's business alone: nothing here depends on it, so nothing redraws with it.
  const osScale = textScale === 1 ? 1 : fontScale
  const value = useMemo(() => ({ textScale, osScale, spacing }), [textScale, osScale, spacing])
  return <TextSizeContext.Provider value={value}>{children}</TextSizeContext.Provider>
}
