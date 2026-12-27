import React, { useMemo } from 'react'
import { View, TouchableOpacity, StyleSheet } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'
import { RewardImage } from './RewardImage'

interface RewardCardProps {
  title: string
  description: string | null
  starCost: number
  imageUrl: string | null
  currentBalance: number
  onRedeem: () => void
  redeemDisabled?: boolean
}

function RewardCardComponent({
  title,
  description,
  starCost,
  imageUrl,
  currentBalance,
  onRedeem,
  redeemDisabled = false,
}: RewardCardProps) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const canAfford = currentBalance >= starCost
  const disabled = redeemDisabled || !canAfford

  return (
    // `accessible` is required for the label to be announced — a bare View with
    // only an accessibilityLabel is invisible to screen readers.
    <View
      style={styles.card}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={`Reward: ${title}, costs ${starCost} stars${!canAfford ? ', insufficient stars' : ''}`}
    >
      <View style={styles.image}>
        <RewardImage key={imageUrl ?? ''} value={imageUrl} size={80} label={`Image for ${title}`} />
      </View>

      <View style={styles.info}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {description ? (
          <Text style={styles.description} numberOfLines={2}>
            {description}
          </Text>
        ) : null}

        <View style={styles.footer}>
          <View style={styles.costBadge}>
            <Ionicons name="star" size={14} color={colors.warning} />
            <Text style={styles.costText}>{starCost}</Text>
          </View>

          <TouchableOpacity
            style={[
              styles.redeemButton,
              { backgroundColor: accent },
              disabled && styles.redeemDisabled,
            ]}
            onPress={onRedeem}
            disabled={disabled}
            accessibilityLabel={`Redeem ${title} for ${starCost} stars`}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
          >
            <Text style={[styles.redeemText, disabled && styles.redeemTextDisabled]}>
              Redeem
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  )
}

/** Memoised — the rewards list re-renders on every balance refresh. */
export const RewardCard = React.memo(RewardCardComponent)

const makeStyles = (colors: Palette) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    marginBottom: 12,
    flex: 1,
    flexDirection: 'row',
    overflow: 'hidden',
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  image: {
    width: 80,
    height: 80,
    margin: 12,
  },
  info: {
    flex: 1,
    paddingVertical: 12,
    paddingRight: 12,
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  description: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  costBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.warningLight,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    gap: 4,
  },
  costText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.goldText,
  },
  redeemButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  redeemDisabled: {
    backgroundColor: colors.surfaceSecondary,
  },
  redeemText: {
    color: colors.textOnAccent,
    fontSize: 13,
    fontWeight: '600',
  },
  redeemTextDisabled: {
    color: colors.textTertiary,
  },
})
