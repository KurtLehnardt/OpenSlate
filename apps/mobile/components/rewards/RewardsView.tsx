import React, { useMemo, useRef, useState } from 'react'
import {
  View,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  Alert,
} from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { getDb, getRepos } from '../../lib/db/client'
import { readSelfMemberId } from '../../lib/household/current-member'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useRewardsQuery, type Reward } from '../../hooks/queries/useRewardsQuery'
import { RewardCard } from '../../components/rewards/RewardCard'
import { RewardForm } from '../../components/rewards/RewardForm'
import { requireAdminAccess, showAdminControls } from '../../lib/pin-guard'
import { primaryAction } from '../../lib/tasks-segment'
import { usePinSet } from '../../hooks/useAdminGate'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAppTheme, MIN_TAP_TARGET, withAlpha, type Palette } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { useLayoutWidth } from '../../hooks/useLayoutWidth'
import { useReduceMotion } from '../../hooks/useReduceMotion'
import { TreasureAnimation } from './TreasureAnimation'
import { RedeemerSheet, type RedeemerReward } from './RedeemerSheet'
import { isPadDevice, useDeviceMode } from '../../hooks/useDeviceMode'
import { bestBalance } from '../../lib/reward-redeemers'
import { buildStarChips, chipBalanceLabel } from '../../lib/tasks-segment'
import { startCelebration, type Celebration } from '../../lib/reward-celebration'
import { breakpoint as toBreakpoint, getColumns, maxContentWidth, sidePadding } from '../../lib/layout'
import { MemberMark } from '../household/MemberAvatar'

const GRID_GAP = 12

interface RewardsViewProps {
  /**
   * Shown inside the Tasks screen (under its segmented control and star chips)
   * instead of as its own stack screen: no big balance header (the chips show
   * every balance) and no extra bottom inset (the tab bar already covers it).
   */
  embedded?: boolean
}

/**
 * Rewards list, redemption history and admin approvals. Used by the Tasks
 * screen's Rewards segment and by the /rewards route (deep links).
 *
 * On a shared family display (issue #366) there is no "you": a reward can be
 * redeemed when any member can afford it, Redeem asks "Who is redeeming?"
 * (RedeemerSheet), and the history lists everyone's redemptions. Redeeming
 * asks for no PIN on any device; approving stays behind it.
 */
