import React, { useMemo, useState } from 'react'
import { StyleSheet, TouchableOpacity, View, type LayoutChangeEvent } from 'react-native'
import { Text } from '../ui/Text'
import { PIN_DRIFT, clockLook, pinnedPlace, placeClock, stepValue, withPanelPadding } from '../../lib/screensaver/clock-look'
import {
  CLOCK_BACKGROUND_TRANSPARENCY_MAX,
  CLOCK_BACKGROUND_TRANSPARENCY_MIN,
  CLOCK_BACKGROUND_TRANSPARENCY_STEP,
  CLOCK_SCALE_MAX,
  CLOCK_SCALE_MIN,
  CLOCK_SCALE_STEP,
  CLOCK_SHADOWS,
  CLOCK_TEXT_MIN_OPACITY_PERCENT,
  CLOCK_TEXT_TRANSPARENCY_MAX,
  CLOCK_TEXT_TRANSPARENCY_MIN,
  CLOCK_TEXT_TRANSPARENCY_STEP,
  SCREENSAVER_DEFAULTS,
  type ClockPosition,
  type ClockShadow,
  type ScreensaverSettings,
} from '../../lib/screensaver/settings'
import { BURN_IN_MARGIN } from '../../lib/screensaver/burnin'
import { useAppTheme, type Palette } from '../../theme'

interface Props {
  settings: ScreensaverSettings
  /** Saves a patch (the screen's admin-checked change). */
  change: (patch: Partial<ScreensaverSettings>) => void
  disabled?: boolean
}

/** The grid, row by row. The spoken name is the label of each cell. */
const GRID: { position: ClockPosition; name: string }[][] = [
  [
    { position: 'top-left', name: 'Top left' },
    { position: 'top-center', name: 'Top centre' },
    { position: 'top-right', name: 'Top right' },
  ],
  [
    { position: 'middle-left', name: 'Middle left' },
    { position: 'middle-center', name: 'Middle centre' },
    { position: 'middle-right', name: 'Middle right' },
  ],
  [
    { position: 'bottom-left', name: 'Bottom left' },
    { position: 'bottom-center', name: 'Bottom centre' },
    { position: 'bottom-right', name: 'Bottom right' },
  ],
]

const SHADOW_LABELS: Record<ClockShadow, string> = { off: 'Off', soft: 'Soft', strong: 'Strong' }

/** What the preview treats as the screen's width: an iPad in landscape. The sample is drawn at this scale. */
const PREVIEW_REFERENCE_WIDTH = 1024
const PREVIEW_ASPECT = 0.62

/** The text under the text transparency stepper; also the screen's explanation of the floor. */
export const TEXT_TRANSPARENCY_HINT = `The clock text is never less than ${CLOCK_TEXT_MIN_OPACITY_PERCENT}% visible. Very transparent text can still be hard to read on a bright photo.`

/** Shown while a fixed place is chosen. */
export const FIXED_PLACE_HINT =
  'A clock that never moves can leave a lasting mark on some iPhone screens. A fixed clock shifts a few points every few minutes to lessen this; Automatic moves it much further.'

/**
 * The clock options of the screensaver settings (#333): position, size, text
 * shadow, background and text transparency, with a small live preview. The
 * numbers in the preview come from the same lib/screensaver/clock-look.ts the
 * overlay uses. The preview is a still picture (no timer, no animation).
 */
