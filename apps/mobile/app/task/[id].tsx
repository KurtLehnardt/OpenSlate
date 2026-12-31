import React, { useCallback, useMemo, useRef, useState } from 'react'
import {
  View,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native'
import { Text } from '../../components/ui/Text'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Ionicons } from '@expo/vector-icons'
import type { TaskCompletionRecord } from '../../lib/db/rows'
import type { TaskWithMembers } from '../../lib/db/repos/types'
import { getRepos } from '../../lib/db/client'
import { useHousehold } from '../../contexts/HouseholdContext'
import { isCompletedToday } from '../../lib/taskDay'
import { useCompleteTask, useDeleteTask, useSkipTask, useUndoSkip } from '../../hooks/mutations/useTaskMutations'
import { useHouseholdToday } from '../../hooks/useHouseholdToday'
import { describeTaskRepeat, dueLabel, lastDoneFor, repeatRule, scheduleKind, shortDate, taskDay } from '../../lib/task-schedule'
import { TIME_BLOCK_LABELS } from '../../lib/time-blocks'
import { canActToday } from '../../lib/task-board'
import { isSkippedFor } from '../../lib/task-progress'
import { MarkDoneForSheet, type MarkDoneForTask } from '../../components/tasks/MarkDoneForSheet'
import { AdminAccessDeniedError, canMarkDoneForAnyone, markDoneRoute, markDoneTargets, skipTarget, undoSkipLabel, undoSkipTargets } from '../../lib/mark-done-for'
import { TaskForm } from '../../components/tasks/TaskForm'
import { TaskPicture } from '../../components/tasks/TaskPicture'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { useAppTheme, readableOnLoose, type Palette } from '../../theme'
import { assignedIds, assigneesLabel, membersFor } from '../../lib/member-assign'
import { assignedToHint, completionState, sharedProgressLabel } from '../../lib/tasks-segment'
import { completedByLabel, historyMemberHeading } from '../../lib/completion-actor'
import { confirmDelete } from '../../lib/delete-guard'
import { useDeviceMode } from '../../hooks/useDeviceMode'
import { useCompletionUndo } from '../../hooks/useCompletionUndo'
import { PantryToast } from '../../components/pantry/PantryToast'
import { CelebrationScope } from '../../components/tasks/CelebrationScope'

const MAX_STAR_ICONS = 5
const HISTORY_LIMIT = 20

/** The screen, with the celebrations for a chore that is ticked on it (issue #525). */
export default function TaskDetailRoute() {
  return (
    <CelebrationScope>
      <TaskDetailScreen />
    </CelebrationScope>
  )
}

