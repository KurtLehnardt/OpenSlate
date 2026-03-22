import React from 'react'
import { View, Text, TouchableOpacity, Image, StyleSheet } from 'react-native'

interface RewardCardProps {
  title: string
  description: string | null
  starCost: number
  imageUrl: string | null
  currentBalance: number
  onRedeem: () => void
  redeemDisabled?: boolean
}

export function RewardCard({
  title,
  description,
  starCost,
  imageUrl,
  currentBalance,
  onRedeem,
  redeemDisabled = false,
}: RewardCardProps) {
  const canAfford = currentBalance >= starCost
  const disabled = redeemDisabled || !canAfford

  return (
    <View
      style={styles.card}
      accessibilityLabel={`Reward: ${title}, costs ${starCost} stars${!canAfford ? ', insufficient stars' : ''}`}
    >
      {imageUrl ? (
        <Image
          source={{ uri: imageUrl }}
          style={styles.image}
          accessibilityLabel={`Image for ${title}`}
        />
      ) : (
        <View style={styles.imagePlaceholder}>
          <Text style={styles.placeholderIcon}>*</Text>
        </View>
      )}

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
            <Text style={styles.starIcon}>*</Text>
            <Text style={styles.costText}>{starCost}</Text>
          </View>

          <TouchableOpacity
            style={[styles.redeemButton, disabled && styles.redeemDisabled]}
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

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    marginBottom: 12,
    flexDirection: 'row',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  image: {
    width: 80,
    height: 80,
    borderRadius: 8,
    margin: 12,
  },
  imagePlaceholder: {
    width: 80,
    height: 80,
    borderRadius: 8,
    margin: 12,
    backgroundColor: '#FEF3C7',
    justifyContent: 'center',
    alignItems: 'center',
  },
  placeholderIcon: {
    fontSize: 28,
    color: '#F59E0B',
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
    color: '#1a1a1a',
  },
  description: {
    fontSize: 13,
    color: '#888',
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
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    gap: 4,
  },
  starIcon: {
    fontSize: 14,
    color: '#F59E0B',
  },
  costText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#92400E',
  },
  redeemButton: {
    backgroundColor: '#4F46E5',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  redeemDisabled: {
    backgroundColor: '#E5E7EB',
  },
  redeemText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  redeemTextDisabled: {
    color: '#9CA3AF',
  },
})
