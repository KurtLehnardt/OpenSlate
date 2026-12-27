import { usePresented } from '../../hooks/usePresented';
import React, { useState } from 'react';
import {
  View,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Text, TextInput } from '../ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useAppTheme, type Palette } from '../../theme';
import { useCreateTask, useUpdateTask } from '../../hooks/mutations/useTaskMutations';
import { useTasksQuery } from '../../hooks/queries/useTasksQuery';
import { ScreenContainer } from '../layout/ScreenContainer';
import { ChipSelect } from '../ui/ChipSelect';
import { DEFAULT_TASK_CATEGORIES, canonicalOption, commitNewOptions, mergeOptions } from '../../lib/chips';
import { pickerInitialIds, toggleMemberId } from '../../lib/member-assign';
import { scheduleFields, scheduleFormFrom, scheduleProblem, type ScheduleForm } from '../../lib/task-form-schedule';
import type { TaskScheduleFields as TaskScheduleColumns } from '../../lib/db/rows';
import { useHouseholdToday } from '../../hooks/useHouseholdToday';
import { TaskScheduleFields } from './TaskScheduleFields';
import { TaskPictureField } from './TaskPictureField';
import type { Task } from '@skylite/shared';
import { createAfterDismiss } from '../../lib/after-dismiss';
import { getDb, getRepos } from '../../lib/db/client';
import { starChangeNeedsAdmin } from '../../lib/device-mode';
import { storedDeviceMode } from '../../lib/device-mode-store';
import { hasAdminAccessNow, requireAdminAccess } from '../../lib/pin-guard';

interface TaskFormProps {
  visible: boolean;
  onClose: () => void;
  /** The task being edited; memberIds (schema v4), the schedule (schema v9) and the picture (schema v13) are read when present. */
  editTask?: (Task & Partial<TaskScheduleColumns> & { memberIds?: string[] | null; icon?: string | null }) | null;
}