function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { household, members, currentMember, timezone: householdTimezone } = useHousehold()
  const { accent, colors } = useAppTheme()
  const timeFmt = useTimeFormat()
  const formatCompletedAt = (iso: string): string => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? 'Unknown date' : timeFmt.formatDateTime(d)
  }
  const styles = useMemo(() => makeStyles(colors), [colors])
  const completeTask = useCompleteTask()
  const deleteTask = useDeleteTask()
  const skipTask = useSkipTask()
  const undoSkip = useUndoSkip()
  const today = useHouseholdToday()
  // Shared family display (issue #366): Mark Done asks who did it, with no PIN, and Undo follows.
  const { mode: deviceMode, shared } = useDeviceMode()
  const { toast, dismiss: dismissToast, onCompleted } = useCompletionUndo()
  const [showEdit, setShowEdit] = useState(false)
  // Whether "Mark done for…" is open, and who it highlights. The sheet gets the live task (markDoneTask).
  const [markDoneFor, setMarkDoneFor] = useState<{ preselectId: string | null } | null>(null)

  const { data: task, isLoading } = useQuery({
    queryKey: ['task', id],
    queryFn: async (): Promise<TaskWithMembers | null> => {
      if (!id) return null
      return (await getRepos()).tasks.get(id)
    },
    enabled: !!id,
  })

  const { data: completions = [] } = useQuery({
    queryKey: ['task-completions', id],
    queryFn: async (): Promise<TaskCompletionRecord[]> => {
      if (!id) return []
      return (await getRepos()).taskCompletions.listForTask(id, { limit: HISTORY_LIMIT })
    },
    enabled: !!id,
  })

  // When each member last did it (since the schedule started), straight from
  // the repo: the 20 history rows above say nothing about a long history.
  // Under 'task-completions' so every completion and skip refreshes it.
  const { data: lastDoneBy } = useQuery({
    queryKey: ['task-completions', id, 'last-done'],
    queryFn: async (): Promise<Record<string, string>> => (id ? (await getRepos()).tasks.lastDoneBy(id) : {}),
    enabled: !!id,
  })

  // Every member, removed ones included, for "Marked done by …" (schema v7):
  // an actor who was removed since is named "a former member". Refreshed on
  // members changes ('task-completions' in useLocalInvalidation).
  const { data: historyMembers = members } = useQuery({
    queryKey: ['task-completions', id, 'members', household?.id],
    queryFn: async () => (household ? (await getRepos()).members.list(household.id, { includeDeleted: true }) : []),
    enabled: !!household,
  })

  // Every member of the task (schema v4), primary first.
  const assigned = useMemo(
    () => (task ? membersFor(assignedIds(task, task.assigned_member_id), members) : []),
    [members, task]
  )
  const assignedMember = assigned[0]

  const taskColor = assignedMember?.color || accent

  const starValue = Math.max(0, Math.floor(task?.star_value ?? 0))
  const starIcons = Math.min(starValue, MAX_STAR_ICONS)

  // Same day boundary the tasks list uses (lib/taskDay.ts): the household's
  // calendar day, so the list and this screen always agree.
  // A shared task (several members) is completed per member: done here means
  // done by this device's current member (lib/tasks-segment completionState).
  const todayCompletions = useMemo(() => {
    const todays = completions.filter((c) => isCompletedToday([c.completed_at], householdTimezone))
    const by = [...new Set(todays.map((c) => c.member_id))]
    const doneBy = new Set(todays.filter((c) => c.status !== 'skipped').map((c) => c.member_id))
    return {
      isCompletedToday: todays.length > 0,
      completedTodayBy: by,
      // Skip for today (schema v9): handled, but by a skip only.
      skippedTodayBy: by.filter((m) => !doneBy.has(m)),
    }
  }, [completions, householdTimezone])
  const completion = useMemo(() => {
    if (!task) return null
    return completionState(
      { ...task, ...todayCompletions },
      currentMember?.id,
      members.map((m) => m.id)
    )
  }, [todayCompletions, task, currentMember?.id, members])
  // "Mark done for…" (issue #202): offered while someone can still be credited,
  // also when the viewer may not complete a shared task themselves (a parent).
  const markDoneTask = useMemo<MarkDoneForTask | null>(
    () => (task ? { ...task, ...todayCompletions, lastDoneBy } : null),
    [task, todayCompletions, lastDoneBy]
  )
  const canMarkDoneFor = useMemo(
    () => !!markDoneTask && lastDoneBy !== undefined && canMarkDoneForAnyone(markDoneTargets(markDoneTask, members, currentMember?.id, { today, tz: householdTimezone })),
    [markDoneTask, members, currentMember?.id, lastDoneBy, today, householdTimezone]
  )
  const completedToday = completion?.done ?? false
  const activeIds = useMemo(() => members.map((m) => m.id), [members])
  const skippedToday = !!task && isSkippedFor({ ...task, ...todayCompletions }, currentMember?.id, activeIds)
  // Skip for today: for the viewer, or a single assignee's chore (PIN asked in skipTaskFor).
  const skipFor = task ? skipTarget(task, currentMember?.id, activeIds) : null
  // Every skip made today can be undone: your own freely, anyone else's with the PIN.
  const undoOptions = useMemo(
    () =>
      undoSkipTargets(todayCompletions, currentMember?.id, activeIds).map((memberId) => {
        const name = members.find((m) => m.id === memberId)?.name
        return { memberId, name, label: undoSkipLabel(memberId, currentMember?.id, name) }
      }),
    [todayCompletions, currentMember?.id, activeIds, members]
  )
  const handleSkip = useCallback(() => {
    if (!task || !skipFor) return
    skipTask.mutateAsync({ task, memberId: skipFor }).catch((error: unknown) => {
      if (error instanceof AdminAccessDeniedError) return
      Alert.alert('Could not skip task', error instanceof Error ? error.message : 'Please try again.')
    })
  }, [task, skipFor, skipTask])
  const handleUndoSkip = useCallback(
    (memberId: string, name?: string) => {
      if (!task) return
      undoSkip.mutateAsync({ task, memberId, name }).catch((error: unknown) => {
        if (error instanceof AdminAccessDeniedError) return
        Alert.alert('Could not undo the skip', error instanceof Error ? error.message : 'Please try again.')
      })
    },
    [task, undoSkip]
  )
  // When it is due (schema v9), as of the household's today, as the viewer sees it.
  // lastDoneBy is undefined while it loads: without it a chore that is not due
  // would read as due, so Mark Done stays disabled until it lands.
  const scheduleLoading = lastDoneBy === undefined
  const lastDoneAt = task ? lastDoneFor(task, lastDoneBy, currentMember?.id, activeIds) : null
  const day = task ? taskDay(task, { today, tz: householdTimezone, lastDoneAt }) : null
  // Not due today (reached from Show all): it cannot be done or skipped early,
  // that would not count for its schedule.
  const notDue = !canActToday(day ? { day } : null)
  const dueText = task && day ? dueLabel(task, day, today, timeFmt.formatHHmm) : null
  // A viewer outside a shared task's members may not complete it (completionState).
  const canComplete = completion?.canComplete ?? true
  const blocked = completedToday || !canComplete || notDue || scheduleLoading

  // The earner, looked up with removed members included: a removed one reads
  // "A former member" (lib/completion-actor), like the actor line.
  const memberName = useCallback(
    (memberId: string) => historyMemberHeading(memberId, historyMembers),
    [historyMembers]
  )

  // The hook's mutation stays pending until the refetch lands; this ref closes
  // the synchronous gap before React re-renders with isPending.
  const isCompleting = useRef(false)
  const handleComplete = useCallback(() => {
    if (!task || isCompleting.current || completeTask.isPending || completedToday || !canComplete || notDue || scheduleLoading) return
    // A chore assigned to someone else must not credit the viewer (a parent on
    // a child's task): open "Mark done for…" with the sole assignee preselected.
    const route = markDoneRoute(task, currentMember?.id, members.map((m) => m.id), deviceMode)
    if (route.kind === 'sheet') {
      setMarkDoneFor({ preselectId: route.preselectId })
      return
    }
    isCompleting.current = true
    completeTask.mutate(task, {
      onSettled: () => {
        isCompleting.current = false
      },
      onError: (error) => {
        Alert.alert(
          'Could not complete task',
          error instanceof Error ? error.message : 'Please try again.'
        )
      },
    })
  }, [task, completeTask, completedToday, canComplete, notDue, scheduleLoading, currentMember?.id, members, deviceMode])

  // The PIN first when one is set, on every device (issue #366, lib/delete-guard.ts), then the question.
  const handleDelete = useCallback(() => {
    if (!task) return
    void confirmDelete(
      'task',
      { title: 'Delete Task', message: `Are you sure you want to delete "${task.title}"?` },
      () => {
        deleteTask.mutate(task.id, {
          onSuccess: () => router.back(),
          onError: (error) => {
            Alert.alert(
              'Could not delete task',
              error instanceof Error ? error.message : 'Please try again.'
            )
          },
        })
      },
      { alert: Alert.alert }
    )
  }, [task, deleteTask, router])

  const handleCloseEdit = useCallback(() => {
    setShowEdit(false)
    queryClient.invalidateQueries({ queryKey: ['task', id] })
  }, [queryClient, id])

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    )
  }

  if (!task) {
    return (
      <View style={styles.loadingContainer}>
        <Text style={styles.errorText}>Task not found</Text>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <Text style={[styles.backButtonText, { color: accent }]}>Go Back</Text>
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <View style={styles.container}>
      {/*
        Capped at the 'form' width and centred on iPad. Sections carry their
        own 20pt inset, so the container adds no side padding of its own.
      */}
      <ScreenContainer variant="form" style={styles.formColumn}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          {/* Banner */}
          <View style={[styles.banner, { backgroundColor: taskColor }]}>
            {/* The picture stands above the title (nothing is drawn without one). */}
            <View style={styles.bannerPicture}>
              <TaskPicture icon={task.icon} size={64} />
            </View>
            <Text
              style={[styles.bannerTitle, { color: readableOnLoose(taskColor) }]}
              accessibilityRole="header"
            >
              {task.title}
            </Text>
            <View
              style={styles.bannerStars}
              accessible
              accessibilityLabel={`Worth ${starValue} star${starValue !== 1 ? 's' : ''}`}
            >
              {Array.from({ length: starIcons }, (_, i) => (
                <Ionicons key={i} name="star" size={16} color={colors.gold} />
              ))}
              {starValue > MAX_STAR_ICONS && (
                <Text style={[styles.bannerStarOverflow, { color: readableOnLoose(taskColor) }]}>
                  x{starValue}
                </Text>
              )}
            </View>
          </View>

          {/* Status */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>STATUS</Text>
            <View style={styles.statusRow}>
              <Ionicons
                name={skippedToday ? 'play-skip-forward-circle' : completedToday ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={completedToday && !skippedToday ? colors.success : colors.textTertiary}
              />
              <Text
                style={[
                  styles.sectionValue,
                  styles.statusText,
                  completedToday && !skippedToday && { color: colors.successText },
                ]}
              >
                {skippedToday ? 'Skipped today' : completedToday ? 'Completed today' : 'Not completed today'}
                {completion?.shared ? ` (${sharedProgressLabel(completion)})` : ''}
              </Text>
            </View>
          </View>

          {task.description ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>DESCRIPTION</Text>
              <Text style={styles.sectionBody}>{task.description}</Text>
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>ASSIGNED TO</Text>
            {assigned.length > 0 ? (
              <View accessible accessibilityLabel={assigneesLabel(assigned.map((m) => m.name))}>
                {assigned.map((m) => (
                  <View key={m.id} style={styles.memberRow}>
                    <View style={[styles.memberDot, { backgroundColor: m.color ?? colors.textTertiary }]} />
                    <Text style={styles.sectionValue}>{m.name}</Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.sectionValue}>Anyone</Text>
            )}
          </View>

          {task.category ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>CATEGORY</Text>
              <Text style={styles.sectionValue}>{task.category}</Text>
            </View>
          ) : null}

          {/* Type and schedule (schema v9): routine block, date and time, repeat, end. */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>TYPE</Text>
            <Text style={styles.sectionValue}>
              {task.time_block ? `${TIME_BLOCK_LABELS[task.time_block]} routine` : 'Chore'}
            </Text>
          </View>

          {task.due_date || task.due_time ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{repeatRule(task.recurrence) || scheduleKind(task) === 'completion' ? 'STARTS' : 'DUE'}</Text>
              <Text style={styles.sectionValue}>
                {[task.due_date ? shortDate(task.due_date, today) : null, task.due_time ? timeFmt.formatHHmm(task.due_time) : null]
                  .filter(Boolean)
                  .join(', ')}
              </Text>
              {dueText && !completedToday ? <Text style={styles.emptyHistory}>{dueText}</Text> : null}
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>REPEATS</Text>
            <Text style={styles.sectionValue}>{describeTaskRepeat(task)}</Text>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>REWARD</Text>
            <Text style={styles.sectionValue}>
              {starValue} star{starValue !== 1 ? 's' : ''} per completion
            </Text>
          </View>

          {/* Completion history */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>HISTORY</Text>
            {completions.length === 0 ? (
              <Text style={styles.emptyHistory}>Not completed yet.</Text>
            ) : (
              <>
              {completions.every((c) => c.status === 'skipped') ? (
                <Text style={styles.emptyHistory}>Only skipped so far. Not completed yet.</Text>
              ) : null}
              {completions.map((completion) => {
                const isSkip = completion.status === 'skipped'
                const markedBy = completedByLabel(completion, historyMembers, isSkip ? 'Skipped by' : 'Marked done by')
                return (
                  <View
                    key={completion.id}
                    style={styles.historyRow}
                    accessible
                    accessibilityLabel={[
                      memberName(completion.member_id),
                      isSkip ? 'skipped' : `earned ${completion.stars_earned} ${completion.stars_earned === 1 ? 'star' : 'stars'}`,
                      formatCompletedAt(completion.completed_at),
                      ...(markedBy ? [markedBy] : []),
                    ].join(', ')}
                  >
                    <Ionicons
                      name={isSkip ? 'play-skip-forward-circle' : 'checkmark-circle'}
                      size={16}
                      color={isSkip ? colors.textTertiary : colors.success}
                    />
                    <View style={styles.historyContent}>
                      <Text style={styles.historyWho}>{memberName(completion.member_id)}</Text>
                      <Text style={styles.historyWhen}>
                        {formatCompletedAt(completion.completed_at)}
                      </Text>
                      {markedBy ? <Text style={styles.historyWhen}>{markedBy}</Text> : null}
                    </View>
                    {isSkip ? (
                      <Text style={styles.historyWhen}>Skipped</Text>
                    ) : (
                      <Text style={[styles.historyStars, { color: colors.goldText }]}>+{completion.stars_earned}</Text>
                    )}
                  </View>
                )
              })}
              </>
            )}
          </View>

          {/* Actions */}
          <View style={styles.actions}>
            <TouchableOpacity
              style={[
                styles.primaryButton,
                { backgroundColor: blocked ? colors.surfaceSecondary : colors.taskComplete },
              ]}
              onPress={handleComplete}
              disabled={blocked || completeTask.isPending}
              accessibilityLabel={
                skippedToday
                  ? 'Skipped today'
                  : completedToday
                  ? 'Already completed today'
                  : !canComplete
                    ? assignedToHint(assigned.map((m) => m.name))
                    : notDue
                      ? 'Not due today'
                      : 'Mark task done'
              }
              accessibilityRole="button"
              accessibilityState={{ disabled: blocked || completeTask.isPending }}
            >
              <Text
                style={[
                  styles.primaryButtonText,
                  { color: blocked ? colors.textPrimary : colors.textOnTaskComplete },
                ]}
              >
                {skippedToday ? 'Skipped Today' : completedToday ? 'Completed Today' : !canComplete ? assignedToHint(assigned.map((m) => m.name)) : notDue ? 'Not due today' : 'Mark Done'}
              </Text>
            </TouchableOpacity>

            {canMarkDoneFor && markDoneTask && !notDue ? (
              <TouchableOpacity
                style={[styles.primaryButton, { backgroundColor: colors.surfaceSecondary }]}
                onPress={() => setMarkDoneFor({ preselectId: null })}
                accessibilityLabel="Mark done for a family member"
                accessibilityRole="button"
              >
                <Text style={[styles.primaryButtonText, { color: colors.textPrimary }]}>Mark done for…</Text>
              </TouchableOpacity>
            ) : null}

            {skipFor && !completedToday && !notDue && !scheduleLoading ? (
              <TouchableOpacity
                style={[styles.primaryButton, { backgroundColor: colors.surfaceSecondary }]}
                onPress={handleSkip}
                disabled={skipTask.isPending || undoSkip.isPending}
                accessibilityLabel="Skip for today. Earns no stars and keeps the streak"
                accessibilityRole="button"
                accessibilityState={{ disabled: skipTask.isPending || undoSkip.isPending }}
              >
                <Text style={[styles.primaryButtonText, { color: colors.textPrimary }]}>Skip for today</Text>
              </TouchableOpacity>
            ) : null}

            {undoOptions.map((o) => (
              <TouchableOpacity
                key={o.memberId}
                style={[styles.primaryButton, { backgroundColor: colors.surfaceSecondary }]}
                onPress={() => handleUndoSkip(o.memberId, o.name)}
                disabled={skipTask.isPending || undoSkip.isPending}
                accessibilityLabel={`${o.label} for today`}
                accessibilityRole="button"
                accessibilityState={{ disabled: skipTask.isPending || undoSkip.isPending }}
              >
                <Text style={[styles.primaryButtonText, { color: colors.textPrimary }]}>{o.label}</Text>
              </TouchableOpacity>
            ))}

            <TouchableOpacity
              style={[styles.primaryButton, { backgroundColor: accent }]}
              onPress={() => setShowEdit(true)}
              accessibilityLabel="Edit task"
              accessibilityRole="button"
            >
              <Text style={styles.primaryButtonText}>Edit Task</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.deleteButton}
              onPress={handleDelete}
              accessibilityLabel="Delete task"
              accessibilityRole="button"
            >
              <Text style={styles.deleteButtonText}>Delete Task</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </ScreenContainer>

      {/* Reuses the same form the tasks tab uses, so create and edit stay in sync. */}
      <MarkDoneForSheet
        task={markDoneFor ? markDoneTask : null}
        preselectId={markDoneFor?.preselectId}
        onClose={() => setMarkDoneFor(null)}
        onCompleted={shared ? onCompleted : undefined}
      />
      <TaskForm visible={showEdit} onClose={handleCloseEdit} editTask={task} />
      <PantryToast toast={toast} onDismiss={dismissToast} />
    </View>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  errorText: {
    fontSize: 16,
    color: colors.textSecondary,
    marginBottom: 16,
  },
  backButton: {
    paddingHorizontal: 20,
    minHeight: 44,
    justifyContent: 'center',
  },
  backButtonText: {
    fontSize: 16,
    fontWeight: '600',
  },
  formColumn: {
    paddingHorizontal: 0,
    backgroundColor: colors.surface,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 40,
  },
  banner: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingVertical: 24,
  },
  bannerPicture: {
    alignSelf: 'flex-start',
  },
  bannerTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: colors.textOnAccent,
  },
  bannerStars: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 2,
  },
  bannerStarOverflow: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textOnAccent,
    marginLeft: 4,
  },
  section: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderLight,
  },
  sectionLabel: {
    fontSize: 12,
    color: colors.textTertiary,
    marginBottom: 4,
    letterSpacing: 0.5,
  },
  sectionValue: {
    fontSize: 16,
    color: colors.textPrimary,
  },
  sectionBody: {
    fontSize: 15,
    color: colors.textSecondary,
    lineHeight: 22,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusText: {
    color: colors.textSecondary,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  memberDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  emptyHistory: {
    fontSize: 15,
    color: colors.textTertiary,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  historyContent: {
    flex: 1,
  },
  historyWho: {
    fontSize: 15,
    color: colors.textPrimary,
    fontWeight: '500',
  },
  historyWhen: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 1,
  },
  historyStars: {
    fontSize: 14,
    fontWeight: '700',
  },
  actions: {
    paddingHorizontal: 20,
    paddingTop: 24,
    gap: 12,
  },
  primaryButton: {
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  primaryButtonText: {
    color: colors.textOnAccent,
    fontSize: 16,
    fontWeight: '600',
  },
  deleteButton: {
    backgroundColor: colors.dangerLight,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  deleteButtonText: {
    color: colors.dangerText,
    fontSize: 16,
    fontWeight: '600',
  },
})