export function RewardsView({ embedded = false }: RewardsViewProps) {
  const { currentMember, members } = useHousehold()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const insets = useSafeAreaInsets()
  const bottomInset = embedded ? 0 : insets.bottom
  const [listWidth, onListLayout] = useLayoutWidth()
  const pad = sidePadding(toBreakpoint(listWidth))
  const contentStyle = useContentStyle('wide')
  const available = Math.min(listWidth, maxContentWidth('wide')) - 2 * pad
  const cols = getColumns(available, 300, 3, GRID_GAP)
  const itemWidth = cols > 1 ? (available - GRID_GAP * (cols - 1)) / cols : undefined
  const { rewards, redemptions, starBalances, loading, refresh } = useRewardsQuery()
  const [refreshing, setRefreshing] = useState(false)
  const [showRewardForm, setShowRewardForm] = useState(false)
  const [redeeming, setRedeeming] = useState<string | null>(null)
  const { shared } = useDeviceMode()
  // Shared display: the reward whose "Who is redeeming?" sheet is open.
  const [choosingFor, setChoosingFor] = useState<RedeemerReward | null>(null)
  // Read here, in the always-mounted view, so the value is settled before any celebration mounts.
  const reduceMotion = useReduceMotion()
  const [celebration, setCelebration] = useState<Celebration | null>(null)
  const lastCelebrated = useRef<string | null>(null)
  const celebrationRef = useRef<Celebration | null>(null)
  const endCelebration = () => {
    celebrationRef.current = null
    setCelebration(null)
  }

  const myBalance = currentMember ? (starBalances[currentMember.id]?.balance ?? 0) : 0
  // What a reward card is judged against: the profile's balance, or on a shared display the best one.
  const cardBalance = shared ? bestBalance(members, starBalances) : myBalance
  // Approving and creating rewards are admin actions (issue #96): shown to
  // admins, and to every profile when a PIN is set (the PIN decides). Each
  // one re-checks with requireAdminAccess when it runs (PIN or unlock window).
  const pinSet = usePinSet()
  const isAdmin = showAdminControls(currentMember, pinSet === true)
  const onCreate = async () => {
    // The PIN modal is gone when this resolves, so the form sheet can open.
    if (await requireAdminAccess('New reward')) setShowRewardForm(true)
  }
  const onDecide = async (id: string, action: 'approve' | 'reject') => {
    if (await requireAdminAccess(action === 'approve' ? 'Approve reward' : 'Reject reward')) await decide(id, action)
  }

  // My redemption history (everyone's on a shared display, each with its member's name).
  const myRedemptions = shared
    ? redemptions
    : currentMember
      ? redemptions.filter((r) => r.member_id === currentMember.id)
      : []

  const pendingRedemptions = redemptions.filter((r) => r.status === 'pending')
  const memberName = (id: string) => members.find((m) => m.id === id)?.name ?? 'Member'
  const rewardTitle = (id: string | null) => rewards.find((rw) => rw.id === id)?.title ?? 'Unknown Reward'

  const onRefresh = async () => {
    setRefreshing(true)
    await refresh()
    setRefreshing(false)
  }

  const handleRedeem = async (reward: Reward) => {
    // A shared display asks who is redeeming; the pick is the confirmation.
    if (shared) {
      setChoosingFor({ id: reward.id, title: reward.title, star_cost: reward.star_cost })
      return
    }
    if (!currentMember) return
    const memberId = currentMember.id

    Alert.alert(
      'Redeem Reward',
      `Spend ${reward.star_cost} stars on "${reward.title}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Redeem', onPress: () => void redeemFor(reward, memberId) },
      ]
    )
  }

  /** Redeems `reward` for `memberId` (pending until a parent approves it) and celebrates. */
  const redeemFor = async (reward: Pick<Reward, 'id' | 'title' | 'star_cost'>, memberId: string) => {
    setRedeeming(reward.id)
    try {
      const repos = await getRepos()
      const res = await repos.rewards.redeem(reward.id, memberId)
      if (res.ok) {
        // The celebration replaces the success alert and does not block the next tap. It plays now,
        // while the child is holding the iPad, and it says the redemption is still pending: redeem
        // always creates a pending redemption that an admin approves later (#96).
        const next = startCelebration(celebrationRef.current, res, reward.title, lastCelebrated.current)
        if (next && next !== celebrationRef.current) {
          lastCelebrated.current = next.id
          celebrationRef.current = next
          setCelebration(next)
        } else {
          // One is already playing (a quick second redeem): do not stack, say it plainly.
          Alert.alert('Success', `"${reward.title}" redeemed! Pending approval.`)
        }
      } else if (res.reason === 'insufficient_stars') {
        Alert.alert('Insufficient Stars', `You need ${reward.star_cost} stars.`)
      } else {
        Alert.alert('Not Available', 'This reward is no longer available.')
      }
      await refresh()
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not redeem this reward.')
    }
    setRedeeming(null)
  }

  const decide = async (id: string, action: 'approve' | 'reject') => {
    if (!currentMember) return
    try {
      const repos = await getRepos()
      // Where nobody tapped the current member on a shared display, the approver is not known: left empty, as
      // completed_by is (issue #498).
      const approver = await readSelfMemberId(await getDb(), currentMember.id, { isPad: isPadDevice() })
      const out =
        action === 'approve'
          ? await repos.redemptions.approve(id, approver)
          : await repos.redemptions.reject(id, approver)
      if (!out) Alert.alert('Already decided', 'This request is no longer pending.')
      await refresh()
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not update this request.')
    }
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

  /** The badge label color: the text-grade variant of statusColor. */
  const statusTextColor = (status: string) => {
    switch (status) {
      case 'approved':
        return colors.successText
      case 'rejected':
        return colors.dangerText
      default:
        return colors.goldText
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
      {/* Star balances. A shared display has no "you": every member's balance, as on the Tasks screen. */}
      {!embedded && shared && (
        <View style={styles.sharedBalances} accessibilityRole="summary" accessibilityLabel="Star balances">
          {buildStarChips(members, Object.entries(starBalances).map(([memberId, b]) => ({ memberId, balance: b.balance })), null).map((chip) => (
            <View key={chip.memberId} style={styles.balanceChip} accessible accessibilityLabel={chipBalanceLabel(chip)}>
              <MemberMark avatar={chip.avatar_url} color={chip.color} size={24} dotStyle={styles.balanceChipDot} />
              <Text style={styles.balanceChipName} numberOfLines={1}>{chip.name}</Text>
              <Ionicons name="star" size={16} color={colors.gold} />
              <Text style={styles.balanceChipStars}>{chip.stars}</Text>
            </View>
          ))}
        </View>
      )}
      {/* Star Balance Header */}
      {!embedded && !shared && (
        <View style={[styles.balanceHeader, { backgroundColor: accent }]}>
          <Text style={styles.balanceLabel}>Your Star Balance</Text>
          <View style={styles.balanceRow}>
            <Ionicons name="star" size={28} color={colors.gold} />
            <Text style={styles.balanceValue}>{myBalance}</Text>
          </View>
        </View>
      )}

      <View style={styles.listWrapper} onLayout={onListLayout}>
      <FlatList
        key={cols}
        numColumns={cols}
        columnWrapperStyle={cols > 1 ? styles.columnWrapper : undefined}
        data={rewards}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={itemWidth ? { width: itemWidth } : styles.gridItemFull}>
          <RewardCard
            title={item.title}
            description={item.description}
            starCost={item.star_cost}
            imageUrl={item.image_url}
            currentBalance={cardBalance}
            onRedeem={() => handleRedeem(item)}
            redeemDisabled={redeeming === item.id}
          />
          </View>
        )}
        contentContainerStyle={[contentStyle, styles.list, { paddingBottom: 100 + bottomInset, paddingHorizontal: pad }]}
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
          myRedemptions.length > 0 || (isAdmin && pendingRedemptions.length > 0) ? (
            <View style={styles.historySection}>
              {isAdmin && pendingRedemptions.length > 0 && (
                <View style={styles.approvalSection}>
                  <Text style={styles.sectionTitle}>Pending Approval</Text>
                  {pendingRedemptions.map((r) => (
                    <View key={r.id} style={styles.historyItem}>
                      <View style={styles.historyInfo}>
                        <Text style={styles.historyTitle}>{rewardTitle(r.reward_id)}</Text>
                        <Text style={styles.historyMeta}>
                          {memberName(r.member_id)} - {r.stars_spent} stars
                        </Text>
                      </View>
                      <View style={styles.decisionButtons}>
                        <TouchableOpacity
                          style={[styles.decisionButton, { backgroundColor: colors.success }]}
                          onPress={() => void onDecide(r.id, 'approve')}
                          accessibilityRole="button"
                          accessibilityLabel={`Approve ${rewardTitle(r.reward_id)} for ${memberName(r.member_id)}`}
                        >
                          <Text style={[styles.decisionText, { color: colors.textOnSuccess }]}>Approve</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.decisionButton, { backgroundColor: colors.danger }]}
                          onPress={() => void onDecide(r.id, 'reject')}
                          accessibilityRole="button"
                          accessibilityLabel={`Reject ${rewardTitle(r.reward_id)} for ${memberName(r.member_id)}`}
                        >
                          <Text style={[styles.decisionText, { color: colors.textOnDanger }]}>Reject</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              )}
              {myRedemptions.length > 0 && (
              <Text style={styles.sectionTitle}>Redemption History</Text>
              )}
              {myRedemptions.map((r) => {
                const reward = rewards.find((rw) => rw.id === r.reward_id)
                return (
                  <View
                    key={r.id}
                    style={styles.historyItem}
                    accessible
                    accessibilityLabel={`${reward?.title ?? 'Reward'}${shared ? `, ${memberName(r.member_id)}` : ''}, ${r.stars_spent} stars, ${statusLabel(r.status)}`}
                  >
                    <View style={styles.historyInfo}>
                      <Text style={styles.historyTitle}>
                        {reward?.title ?? 'Unknown Reward'}
                      </Text>
                      <Text style={styles.historyMeta}>
                        {shared ? `${memberName(r.member_id)} - ` : ''}{r.stars_spent} stars - {new Date(r.created_at).toLocaleDateString()}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.statusBadge,
                        { backgroundColor: statusColor(r.status) + '20' },
                      ]}
                    >
                      <Text style={[styles.statusText, { color: statusTextColor(r.status) }]}>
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
      </View>

      {/* Admin: Create Reward */}
      {primaryAction('rewards', isAdmin) === 'new-reward' && (
        <View
          style={[styles.createWrapper, { bottom: bottomInset + 24, paddingHorizontal: pad }]}
          pointerEvents="box-none"
        >
          <TouchableOpacity
            style={[styles.createButton, { backgroundColor: accent, shadowColor: accent }]}
            onPress={() => void onCreate()}
            accessibilityLabel="Create a new reward"
            accessibilityRole="button"
          >
            <Text style={styles.createButtonText}>+ Create Reward</Text>
          </TouchableOpacity>
        </View>
      )}

      {celebration && <TreasureAnimation
          key={celebration.id}
          rewardTitle={celebration.title}
          reduceMotion={reduceMotion}
          onComplete={endCelebration}
        />}

      <RedeemerSheet
        reward={choosingFor}
        members={members}
        balances={starBalances}
        onPick={(reward, memberId) => void redeemFor(reward, memberId)}
        onClose={() => setChoosingFor(null)}
      />

      <RewardForm
        visible={showRewardForm}
        onClose={() => setShowRewardForm(false)}
        onSaved={refresh}
      />
    </View>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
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
    color: withAlpha(colors.textOnAccent, 0.8),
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
    color: colors.textOnAccent,
  },
  listWrapper: {
    flex: 1,
  },
  sharedBalances: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
  },
  balanceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: MIN_TAP_TARGET,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  balanceChipDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  balanceChipName: {
    fontSize: 15,
    color: colors.textPrimary,
    maxWidth: 160,
  },
  balanceChipStars: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.goldText,
  },
  list: {
    paddingVertical: 20,
  },
  columnWrapper: {
    gap: GRID_GAP,
  },
  gridItemFull: {
    flex: 1,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 12,
    color: colors.textPrimary,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 40,
  },
  historySection: {
    marginTop: 24,
  },
  approvalSection: {
    marginBottom: 24,
  },
  decisionButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  decisionButton: {
    paddingHorizontal: 14,
    borderRadius: 8,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  decisionText: {
    color: colors.textOnAccent,
    fontSize: 13,
    fontWeight: '600',
  },
  historyItem: {
    backgroundColor: colors.surface,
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
    color: colors.textPrimary,
  },
  historyMeta: {
    fontSize: 12,
    color: colors.textSecondary,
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
  createWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  createButton: {
    width: '100%',
    maxWidth: 480,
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
    color: colors.textOnAccent,
    fontSize: 16,
    fontWeight: '700',
  },
})
