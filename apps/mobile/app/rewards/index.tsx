import React, { useState } from 'react'
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  Alert,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { supabase } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useRewardsQuery, Reward, RewardRedemption } from '../../hooks/queries/useRewardsQuery'
import { RewardCard } from '../../components/rewards/RewardCard'
import { RewardForm } from '../../components/rewards/RewardForm'
import { ParentalLock } from '../../components/ParentalLock'
import { useAppTheme } from '../../theme'

export default function RewardsScreen() {
  const { currentMember } = useHousehold()
  const { accent, colors } = useAppTheme()
  const { rewards, redemptions, starBalances, loading, refresh } = useRewardsQuery()
  const [refreshing, setRefreshing] = useState(false)
  const [showParentalLock, setShowParentalLock] = useState(false)
  const [showRewardForm, setShowRewardForm] = useState(false)
  const [redeeming, setRedeeming] = useState<string | null>(null)

  const myBalance = currentMember ? (starBalances[currentMember.id]?.balance ?? 0) : 0
  const isAdmin = currentMember?.role === 'admin'

  // My redemption history
  const myRedemptions = currentMember
    ? redemptions.filter((r) => r.member_id === currentMember.id)
    : []

  const onRefresh = async () => {
    setRefreshing(true)
    await refresh()
    setRefreshing(false)
  }

  const handleRedeem = async (reward: Reward) => {
    if (!currentMember) return

    Alert.alert(
      'Redeem Reward',
      `Spend ${reward.star_cost} stars on "${reward.title}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Redeem',
          onPress: async () => {
            setRedeeming(reward.id)
            const { data, error } = await supabase.rpc('deduct_stars', {
              p_member_id: currentMember.id,
              p_reward_id: reward.id,
              p_stars_cost: reward.star_cost,
            })

            if (error) {
              Alert.alert('Error', error.message)
            } else if (!data) {
              Alert.alert('Insufficient Stars', `You need ${reward.star_cost} stars.`)
            } else {
              Alert.alert('Success', `"${reward.title}" redeemed! Pending approval.`)
              await refresh()
            }
            setRedeeming(null)
          },
        },
      ]
    )
  }

  const statusColor = (status: string) => {
    switch (status) {
      case 'approved':
        return colors.success
      case 'rejected':
        return colors.danger
      default:
        return colors.warning
    }
  }

  const statusLabel = (status: string) => {
    switch (status) {
      case 'approved':
        return 'Approved'
      case 'rejected':
        return 'Rejected'
      default:
        return 'Pending'
    }
  }

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    )
  }

  return (
    <View style={styles.container}>
      {/* Star Balance Header */}
      <View style={[styles.balanceHeader, { backgroundColor: accent }]}>
        <Text style={styles.balanceLabel}>Your Star Balance</Text>
        <View style={styles.balanceRow}>
          <Ionicons name="star" size={28} color={colors.gold} />
          <Text style={styles.balanceValue}>{myBalance}</Text>
        </View>
      </View>

      <FlatList
        data={rewards}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <RewardCard
            title={item.title}
            description={item.description}
            starCost={item.star_cost}
            imageUrl={item.image_url}
            currentBalance={myBalance}
            onRedeem={() => handleRedeem(item)}
            redeemDisabled={redeeming === item.id}
          />
        )}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        ListHeaderComponent={
          rewards.length > 0 ? (
            <Text style={styles.sectionTitle}>Available Rewards</Text>
          ) : null
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>No rewards yet</Text>
            <Text style={styles.emptySubtitle}>
              {isAdmin
                ? 'Create rewards to motivate your family!'
                : 'Ask a parent to create some rewards.'}
            </Text>
          </View>
        }
        ListFooterComponent={
          myRedemptions.length > 0 ? (
            <View style={styles.historySection}>
              <Text style={styles.sectionTitle}>Redemption History</Text>
              {myRedemptions.map((r) => {
                const reward = rewards.find((rw) => rw.id === r.reward_id)
                return (
                  <View
                    key={r.id}
                    style={styles.historyItem}
                    accessible
                    accessibilityLabel={`${reward?.title ?? 'Reward'}, ${r.stars_spent} stars, ${statusLabel(r.status)}`}
                  >
                    <View style={styles.historyInfo}>
                      <Text style={styles.historyTitle}>
                        {reward?.title ?? 'Unknown Reward'}
                      </Text>
                      <Text style={styles.historyMeta}>
                        {r.stars_spent} stars - {new Date(r.created_at).toLocaleDateString()}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.statusBadge,
                        { backgroundColor: statusColor(r.status) + '20' },
                      ]}
                    >
                      <Text style={[styles.statusText, { color: statusColor(r.status) }]}>
                        {statusLabel(r.status)}
                      </Text>
                    </View>
                  </View>
                )
              })}
            </View>
          ) : null
        }
      />

      {/* Admin: Create Reward */}
      {isAdmin && (
        <TouchableOpacity
          style={[styles.createButton, { backgroundColor: accent, shadowColor: accent }]}
          onPress={() => setShowParentalLock(true)}
          accessibilityLabel="Create a new reward"
          accessibilityRole="button"
        >
          <Text style={styles.createButtonText}>+ Create Reward</Text>
        </TouchableOpacity>
      )}

      <ParentalLock
        visible={showParentalLock}
        title="Admin Action"
        onUnlock={() => {
          setShowParentalLock(false)
          setShowRewardForm(true)
        }}
        onCancel={() => setShowParentalLock(false)}
      />

      <RewardForm
        visible={showRewardForm}
        onClose={() => setShowRewardForm(false)}
        onSaved={refresh}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  balanceHeader: {
    paddingHorizontal: 20,
    paddingVertical: 24,
    alignItems: 'center',
  },
  balanceLabel: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.8)',
    fontWeight: '500',
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  balanceValue: {
    fontSize: 36,
    fontWeight: '800',
    color: '#fff',
  },
  list: {
    padding: 20,
    paddingBottom: 100,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 12,
    color: '#333',
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#333',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#888',
    textAlign: 'center',
    paddingHorizontal: 40,
  },
  historySection: {
    marginTop: 24,
  },
  historyItem: {
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 14,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  historyInfo: {
    flex: 1,
  },
  historyTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#333',
  },
  historyMeta: {
    fontSize: 12,
    color: '#888',
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  createButton: {
    position: 'absolute',
    bottom: 32,
    left: 20,
    right: 20,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 6,
  },
  createButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
})
