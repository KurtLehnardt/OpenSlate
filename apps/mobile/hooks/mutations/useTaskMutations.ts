import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getDb, getRepos } from '../../lib/db/client';
import { storedDeviceMode } from '../../lib/device-mode-store';
import { readSelfMemberId } from '../../lib/household/current-member';
import { isPadDevice } from '../useDeviceMode';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useCelebrate } from '../../components/tasks/CelebrationScope';
import { householdDayWindow } from '../../lib/taskDay';
import { householdTodayKey } from '../../lib/dates';
import { completeTaskFor, memberDueToday, skipTaskFor, undoSkipFor } from '../../lib/mark-done-for';
import type { TaskCompletionRecord, TaskScheduleFields } from '../../lib/db/rows';
import { requireAdminAccess } from '../../lib/pin-guard';
import { buildTaskPatch } from './taskPatch';
import type { Task } from '@skylite/shared';

type CreateTaskInput = {
  title: string;
  description?: string;
  category?: string;
  assigned_member_id?: string;
  /** Every member (schema v4), primary first. */
  memberIds?: string[];
  star_value?: number;
  recurrence?: string;
  /** The picture (schema v13): one emoji. */
  icon?: string;
  /** The schema v9 schedule (lib/task-form-schedule.ts scheduleFields). */
  schedule?: TaskScheduleFields;
};

type UpdateTaskInput = {
  id: string;
} & Partial<CreateTaskInput>;

export function useCreateTask() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (input: CreateTaskInput) => {
      if (!household?.id) throw new Error('No household');
      const repos = await getRepos();
      return repos.tasks.create({
        household_id: household.id,
        title: input.title,
        description: input.description ?? null,
        category: input.category ?? null,
        assigned_member_id: input.assigned_member_id ?? null,
        memberIds: input.memberIds,
        star_value: input.star_value ?? 1,
        recurrence: input.recurrence ?? null,
        icon: input.icon ?? null,
        ...input.schedule,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] });
    },
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (input: UpdateTaskInput) => {
      const { id, ...updates } = input;
      const patch = buildTaskPatch(updates);
      const repos = await getRepos();
      const updated = await repos.tasks.update(id, patch);
      if (!updated) throw new Error('Task not found');
      return updated;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] });
    },
  });
}

export function useDeleteTask() {
  const queryClient = useQueryClient();
  const { household } = useHousehold();

  return useMutation({
    mutationFn: async (taskId: string) => {
      const repos = await getRepos();
      // Completions are kept (task_id becomes null), so earned stars stay.
      await repos.tasks.remove(taskId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] });
    },
  });
}

type CompletableTask = Task & { memberIds?: readonly string[] | null };

/**
 * Shared by useCompleteTask and useCompleteTaskFor: completes `task` for
 * `memberId` through completeTaskFor (lib/mark-done-for), which holds the
 * backstops (non-members of a shared task refused, admin access to credit
 * someone else), then refreshes everything a completion changes.
 *
 * stars_earned is the task's current star_value, read inside the insert.
 * onceSinceIso (completeTaskFor): at most one completion per member and
 * household day, so a double tap (or a second device) cannot award the stars
 * twice.
 *
 * The device mode (issue #366) is read from kv when the completion runs, not
 * from screen state, like every other access decision: on a shared display a
 * completion for any member needs no PIN.
 */
function useCompleteRunner() {
  const queryClient = useQueryClient();
  const { household, currentMember, currentMemberStored, members, timezone } = useHousehold();

  const run = async (task: CompletableTask, memberId: string) => {
    const repos = await getRepos();
    const deviceMode = await storedDeviceMode(await getDb());
    return completeTaskFor(task, memberId, {
      deviceMode,
      actorId: currentMember?.id,
      // Only the stored profile is recorded as completed_by, never the fallback.
      actorIsStored: currentMemberStored,
      activeMemberIds: members.map((m) => m.id),
      dayStartIso: householdDayWindow(timezone).startIso,
      requireAdmin: (reason) => requireAdminAccess(reason),
      alreadyDone: async (taskId, id, sinceIso) =>
        (await repos.taskCompletions.listForMember(id, { sinceIso })).some((c) => c.task_id === taskId),
      dueFor: (taskId, id) => memberDueToday(repos, taskId, id, members.map((m) => m.id), { today: householdTodayKey(timezone), tz: timezone }),
      complete: (taskId, id, opts) => repos.tasks.complete(taskId, id, opts),
      targetName: members.find((m) => m.id === memberId)?.name,
    });
  };

  // Skipping and undoing a skip are free for yourself only. On a shared display where nobody tapped the current
  // member, nobody is "yourself", so that member's chores take the PIN too (issue #498). Read when the action runs.
  const selfId = async () => readSelfMemberId(await getDb(), currentMember?.id, { isPad: isPadDevice() });

  const skip = async (task: CompletableTask, memberId: string) => {
    const repos = await getRepos();
    return skipTaskFor(task, memberId, {
      actorId: await selfId(),
      actorIsStored: currentMemberStored,
      activeMemberIds: members.map((m) => m.id),
      dayStartIso: householdDayWindow(timezone).startIso,
      requireAdmin: (reason) => requireAdminAccess(reason),
      alreadyDone: async (taskId, id, sinceIso) =>
        (await repos.taskCompletions.listForMember(id, { sinceIso })).some((c) => c.task_id === taskId),
      dueFor: (taskId, id) => memberDueToday(repos, taskId, id, members.map((m) => m.id), { today: householdTodayKey(timezone), tz: timezone }),
      skip: (taskId, id, opts) => repos.tasks.skip(taskId, id, opts),
      targetName: members.find((m) => m.id === memberId)?.name,
    });
  };

  const unskip = async (task: { id: string }, memberId: string) =>
    (await getRepos()).tasks.unskip(task.id, memberId, householdDayWindow(timezone).startIso);

  // Returned (awaited) on purpose: the mutation stays pending until the
  // refetches land, so screens' in-flight guards cover the stale window in
  // which the list still says "not done".
  const refresh = (task: { id: string }) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tasks', household?.id] }),
      queryClient.invalidateQueries({ queryKey: ['star-balances', household?.id] }),
      queryClient.invalidateQueries({ queryKey: ['task-completions', task.id] }),
    ]);

  /**
   * Undo of a completion from its toast (issue #366): removes exactly that
   * completion row by id, only while it is a 'done' row and its stars are not
   * spent (repos.tasks.undoCompletion).
   */
  const undoCompletion = async (completionId: string) => (await getRepos()).tasks.undoCompletion(completionId);

  return { run, skip, unskip, undoCompletion, refresh, currentMember, selfId };
}

