import { usePresented } from '../../hooks/usePresented'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { View, Modal, TouchableOpacity, ScrollView, StyleSheet, Platform, Alert } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useHouseholdToday } from '../../hooks/useHouseholdToday'
import { useCompleteTaskFor } from '../../hooks/mutations/useTaskMutations'
import { useDeviceMode } from '../../hooks/useDeviceMode'
import type { CompletedTask, ToastCompletion } from '../../hooks/useCompletionUndo'
import { createAfterDismiss } from '../../lib/after-dismiss'
import {
  AdminAccessDeniedError,
  markDoneForLabel,
  markDoneTargets,
  type MarkDoneTarget,
} from '../../lib/mark-done-for'
import { useAppTheme, readableOnLoose, MIN_TAP_TARGET, type Palette } from '../../theme'
import type { TaskWithMembers } from '../../lib/db/repos/types'
import { TaskPicture } from './TaskPicture'
import { MemberAvatar } from '../household/MemberAvatar'
import { memberInitial } from '../../lib/member-avatar'

/** A task with today's completions per member (TaskWithCompletions fits). */
export type MarkDoneForTask = TaskWithMembers & { isCompletedToday: boolean; completedTodayBy: string[]; skippedTodayBy?: string[]; lastDoneBy?: Record<string, string> }

interface MarkDoneForSheetProps {
  /** The task to complete; null while closed. */
  task: MarkDoneForTask | null
  /** The member to highlight (the sole assignee when plain Mark Done was routed here). */
  preselectId?: string | null
  onClose: () => void
  /** A pick completed the task (the screen shows its Undo toast on a shared display, issue #366). */
  onCompleted?: (task: CompletedTask, memberName: string | undefined, completion: ToastCompletion) => void
}

/**
 * "Mark done for…" (issue #202): lists the task's active assigned members (all
 * active members when it is unassigned) and completes the task for the one
 * picked, who earns the stars. Completing for yourself is free; for anyone
 * else the mutation asks for admin access (requireAdminAccess, issue #96).
 *
 * On a shared family display (issue #366) it asks "Who did it?": there is no
 * "you" on a shared device, and a pick credits that member with no PIN.
 *
 * The sheet closes FIRST and the completion runs once it is dismissed, so the
 * PIN modal can open: iOS presents one modal at a time.
 */
export function MarkDoneForSheet({ task, preselectId = null, onClose, onCompleted }: MarkDoneForSheetProps) {
  const visible = task !== null
  const modalVisible = usePresented(visible)
  const { members, currentMember, timezone } = useHousehold()
  const today = useHouseholdToday()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const completeFor = useCompleteTaskFor()
  const { shared } = useDeviceMode()
  // A shared display has no "you": nobody is marked as the viewer.
  const viewerId = shared ? null : currentMember?.id
  const [afterDismiss] = useState(() => createAfterDismiss())
  useEffect(() => () => afterDismiss.cancel(), [afterDismiss])
  // Keep showing the task while the sheet slides out.
  const lastTask = useRef<MarkDoneForTask | null>(null)
  if (task) lastTask.current = task
  const shown = task ?? lastTask.current
  // One pick at a time: a second tap before the first completion settles is ignored.
  const picking = useRef(false)

  const targets = useMemo(
    () => (shown ? markDoneTargets(shown, members, viewerId, { today, tz: timezone }) : []),
    [shown, members, viewerId, today, timezone]
  )
  // The PIN note: only where crediting someone else can ask for it (never on a shared display).
  const anyOther = !shared && targets.some((t) => !t.isSelf && !t.done && t.due)

  const choose = (target: MarkDoneTarget) => {
    if (!shown || target.done || !target.due || picking.current || completeFor.isPending) return
    picking.current = true
    const picked = shown
    afterDismiss.arm(() => {
      completeFor.mutate(
        { task: picked, memberId: target.id },
        {
          onSuccess: (completion) => {
            if (completion) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
              onCompleted?.({ id: picked.id, title: picked.title }, target.name, completion)
            } else {
              // null: this member already completed it today (another device, or a stale list).
              Alert.alert('Already done today', `${target.name} already completed this task today.`)
            }
          },
          onError: (error) => {
            // A cancelled PIN is the user's own choice: no alert.
            if (error instanceof AdminAccessDeniedError) return
            Alert.alert('Could not complete task', error instanceof Error ? error.message : 'Please try again.')
          },
          onSettled: () => {
            picking.current = false
          },
        }
      )
    })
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
            {shared ? 'Who did it?' : 'Mark done for…'}
          </Text>
          <TouchableOpacity
            onPress={close}
            style={[styles.headerSide, styles.headerRight]}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={[styles.doneText, { color: accent }]}>Cancel</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={styles.list}>
          {shown ? (
            <View style={styles.taskPicture}>
              <TaskPicture icon={shown.icon} size={64} />
            </View>
          ) : null}
          {shown ? (
            <Text style={styles.taskTitle} numberOfLines={2}>
              {shown.title}
            </Text>
          ) : null}
          {targets.length === 0 ? <Text style={styles.empty}>No members yet.</Text> : null}
          {targets.map((target) => (
            <TouchableOpacity
              key={target.id}
              style={[
                styles.row,
                (target.done || !target.due) && styles.rowDone,
                !target.done && target.due && target.id === preselectId && { borderColor: accent, backgroundColor: colors.primaryLight },
              ]}
              onPress={() => choose(target)}
              disabled={target.done || !target.due}
              accessibilityRole="button"
              accessibilityLabel={markDoneForLabel(target)}
              accessibilityState={{ disabled: target.done || !target.due, selected: !target.done && target.due && target.id === preselectId }}
            >
              <MemberAvatar
                avatar={target.avatar_url}
                initial={memberInitial(target.name)}
                size={40}
                fill={target.color ?? colors.textTertiary}
                textColor={readableOnLoose(target.color ?? colors.textTertiary)}
                textStyle={styles.avatarText}
              />
              <View style={styles.rowText}>
                <Text style={styles.name}>{target.isSelf ? `${target.name} (you)` : target.name}</Text>
                <Text style={styles.status}>{target.skipped ? 'Skipped today' : target.done ? 'Done today' : target.notDueText ?? 'Not done today'}</Text>
              </View>
              {target.skipped ? (
                <Ionicons name="play-skip-forward-circle" size={22} color={colors.textTertiary} />
              ) : target.done ? (
                <Ionicons name="checkmark-circle" size={22} color={colors.success} />
              ) : null}
            </TouchableOpacity>
          ))}
          {anyOther ? (
            <Text style={styles.hint}>
              Crediting someone else changes their stars, so it asks for the security PIN when one is set.
            </Text>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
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
  doneText: { fontSize: 16, fontWeight: '600' },
  list: { padding: 16, width: '100%', maxWidth: 560, alignSelf: 'center' },
  taskPicture: { alignSelf: 'flex-start' },
  taskTitle: { fontSize: 15, color: colors.textSecondary, marginBottom: 12 },
  empty: { fontSize: 15, color: colors.textSecondary, textAlign: 'center', marginTop: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginBottom: 8,
    minHeight: MIN_TAP_TARGET + 12,
  },
  rowDone: { opacity: 0.6 },
  avatarText: { fontSize: 18, fontWeight: '700' },
  rowText: { flex: 1 },
  name: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
  status: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
  hint: { fontSize: 13, color: colors.textSecondary, marginTop: 8 },
})