export function ClockOverlaySettings({ settings, change, disabled = false }: Props) {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])

  const chip = (label: string, selected: boolean, onPress: () => void, key: string, hint?: string) => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, selected && { backgroundColor: accent }]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected, disabled }}
    >
      <Text style={[styles.chipText, selected && { color: colors.textOnAccent }]}>{label}</Text>
    </TouchableOpacity>
  )

  const cell = (position: ClockPosition, name: string) => {
    const selected = settings.clockPosition === position
    return (
      <TouchableOpacity
        key={position}
        style={[styles.cell, selected && { backgroundColor: accent }]}
        onPress={() => change({ clockPosition: position })}
        disabled={disabled}
        accessibilityRole="radio"
        accessibilityLabel={`Clock position: ${name}`}
        accessibilityHint="Keeps the clock in this place"
        accessibilityState={{ selected, disabled }}
        testID={`clock-position-${position}`}
      >
        <Text style={[styles.cellText, selected && { color: colors.textOnAccent }]}>{selected ? 'Clock' : ''}</Text>
      </TouchableOpacity>
    )
  }

  const stepper = (o: {
    title: string
    noun: string
    value: number
    min: number
    max: number
    step: number
    onChange: (v: number) => void
    id: string
    lessLabel: string
    moreLabel: string
  }) => (
    <View style={styles.stepper}>
      <Text style={styles.label}>{o.title}</Text>
      <View
        style={styles.stepperControls}
        // One adjustable element for VoiceOver (swipe up or down); the buttons are for touch.
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={o.noun}
        accessibilityValue={{ text: `${o.value} percent` }}
        accessibilityState={{ disabled }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e: { nativeEvent: { actionName: string } }) => {
          if (disabled) return
          const name = e.nativeEvent.actionName
          if (name !== 'increment' && name !== 'decrement') return
          const next = stepValue(o.value, name === 'increment' ? 1 : -1, o.step, o.min, o.max)
          // At an end nothing changes: no save.
          if (next !== o.value) o.onChange(next)
        }}
        testID={`${o.id}-adjustable`}
      >
        <TouchableOpacity
          style={[styles.stepButton, o.value <= o.min && styles.stepButtonOff]}
          onPress={() => o.onChange(stepValue(o.value, -1, o.step, o.min, o.max))}
          disabled={disabled || o.value <= o.min}
          accessibilityRole="button"
          accessibilityLabel={o.lessLabel}
          accessibilityState={{ disabled: disabled || o.value <= o.min }}
          testID={`${o.id}-less`}
        >
          <Text style={styles.stepGlyph}>-</Text>
        </TouchableOpacity>
        <Text style={styles.stepValue} testID={`${o.id}-value`}>
          {o.value}%
        </Text>
        <TouchableOpacity
          style={[styles.stepButton, o.value >= o.max && styles.stepButtonOff]}
          onPress={() => o.onChange(stepValue(o.value, 1, o.step, o.min, o.max))}
          disabled={disabled || o.value >= o.max}
          accessibilityRole="button"
          accessibilityLabel={o.moreLabel}
          accessibilityState={{ disabled: disabled || o.value >= o.max }}
          testID={`${o.id}-more`}
        >
          <Text style={styles.stepGlyph}>+</Text>
        </TouchableOpacity>
      </View>
    </View>
  )

  const isDefaultLook = (Object.keys(LOOK_DEFAULTS) as (keyof typeof LOOK_DEFAULTS)[]).every((k) => settings[k] === LOOK_DEFAULTS[k])

  return (
    <View>
      <ClockPreview settings={settings} />

      <Text style={[styles.title, styles.spaced]}>Clock position</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Clock position">
        <View style={styles.chipRow}>
          {chip('Automatic', settings.clockPosition === 'auto', () => change({ clockPosition: 'auto' }), 'auto', 'Moves the clock to a new place every few minutes')}
        </View>
        <View style={styles.grid}>
          {GRID.map((row, i) => (
            <View key={i} style={styles.gridRow}>
              {row.map((c) => cell(c.position, c.name))}
            </View>
          ))}
        </View>
      </View>
      <Text style={styles.hint}>
        Automatic moves the clock every few minutes, which protects the screen. A fixed place keeps it inside the safe area, away from the edges.
      </Text>
      {settings.clockPosition !== 'auto' && (
        <Text style={styles.hint} testID="clock-fixed-hint">
          {FIXED_PLACE_HINT}
        </Text>
      )}

      <Text style={[styles.title, styles.spaced]}>Clock size</Text>
      {stepper({
        title: 'Size',
        noun: 'Clock size',
        id: 'clock-size',
        value: settings.clockScalePercent,
        min: CLOCK_SCALE_MIN,
        max: CLOCK_SCALE_MAX,
        step: CLOCK_SCALE_STEP,
        onChange: (v) => change({ clockScalePercent: v }),
        lessLabel: 'Make the clock smaller',
        moreLabel: 'Make the clock larger',
      })}
      <Text style={styles.hint}>{`${SCREENSAVER_DEFAULTS.clockScalePercent}% is the usual size. A clock too big for the screen is scaled down to fit inside the screen margins.`}</Text>

      <Text style={[styles.title, styles.spaced]}>Text shadow</Text>
      <View style={styles.chipRow} accessibilityRole="radiogroup">
        {CLOCK_SHADOWS.map((sh) => chip(SHADOW_LABELS[sh], settings.clockShadow === sh, () => change({ clockShadow: sh }), sh, 'Shadow behind the clock text'))}
      </View>
      <Text style={styles.hint}>The shadow shows when photos are playing. On the plain black screen it cannot be seen. With a very transparent background a soft shadow is always kept.</Text>

      <Text style={[styles.title, styles.spaced]}>Background transparency</Text>
      {stepper({
        title: 'Transparency',
        noun: 'Background transparency',
        id: 'clock-background',
        value: settings.clockBackgroundTransparency,
        min: CLOCK_BACKGROUND_TRANSPARENCY_MIN,
        max: CLOCK_BACKGROUND_TRANSPARENCY_MAX,
        step: CLOCK_BACKGROUND_TRANSPARENCY_STEP,
        onChange: (v) => change({ clockBackgroundTransparency: v }),
        lessLabel: 'Make the clock background less transparent',
        moreLabel: 'Make the clock background more transparent',
      })}
      <Text style={styles.hint}>The dark panel behind the clock when photos are playing. At 100% the panel is gone.</Text>

      <Text style={[styles.title, styles.spaced]}>Clock text transparency</Text>
      {stepper({
        title: 'Transparency',
        noun: 'Clock text transparency',
        id: 'clock-text',
        value: settings.clockTextTransparency,
        min: CLOCK_TEXT_TRANSPARENCY_MIN,
        max: CLOCK_TEXT_TRANSPARENCY_MAX,
        step: CLOCK_TEXT_TRANSPARENCY_STEP,
        onChange: (v) => change({ clockTextTransparency: v }),
        lessLabel: 'Make the clock text less transparent',
        moreLabel: 'Make the clock text more transparent',
      })}
      <Text style={styles.hint} testID="clock-text-floor-hint">
        {TEXT_TRANSPARENCY_HINT}
      </Text>

      <TouchableOpacity
        style={[styles.resetButton, (isDefaultLook || disabled) && styles.stepButtonOff]}
        onPress={() => change({ ...LOOK_DEFAULTS })}
        disabled={isDefaultLook || disabled}
        accessibilityRole="button"
        accessibilityLabel="Reset the clock look"
        accessibilityHint="Puts position, size, shadow and transparency back to the usual look"
        accessibilityState={{ disabled: isDefaultLook || disabled }}
        testID="clock-look-reset"
      >
        <Text style={[styles.resetText, { color: accent }]}>Reset the clock look</Text>
      </TouchableOpacity>
    </View>
  )
}