/**
 * Completes a task for the device's current member (stars go to them). A
 * shared task is completed by its own members only (lib/tasks-segment
 * completionState); the UI hides Mark Done, completeTaskFor is the backstop.
 */
export function useCompleteTask() {
  const { run, refresh, currentMember } = useCompleteRunner();
  // A tick on this device, the only kind that is celebrated (issue #525). Null: it was done already.
  const celebrate = useCelebrate();

  return useMutation({
    mutationFn: async (task: CompletableTask) => {
      if (!currentMember) throw new Error('No current member');
      return run(task, currentMember.id);
    },
    onSuccess: async (completion, task) => {
      await refresh(task);
      if (completion) celebrate(completion);
    },
  });
}

/**
 * "Mark done for…" (issue #202): completes a task for `memberId`, who earns
 * the stars. Crediting someone other than the current member needs admin
 * access (requireAdminAccess inside completeTaskFor); it rejects with
 * AdminAccessDeniedError when the PIN is cancelled.
 */
export function useCompleteTaskFor() {
  const { run, refresh } = useCompleteRunner();
  const celebrate = useCelebrate();

  return useMutation({
    mutationFn: ({ task, memberId }: { task: CompletableTask; memberId: string }) => run(task, memberId),
    onSuccess: async (completion, { task }) => {
      await refresh(task);
      if (completion) celebrate(completion);
    },
  });
}

/**
 * Undo from the completion toast (issue #366): takes back exactly the
 * completion the toast announced (by id), while the toast is up. Free on a
 * shared display (undoCompletionAccess); the toast is only offered there.
 * Resolves 'removed', 'gone' (undone or deleted elsewhere meanwhile) or
 * 'spent' (its stars are already spent, for example on a pending reward:
 * nothing is changed, so a balance never goes below zero).
 */
export function useUndoCompletion() {
  const { undoCompletion, refresh } = useCompleteRunner();

  return useMutation({
    mutationFn: ({ completion }: { task: { id: string }; completion: Pick<TaskCompletionRecord, 'id' | 'status'> }) => {
      if (completion.status === 'skipped') throw new Error('A skip is undone with Undo skip');
      return undoCompletion(completion.id);
    },
    onSuccess: (_result, { task }) => refresh(task),
  });
}

/**
 * Skip for today (schema v9): `memberId` skips the task for the household
 * day, earning no stars. Skipping for yourself is free; skipping for anyone
 * else asks for the PIN (skipTaskFor rejects with AdminAccessDeniedError
 * when it is cancelled). Resolves null when it was already handled today.
 */
export function useSkipTask() {
  const { skip, refresh } = useCompleteRunner();

  return useMutation({
    mutationFn: ({ task, memberId }: { task: CompletableTask; memberId: string }) => skip(task, memberId),
    onSuccess: (_row, { task }) => refresh(task),
  });
}

/**
 * Undo a skip for today: removes `memberId`'s skip of the task for the
 * household day (never a completion). Undoing your own skip is free; undoing
 * someone else's asks for the PIN (undoSkipFor), also for a skip made on an
 * unassigned chore.
 */
export function useUndoSkip() {
  const { unskip, refresh, selfId } = useCompleteRunner();

  return useMutation({
    mutationFn: async ({ task, memberId, name }: { task: { id: string }; memberId: string; name?: string }) =>
      undoSkipFor(task.id, memberId, {
        actorId: await selfId(),
        requireAdmin: (reason) => requireAdminAccess(reason),
        unskip: (taskId, id) => unskip({ id: taskId }, id),
        targetName: name,
      }),
    onSuccess: (_removed, { task }) => refresh(task),
  });
}
