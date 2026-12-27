import { usePresented } from '../../hooks/usePresented'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { View, Modal, TouchableOpacity, ScrollView, StyleSheet, Platform } from 'react-native'
import { Text } from '../ui/Text'
import { createAfterDismiss } from '../../lib/after-dismiss'
import { MemberAvatar } from '../household/MemberAvatar'
import { memberInitial } from '../../lib/member-avatar'
import { redeemerOptions, type Balances, type RedeemerMember, type RedeemerOption } from '../../lib/reward-redeemers'
import { useAppTheme, readableOnLoose, MIN_TAP_TARGET, type Palette } from '../../theme'

/** Avatars sized for a child's finger on the wall. */
const AVATAR = 56

export interface RedeemerReward {
  id: string
  title: string
  star_cost: number
}

interface RedeemerSheetProps {
  /** The reward being redeemed; null while closed. */
  reward: RedeemerReward | null
  members: readonly RedeemerMember[]
  balances: Balances
  /** Runs once the sheet is gone (the celebration and any alert can then show). */
  onPick: (reward: RedeemerReward, memberId: string) => void
  onClose: () => void
}

/**
 * "Who is redeeming?" (issue #366): on a shared family display, Redeem asks
 * which child is spending their stars, with large avatars (children only,
 * parents redeem from their own profile; a household with no children offers
 * its members who are not admins, lib/reward-redeemers.ts). Those who cannot
 * afford it are listed, disabled, with how many stars they still need.
 * No PIN: the redemption goes to "pending" and a parent approves it (behind
 * the PIN) as before.
 *
 * The sheet closes FIRST and `onPick` runs once it is dismissed: iOS presents
 * one modal at a time.
 */
export function RedeemerSheet({ reward, members, balances, onPick, onClose }: RedeemerSheetProps) {
  const visible = reward !== null
  const modalVisible = usePresented(visible)
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [afterDismiss] = useState(() => createAfterDismiss())
  useEffect(() => () => afterDismiss.cancel(), [afterDismiss])
  // Keep showing the reward while the sheet slides out.
  const last = useRef<RedeemerReward | null>(null)
  if (reward) last.current = reward
  const shown = reward ?? last.current
  const picking = useRef(false)
  useEffect(() => {
    if (visible) picking.current = false
  }, [visible])

  const options = useMemo(
    () => (shown ? redeemerOptions(members, balances, shown.star_cost) : []),
    [shown, members, balances]
  )

  const choose = (option: RedeemerOption) => {
    if (!shown || !option.canAfford || picking.current) return
    picking.current = true
    const picked = shown
    afterDismiss.arm(() => onPick(picked, option.id))
    onClose()
  }

  const close = () => {
    if (!picking.current) onClose()
  }

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={close}
      onDismiss={() => afterDismiss.dismissed()}
    >
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerSide} />
          <Text style={styles.headerTitle} accessibilityRole="header">
            Who is redeeming?
          </Text>
          <TouchableOpacity
            onPress={close}
            style={[styles.headerSide, styles.headerRight]}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={[styles.cancelText, { color: accent }]}>Cancel</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={styles.list}>
          {shown ? (
            <Text style={styles.subtitle}>
              Spend {shown.star_cost} {shown.star_cost === 1 ? 'star' : 'stars'} on "{shown.title}". A parent approves it.
            </Text>
          ) : null}
          {options.length === 0 ? (
            <Text style={styles.empty}>No children in this household yet. A parent redeems from their own profile on their own device.</Text>
          ) : null}
          <View style={styles.grid}>
            {options.map((option) => (
              <TouchableOpacity
                key={option.id}
                testID={`redeemer-${option.id}`}
                style={[styles.person, !option.canAfford && styles.personDisabled]}
                onPress={() => choose(option)}
                disabled={!option.canAfford}
                accessibilityRole="button"
                accessibilityLabel={option.a11yLabel}
                accessibilityState={{ disabled: !option.canAfford }}
              >
                <MemberAvatar
                  avatar={option.avatar_url}
                  initial={memberInitial(option.name)}
                  size={AVATAR}
                  fill={option.color ?? colors.textTertiary}
                  textColor={readableOnLoose(option.color ?? colors.textTertiary)}
                  textStyle={styles.avatarText}
                />
                <Text style={styles.name} numberOfLines={1}>
                  {option.name}
                </Text>
                <Text style={styles.status}>{option.status}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingTop: Platform.OS === 'ios' ? 16 : 12,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
    },
    headerSide: { minWidth: 72, minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    headerRight: { alignItems: 'flex-end' },
    headerTitle: { fontSize: 17, fontWeight: '600', color: colors.textPrimary },
    cancelText: { fontSize: 16, fontWeight: '600' },
    list: { padding: 16, width: '100%', maxWidth: 640, alignSelf: 'center' },
    subtitle: { fontSize: 15, color: colors.textSecondary, marginBottom: 16 },
    empty: { fontSize: 15, color: colors.textSecondary, textAlign: 'center', marginTop: 24 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    person: {
      width: 136,
      minHeight: 140,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      padding: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    personDisabled: { opacity: 0.55 },
    avatarText: { fontSize: 24, fontWeight: '700' },
    name: { fontSize: 17, fontWeight: '600', color: colors.textPrimary, maxWidth: '100%' },
    status: { fontSize: 14, color: colors.textSecondary, textAlign: 'center' },
  })
