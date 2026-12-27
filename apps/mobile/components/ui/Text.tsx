/**
 * The app's Text and TextInput (#255): React Native's own, with the font size
 * and line height multiplied by the text size setting. Every screen imports
 * these instead of react-native's (components/ui/text-guard.test.ts), so one
 * place reaches all text. With the normal size the style is handed through
 * untouched.
 *
 * iOS Dynamic Type still applies on top; lib/text-size.ts limits the two
 * together. This module reads only a context, so it is safe on screens that
 * run before (or without) the database, such as the startup error screen.
 */
import React, { createContext, useContext, useMemo } from 'react'
import {
  StyleSheet,
  Text as RNText,
  TextInput as RNTextInput,
  type TextInputProps,
  type TextProps,
} from 'react-native'
import { boxScale, roomySheet, scaledFont, textFactor, type Spacing } from '../../lib/text-size'

export interface TextSizeValue {
  /** The chosen scale (TEXT_SCALE). */
  textScale: number
  /** iOS Dynamic Type's scale; 1 while textScale is 1, where it changes nothing here. */
  osScale: number
  spacing: Spacing
}

/** Filled by TextSizeProvider. Without one (tests, the startup error screen): normal and compact. */
export const TextSizeContext = createContext<TextSizeValue>({ textScale: 1, osScale: 1, spacing: 'compact' })

/** Set inside a Text: the factor it uses, which a Text nested in it follows. */
const ParentFactor = createContext<number | null>(null)

interface Limits {
  allowFontScaling?: boolean
  maxFontSizeMultiplier?: number | null
  /** The most this element takes of the text size setting (1.25), where there is no room for more. */
  maxTextScale?: number
}

function factorOf(value: TextSizeValue, { allowFontScaling, maxFontSizeMultiplier, maxTextScale }: Limits): number {
  const scale = maxTextScale === undefined ? value.textScale : Math.min(value.textScale, maxTextScale)
  return textFactor(scale, allowFontScaling === false ? 1 : value.osScale, maxFontSizeMultiplier)
}

export type AppTextProps = TextProps & { maxTextScale?: number; ref?: React.Ref<RNText> }

/** For `useRef<Text>`, as with react-native's. */
export type Text = RNText

export function Text({ style, maxTextScale, ...props }: AppTextProps) {
  const size = useContext(TextSizeContext)
  const parent = useContext(ParentFactor)
  const factor = parent ?? factorOf(size, { ...props, maxTextScale })
  const scaled = factor === 1 ? null : scaledFont(StyleSheet.flatten(style) ?? {}, factor, parent !== null)
  return (
    <ParentFactor.Provider value={factor}>
      <RNText {...props} style={scaled ? [style, scaled] : style} />
    </ParentFactor.Provider>
  )
}

export type AppTextInputProps = TextInputProps & { maxTextScale?: number; ref?: React.Ref<RNTextInput> }

/** For `useRef<TextInput>`, as with react-native's. */
export type TextInput = RNTextInput

export function TextInput({ style, maxTextScale, ...props }: AppTextInputProps) {
  const size = useContext(TextSizeContext)
  const factor = factorOf(size, { ...props, maxTextScale })
  const scaled = factor === 1 ? null : scaledFont(StyleSheet.flatten(style) ?? {}, factor, false)
  return <RNTextInput {...props} style={scaled ? [style, scaled] : style} />
}

export interface TextSizeTools {
  spacing: Spacing
  /** What font sizes are multiplied by; 1 at the normal size. */
  factor: number
  /** factor, for text with its own maxFontSizeMultiplier or maxTextScale. */
  factorFor(limits: Limits): number
  /** What fixed boxes that hold text grow by; 1 at the normal size. */
  boxScale: number
  /** A fixed height or width that holds text. The number itself at the normal size. */
  box(points: number): number
  /** A stylesheet with more air in the named rows and cards; the same object when compact. */
  roomy<T extends object>(sheet: T, keys: readonly (keyof T)[]): T
}

/** For layout that text does not reach by itself: fixed cells, rows that need more air. */
export function useTextSize(): TextSizeTools {
  const value = useContext(TextSizeContext)
  return useMemo(() => {
    const factor = factorOf(value, {})
    const scale = boxScale(factor, value.osScale)
    return {
      spacing: value.spacing,
      factor,
      factorFor: (limits: Limits) => factorOf(value, limits),
      boxScale: scale,
      box: (points: number) => (scale === 1 ? points : Math.round(points * scale)),
      roomy: <T extends object>(sheet: T, keys: readonly (keyof T)[]) => roomySheet(sheet, value.spacing, keys),
    }
  }, [value])
}