/** The five clock fields at their defaults, for "Reset". */
const LOOK_DEFAULTS = {
  clockPosition: SCREENSAVER_DEFAULTS.clockPosition,
  clockScalePercent: SCREENSAVER_DEFAULTS.clockScalePercent,
  clockShadow: SCREENSAVER_DEFAULTS.clockShadow,
  clockBackgroundTransparency: SCREENSAVER_DEFAULTS.clockBackgroundTransparency,
  clockTextTransparency: SCREENSAVER_DEFAULTS.clockTextTransparency,
} satisfies Partial<ScreensaverSettings>

/**
 * A still sketch of the overlay over a photo: the same numbers as the real
 * overlay (clock-look.ts), drawn at the size of an iPad screen scaled to fit.
 * Automatic is drawn in the middle (the real clock moves). No timer, no
 * animation: it redraws only when a setting changes.
 */
function ClockPreview({ settings }: { settings: ScreensaverSettings }) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [width, setWidth] = useState(0)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const r = width / PREVIEW_REFERENCE_WIDTH
  // With the Photos source the clock sits on a photo (panel and shadow); with the Clock source it is alone on black.
  const onPhoto = settings.source === 'photos'
  const look = useMemo(() => clockLook(settings, onPhoto), [settings, onPhoto])
  const pinned = pinnedPlace(settings.clockPosition)
  // The same margin rules as the overlay (without a notch): the pinned clock keeps room for its hop, the panel keeps on screen.
  const edge = (BURN_IN_MARGIN + (pinned ? PIN_DRIFT : 0)) * r
  const base = { left: edge, top: edge, right: edge, bottom: edge }
  const margins = onPhoto ? withPanelPadding(base, look.scrimPaddingHorizontal * r, look.scrimPaddingVertical * r) : base
  const at = placeClock(pinned ?? { x: 0.5, y: 0.5 }, { width, height: width * PREVIEW_ASPECT }, box, margins)
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)
  const onBoxLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout
    setBox((b) => (b.width === w && b.height === h ? b : { width: w, height: h }))
  }
  const halo = onPhoto &&
    look.shadow && {
      textShadowColor: colors.black,
      textShadowOffset: { width: 0, height: look.shadow.offsetY * r },
      textShadowRadius: look.shadow.radius * r,
    }
  return (
    <View
      style={[styles.preview, !onPhoto && styles.previewBlack, { height: width * PREVIEW_ASPECT }]}
      onLayout={onLayout}
      // One picture for VoiceOver: the sample digits are not real, so they are not read.
      accessible
      accessibilityRole="image"
      accessibilityLabel="Preview of the clock with these settings"
      testID="clock-preview"
    >
      {width > 0 && (
        <View
          style={[
            styles.previewClock,
            { opacity: box.width > 0 ? 1 : 0, transform: [{ translateX: at.left }, { translateY: at.top }, { scale: at.fit }], transformOrigin: 'top left' },
          ]}
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
        >
          <View style={styles.previewBox} onLayout={onBoxLayout}>
            {onPhoto && (
              <View
                style={{
                  position: 'absolute',
                  top: -look.scrimPaddingVertical * r,
                  bottom: -look.scrimPaddingVertical * r,
                  left: -look.scrimPaddingHorizontal * r,
                  right: -look.scrimPaddingHorizontal * r,
                  borderRadius: look.scrimRadius * r,
                  backgroundColor: colors.black,
                  opacity: look.scrimOpacity,
                }}
              />
            )}
            <Text
              style={[styles.previewTime, { fontSize: look.timeFontSize * r, opacity: look.timeOpacity }, halo]}
              numberOfLines={1}
              testID="clock-preview-time"
            >
              10:42
            </Text>
            <Text
              style={[styles.previewDate, { fontSize: look.dateFontSize * r, marginTop: look.dateMarginTop * r, opacity: look.dateOpacity }, halo]}
              numberOfLines={1}
            >
              Tuesday
            </Text>
          </View>
        </View>
      )}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    title: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 12 },
    spaced: { marginTop: 20 },
    label: { flexShrink: 1, fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 20,
      backgroundColor: colors.surfaceSecondary,
      minHeight: 44,
      justifyContent: 'center',
    },
    chipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    grid: { marginTop: 12, gap: 8, maxWidth: 360 },
    gridRow: { flexDirection: 'row', gap: 8 },
    cell: {
      flex: 1,
      minHeight: 52,
      borderRadius: 10,
      backgroundColor: colors.surfaceSecondary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cellText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
    stepper: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, gap: 12 },
    stepperControls: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    stepButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.surfaceSecondary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepButtonOff: { opacity: 0.4 },
    stepGlyph: { fontSize: 22, fontWeight: '700', color: colors.textPrimary },
    stepValue: { minWidth: 64, textAlign: 'center', fontSize: 16, fontWeight: '600', color: colors.textPrimary, fontVariant: ['tabular-nums'] },
    resetButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
    resetText: { fontSize: 15, fontWeight: '600' },
    // The preview is a sketch of a photo with the clock over it: a mid grey (a text token that is mid-tone in both themes).
    preview: { marginTop: 4, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.textSecondary },
    previewBlack: { backgroundColor: colors.black },
    // Wider than the preview, so the sample is measured at its natural size and never truncated (the fit scale brings it in).
    previewClock: { position: 'absolute', left: 0, top: 0, width: 4096 },
    previewBox: { alignSelf: 'flex-start' },
    previewTime: { color: colors.white, fontWeight: '300', fontVariant: ['tabular-nums'] },
    previewDate: { color: colors.white, fontWeight: '300' },
  })
