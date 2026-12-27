import React, { useEffect, useMemo } from 'react'
import { AccessibilityInfo, ActivityIndicator, Platform, ScrollView, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native'
import { Text } from '../ui/Text'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { sendingMessage, type CartBarAction, type CartBarView } from '../../lib/grocery/kroger/send-state'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'
import { useContentStyle } from '../layout/ScreenContainer'

interface KrogerCartBarProps {
  view: CartBarView
  /** What "View cart" does, for VoiceOver (the site it opens). */
  hint: string
  /** Where the cart's store is set; shown after the result of an unclear or partly added send. */
  note: string
  onAction: (action: CartBarAction) => void
  /** The keyboard covers the home indicator, so the bar needs no room for it. */
  keyboardUp?: boolean
}

const ICONS = { success: 'check-circle', warning: 'alert-circle', error: 'close-circle' } as const

/** The result text grows with Dynamic Type; past this share of the window it scrolls, so the buttons stay on screen. */
const RESULT_MAX_HEIGHT = 0.3

/**
 * The bottom bar of the send screen: the result of a send, and under it the button for the next step. The
 * primary button is the lowest thing in the bar, so it stays in the same place when "Add" turns into "View
 * cart". What it shows is decided by cartBarView() (lib/grocery/kroger/send-state.ts).
 */
export function KrogerCartBar({ view, hint, note, onAction, keyboardUp }: KrogerCartBarProps) {
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const contentStyle = useContentStyle('form')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { tone, title, detail, primary, secondary } = view

  // VoiceOver does not move to text that appears, so it is spoken. Progress is spoken once, not per item.
  // Android reads the live region below instead.
  const shown = title !== null || detail !== null
  const spoken = tone === 'progress' ? sendingMessage(undefined) : [title && !title.endsWith('.') ? `${title}.` : title, detail].filter(Boolean).join(' ')
  useEffect(() => {
    if (spoken && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibilityWithOptions(spoken, { queue: true })
  }, [spoken])

  const icon = tone === 'success' || tone === 'warning' || tone === 'error' ? ICONS[tone] : null

  return (
    <View testID="cart-bar" style={[styles.bar, { paddingBottom: (keyboardUp ? 0 : insets.bottom) + 12, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View testID="cart-bar-content" style={[contentStyle, styles.shrink]}>
        {shown ? (
          // Only this gives way when the screen is too short (large text on a small iPhone); the buttons never do.
          <ScrollView testID="cart-bar-result" style={[styles.resultScroll, { maxHeight: height * RESULT_MAX_HEIGHT }]} accessibilityLiveRegion="polite">
            <View style={styles.result}>
              {icon ? (
                <MaterialCommunityIcons
                  name={icon}
                  size={24}
                  color={tone === 'success' ? accent : colors.dangerText}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                />
              ) : null}
              <View style={styles.resultText}>
                {title ? (
                  <Text style={styles.title} accessibilityRole="header">
                    {title}
                  </Text>
                ) : null}
                {detail ? <Text style={styles.detail}>{detail}</Text> : null}
                {tone === 'warning' ? <Text style={styles.note}>{note}</Text> : null}
              </View>
            </View>
          </ScrollView>
        ) : null}
        {secondary ? (
          <TouchableOpacity style={styles.secondary} onPress={() => onAction(secondary.action)} accessibilityRole="button" accessibilityLabel={secondary.label}>
            <Text style={styles.secondaryText}>{secondary.label}</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={[styles.primary, { backgroundColor: accent }, primary.disabled && styles.dim]}
          onPress={() => onAction(primary.action)}
          disabled={primary.disabled}
          accessibilityRole="button"
          accessibilityLabel={primary.spokenLabel}
          accessibilityHint={primary.action === 'view' ? hint : undefined}
          accessibilityState={{ disabled: primary.disabled, busy: primary.busy }}
        >
          {primary.busy ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={styles.primaryText}>{primary.label}</Text>}
        </TouchableOpacity>
      </View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    bar: { flexShrink: 1, paddingTop: 12, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    shrink: { flexShrink: 1 },
    resultScroll: { flexGrow: 0, flexShrink: 1, minHeight: MIN_TAP_TARGET },
    result: { flexDirection: 'row', gap: 10, paddingBottom: 4 },
    resultText: { flex: 1 },
    title: { fontSize: 17, fontWeight: '700', color: colors.textPrimary, marginBottom: 2 },
    detail: { fontSize: 15, color: colors.textPrimary },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: 4 },
    primary: { flexShrink: 0, minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, marginTop: 8 },
    primaryText: { color: colors.textOnAccent, fontSize: 16, fontWeight: '600', textAlign: 'center' },
    secondary: { flexShrink: 0, minHeight: MIN_TAP_TARGET, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, marginTop: 8, backgroundColor: colors.surfaceSecondary },
    secondaryText: { color: colors.textPrimary, fontSize: 16, fontWeight: '600', textAlign: 'center' },
    dim: { opacity: 0.5 },
  })