export function TaskForm({ visible, onClose, editTask }: TaskFormProps) {
  // The sheet is closed while a save waits for the PIN. The owner still has the form open
  // (`visible`), so every edit stays here and the sheet comes back when the save did not happen.
  const [awaitingPin, setAwaitingPin] = useState(false);
  const modalVisible = usePresented(visible && !awaitingPin);
  const { members } = useHousehold();
  const { accent, colors } = useAppTheme();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  const createTask = useCreateTask();
  const updateTask = useUpdateTask();
  const [saving, setSaving] = useState(false);
  const { data: allTasks } = useTasksQuery();
  // A save that needs the PIN runs once the sheet is gone (a PIN modal cannot open over it).
  const [afterClose] = useState(() => createAfterDismiss());
  React.useEffect(() => () => afterClose.cancel(), [afterClose]);

  const [title, setTitle] = useState('');
  // The picture as stored (schema v13; lib/task-picture.ts), so saving never changes one this build cannot draw.
  const [icon, setIcon] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  // Text still sitting in the category '+' input; committed on Save.
  const categoryDraft = React.useRef('');
  // Every assigned member, primary first (schema v4: several members per task).
  const [assignedMemberIds, setAssignedMemberIds] = useState<string[]>([]);
  const [starValue, setStarValue] = useState(1);
  // Type, block, date, time and repeat (schema v9; lib/task-form-schedule.ts).
  const [schedule, setSchedule] = useState<ScheduleForm>(() => scheduleFormFrom(null));
  const today = useHouseholdToday();

  // Defaults, then every category already used by a task, then the selection
  // (so a just-added or legacy value always has a chip).
  const categoryOptions = React.useMemo(
    () => mergeOptions(DEFAULT_TASK_CATEGORIES, (allTasks ?? []).map((t) => t.category), [category]),
    [allTasks, category]
  );

  // Reset the form when it opens, or opens for another task. Keyed on the id, not the row: a
  // refetch of the same task (a sync, for example) must not throw the edits away.
  React.useEffect(() => {
    if (visible) {
      setTitle(editTask?.title ?? '');
      setIcon(editTask?.icon ?? null);
      setDescription(editTask?.description ?? '');
      setCategory(editTask?.category ?? '');
      // Soft-deleted members are not in the picker: leave them out of the state.
      setAssignedMemberIds(editTask ? pickerInitialIds(editTask, editTask.assigned_member_id, members) : []);
      setStarValue(editTask?.star_value ?? 1);
      setSchedule(scheduleFormFrom(editTask ? storedSchedule(editTask) : null));
    } else {
      setAwaitingPin(false);
    }
  }, [visible, editTask?.id]);

  const handleSave = async () => {
    // Guard the double-tap: without it, two taps before the first mutation
    // resolves create two tasks. The awaits below were also unguarded, so a
    // failure surfaced as an unhandled rejection and the modal just sat there.
    if (!title.trim() || saving) return;

    // A category typed into the '+' input but not added yet still counts.
    let chosen = category;
    if (categoryDraft.current.trim()) {
      const commit = commitNewOptions(categoryDraft.current, categoryOptions, category ? [category] : [], false);
      if (commit.error === 'too-long') {
        Alert.alert('Category too long', 'Shorten the new category or clear it, then save again.');
        return;
      }
      chosen = commit.selected[0] ?? category;
    }

    const problem = scheduleProblem(schedule, today);
    if (problem) {
      Alert.alert('Check the schedule', problem);
      return;
    }
    const columns = scheduleFields(schedule, editTask ? storedSchedule(editTask) : null, today);
    const { recurrence, ...scheduleColumns } = columns;

    const data = {
      title: title.trim(),
      icon: icon ?? undefined,
      description: description.trim() || undefined,
      // Chip spelling, so 'chores' and 'Chores' never become two filters.
      category: chosen.trim() ? canonicalOption(chosen, categoryOptions) : undefined,
      assigned_member_id: assignedMemberIds[0],
      memberIds: assignedMemberIds,
      star_value: starValue,
      recurrence: recurrence ?? undefined,
      schedule: scheduleColumns,
    };

    const save = () => (editTask ? updateTask.mutateAsync({ id: editTask.id, ...data }) : createTask.mutateAsync(data));
    const failedTitle = editTask ? 'Could not update task' : 'Could not create task';
    const failedMessage = (err: unknown) => (err instanceof Error ? err.message : 'Please try again.');
    const finish = () => {
      onClose();
      resetForm();
      setAwaitingPin(false);
    };
    // Not saved after the sheet closed for the PIN: say why, then bring the sheet back with
    // every edit. It opens from OK, so it never meets the alert.
    const reopenAfter = (alertTitle: string, message: string) =>
      Alert.alert(alertTitle, message, [{ text: 'OK', onPress: () => setAwaitingPin(false) }]);

    setSaving(true);
    try {
      /*
       * On a shared display (issue #366) setting what a chore is worth is an
       * admin action (starChangeNeedsAdmin): a tap there credits stars with no
       * PIN. Within the unlock window (or with no PIN) it saves at once; a PIN
       * modal cannot open over this sheet, so otherwise the sheet closes, the
       * PIN is asked once it is gone, and only then is the task saved. A
       * cancelled PIN, or a save that fails after it, says so and reopens the
       * sheet with the edits.
       */
      const mode = await storedDeviceMode(await getDb());
      if (starChangeNeedsAdmin(mode, await storedStarValue(editTask), starValue) && !(await hasAdminAccessNow())) {
        const reason = editTask ? 'Change star value' : 'New task with stars';
        // The '+' input closes with the sheet: keep a category still typed there as the chosen one.
        setCategory(chosen);
        categoryDraft.current = '';
        afterClose.arm(() => {
          void (async () => {
            if (!(await requireAdminAccess(reason))) {
              reopenAfter('Not saved', 'Setting what a chore is worth needs the Security PIN on a shared display. Your changes are still in the form.');
              return;
            }
            try {
              await save();
              finish();
            } catch (err) {
              reopenAfter(failedTitle, failedMessage(err));
            }
          })();
        });
        setAwaitingPin(true);
        return;
      }
      await save();
      finish();
    } catch (err) {
      Alert.alert(failedTitle, failedMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    setTitle('');
    setIcon(null);
    setDescription('');
    setCategory('');
    categoryDraft.current = '';
    setAssignedMemberIds([]);
    setStarValue(1);
    setSchedule(scheduleFormFrom(null));
  };

  const handleCancel = () => {
    if (saving) return;
    onClose();
    resetForm();
  };

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleCancel}
      onDismiss={() => afterClose.dismissed()}
    >
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={handleCancel}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{editTask ? 'Edit Task' : 'New Task'}</Text>
          <TouchableOpacity
            onPress={handleSave}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Save task"
            accessibilityState={{ disabled: !title.trim() || saving, busy: saving }}
            disabled={!title.trim() || saving}
          >
            {saving ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <Text
                style={[
                  styles.saveText,
                  { color: accent },
                  !title.trim() && styles.saveTextDisabled,
                ]}
              >
                Save
              </Text>
            )}
          </TouchableOpacity>
        </View>

        {/* Fields capped at the 'form' width on iPad; the header stays full-width. */}
        <ScreenContainer variant="form">
          <ScrollView
            style={styles.form}
            contentContainerStyle={styles.formContent}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
          >
            {/* Title */}
            <Text style={styles.label} accessibilityRole="text">Title</Text>
            <TextInput
              style={styles.input}
              value={title}
              onChangeText={setTitle}
              placeholder="Task title"
              placeholderTextColor={colors.placeholder}
              accessibilityLabel="Task title"
              autoFocus
            />

            {/* Picture: for a child who cannot read yet */}
            <Text style={styles.label}>Picture</Text>
            <TaskPictureField value={icon} onChange={setIcon} title={title} />

            {/* Description */}
            <Text style={styles.label}>Description</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={description}
              onChangeText={setDescription}
              placeholder="Optional description"
              placeholderTextColor={colors.placeholder}
              accessibilityLabel="Task description"
              multiline
              numberOfLines={3}
            />

            {/* Category */}
            <Text style={styles.label}>Category</Text>
            <ChipSelect
              options={categoryOptions}
              selected={category ? [category] : []}
              multi={false}
              onChange={(next) => setCategory(next[0] ?? '')}
              onDraftChange={(draft) => {
                categoryDraft.current = draft;
              }}
              addLabel="Add category"
              groupLabel="Category"
            />

            {/* Assigned Members: several can share one task */}
            <Text style={styles.label} nativeID="task-assign-label">
              Assign To
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.memberPicker}
              accessibilityLabel="Assign to, choose one or more members"
            >
              <TouchableOpacity
                style={[
                  styles.memberChip,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                  assignedMemberIds.length === 0 && { backgroundColor: accent, borderColor: accent },
                ]}
                onPress={() => setAssignedMemberIds([])}
                accessibilityRole="button"
                accessibilityLabel="Anyone, no member assigned"
                accessibilityState={{ selected: assignedMemberIds.length === 0 }}
              >
                <Text
                  style={[
                    styles.memberChipText,
                    { color: colors.textPrimary },
                    assignedMemberIds.length === 0 && { color: colors.textOnAccent },
                  ]}
                >
                  Anyone
                </Text>
              </TouchableOpacity>
              {members.map((member) => {
                const on = assignedMemberIds.includes(member.id);
                return (
                  <TouchableOpacity
                    key={member.id}
                    style={[
                      styles.memberChip,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                      on && { backgroundColor: accent, borderColor: accent },
                    ]}
                    onPress={() => setAssignedMemberIds((ids) => toggleMemberId(ids, member.id))}
                    accessibilityRole="checkbox"
                    accessibilityLabel={`Assign to ${member.name}`}
                    accessibilityState={{ checked: on }}
                  >
                    {on ? (
                      <Ionicons name="checkmark" size={14} color={colors.textOnAccent} style={styles.chipCheck} />
                    ) : (
                      <View style={[styles.chipDot, { backgroundColor: member.color ?? colors.textTertiary }]} />
                    )}
                    <Text style={[styles.memberChipText, { color: colors.textPrimary }, on && { color: colors.textOnAccent }]}>
                      {member.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Star Value */}
            <Text style={styles.label}>Star Value</Text>
            <View style={styles.stepper}>
              <TouchableOpacity
                style={styles.stepperButton}
                onPress={() => setStarValue(Math.max(1, starValue - 1))}
                accessibilityRole="button"
                accessibilityLabel="Decrease star value"
                disabled={starValue <= 1}
              >
                <Ionicons name="remove" size={22} color={starValue <= 1 ? colors.textDisabled : accent} />
              </TouchableOpacity>
              <View style={styles.stepperValue} accessible accessibilityLabel={`${starValue} stars`}>
                {Array.from({ length: starValue }, (_, i) => (
                  <Ionicons key={i} name="star" size={16} color={colors.warning} />
                ))}
              </View>
              <TouchableOpacity
                style={styles.stepperButton}
                onPress={() => setStarValue(Math.min(5, starValue + 1))}
                accessibilityRole="button"
                accessibilityLabel="Increase star value"
                disabled={starValue >= 5}
              >
                <Ionicons name="add" size={22} color={starValue >= 5 ? colors.textDisabled : accent} />
              </TouchableOpacity>
            </View>

            {/* Type, time of day, date, time and repeat (schema v9) */}
            <TaskScheduleFields form={schedule} onChange={setSchedule} today={today} />
          </ScrollView>
        </ScreenContainer>
      </View>
    </Modal>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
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
  headerButton: {
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  cancelText: {
    fontSize: 16,
    color: colors.textSecondary,
  },
  saveText: {
    fontSize: 16,
    fontWeight: '600',
  },
  saveTextDisabled: {
    color: colors.textDisabled,
  },
  // Horizontal padding comes from ScreenContainer (16pt on phones, as before).
  form: {
    flex: 1,
  },
  formContent: {
    paddingVertical: 16,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 6,
    marginTop: 16,
  },
  input: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 44,
    color: colors.textPrimary,
  },
  textArea: {
    height: 80,
    textAlignVertical: 'top',
  },
  memberPicker: {
    flexDirection: 'row',
  },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
    minHeight: 44,
  },
  memberChipText: {
    fontSize: 14,
    color: colors.textPrimary,
  },
  chipCheck: {
    marginRight: 6,
  },
  chipDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  stepperButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepperValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
});

/**
 * What the task is worth in the database now, which a sync may have changed since the form opened
 * (the form's own copy is used only when the row is gone). Null for a new task.
 */
async function storedStarValue(editTask: Pick<Task, 'id' | 'star_value'> | null | undefined): Promise<number | null> {
  if (!editTask) return null;
  const row = await (await getRepos()).tasks.get(editTask.id);
  return row ? row.star_value : editTask.star_value;
}

/** The stored schedule of a task being edited (pre-v9 rows lack the columns: their defaults). */
function storedSchedule(task: Partial<TaskScheduleColumns> & { recurrence: string | null }) {
  return {
    recurrence: task.recurrence ?? null,
    time_block: task.time_block ?? null,
    due_date: task.due_date ?? null,
    due_time: task.due_time ?? null,
    end_date: task.end_date ?? null,
    repeat_mode: task.repeat_mode ?? 'schedule',
    repeat_every_days: task.repeat_every_days ?? null,
  };
}
