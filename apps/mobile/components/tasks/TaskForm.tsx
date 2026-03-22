import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Platform,
} from 'react-native';
import { useHousehold } from '../../contexts/HouseholdContext';
import { useCreateTask, useUpdateTask } from '../../hooks/mutations/useTaskMutations';
import type { Task } from '@skylite/shared';

interface TaskFormProps {
  visible: boolean;
  onClose: () => void;
  editTask?: Task | null;
}

const RECURRENCE_OPTIONS = ['none', 'daily', 'weekly', 'monthly'] as const;

export function TaskForm({ visible, onClose, editTask }: TaskFormProps) {
  const { members } = useHousehold();
  const createTask = useCreateTask();
  const updateTask = useUpdateTask();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [assignedMemberId, setAssignedMemberId] = useState('');
  const [starValue, setStarValue] = useState(1);
  const [recurrence, setRecurrence] = useState<string>('none');

  // Reset form when editTask changes (opening for edit vs create)
  React.useEffect(() => {
    if (visible) {
      setTitle(editTask?.title ?? '');
      setDescription(editTask?.description ?? '');
      setCategory(editTask?.category ?? '');
      setAssignedMemberId(editTask?.assigned_member_id ?? '');
      setStarValue(editTask?.star_value ?? 1);
      setRecurrence(editTask?.recurrence ?? 'none');
    }
  }, [visible, editTask]);

  const handleSave = async () => {
    if (!title.trim()) return;

    const data = {
      title: title.trim(),
      description: description.trim() || undefined,
      category: category.trim() || undefined,
      assigned_member_id: assignedMemberId || undefined,
      star_value: starValue,
      recurrence: recurrence === 'none' ? undefined : recurrence,
    };

    if (editTask) {
      await updateTask.mutateAsync({ id: editTask.id, ...data });
    } else {
      await createTask.mutateAsync(data);
    }

    onClose();
    resetForm();
  };

  const resetForm = () => {
    setTitle('');
    setDescription('');
    setCategory('');
    setAssignedMemberId('');
    setStarValue(1);
    setRecurrence('none');
  };

  const handleCancel = () => {
    onClose();
    resetForm();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={handleCancel}>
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
            disabled={!title.trim()}
          >
            <Text style={[styles.saveText, !title.trim() && styles.saveTextDisabled]}>Save</Text>
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.form} keyboardShouldPersistTaps="handled">
          {/* Title */}
          <Text style={styles.label} accessibilityRole="text">Title</Text>
          <TextInput
            style={styles.input}
            value={title}
            onChangeText={setTitle}
            placeholder="Task title"
            accessibilityLabel="Task title"
            autoFocus
          />

          {/* Description */}
          <Text style={styles.label}>Description</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            value={description}
            onChangeText={setDescription}
            placeholder="Optional description"
            accessibilityLabel="Task description"
            multiline
            numberOfLines={3}
          />

          {/* Category */}
          <Text style={styles.label}>Category</Text>
          <TextInput
            style={styles.input}
            value={category}
            onChangeText={setCategory}
            placeholder="e.g. Chores, Homework"
            accessibilityLabel="Task category"
          />

          {/* Assigned Member */}
          <Text style={styles.label}>Assign To</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.memberPicker}>
            <TouchableOpacity
              style={[styles.memberChip, !assignedMemberId && styles.memberChipSelected]}
              onPress={() => setAssignedMemberId('')}
              accessibilityRole="button"
              accessibilityLabel="Unassigned"
              accessibilityState={{ selected: !assignedMemberId }}
            >
              <Text style={[styles.memberChipText, !assignedMemberId && styles.memberChipTextSelected]}>
                Anyone
              </Text>
            </TouchableOpacity>
            {members.map((member) => (
              <TouchableOpacity
                key={member.id}
                style={[styles.memberChip, assignedMemberId === member.id && styles.memberChipSelected]}
                onPress={() => setAssignedMemberId(member.id)}
                accessibilityRole="button"
                accessibilityLabel={member.name}
                accessibilityState={{ selected: assignedMemberId === member.id }}
              >
                <View style={[styles.chipDot, { backgroundColor: member.color ?? '#999' }]} />
                <Text
                  style={[
                    styles.memberChipText,
                    assignedMemberId === member.id && styles.memberChipTextSelected,
                  ]}
                >
                  {member.name}
                </Text>
              </TouchableOpacity>
            ))}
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
              <Text style={styles.stepperButtonText}>-</Text>
            </TouchableOpacity>
            <Text style={styles.stepperValue} accessibilityLabel={`${starValue} stars`}>
              {'*'.repeat(starValue)} {starValue}
            </Text>
            <TouchableOpacity
              style={styles.stepperButton}
              onPress={() => setStarValue(Math.min(5, starValue + 1))}
              accessibilityRole="button"
              accessibilityLabel="Increase star value"
              disabled={starValue >= 5}
            >
              <Text style={styles.stepperButtonText}>+</Text>
            </TouchableOpacity>
          </View>

          {/* Recurrence */}
          <Text style={styles.label}>Recurrence</Text>
          <View style={styles.recurrenceRow}>
            {RECURRENCE_OPTIONS.map((option) => (
              <TouchableOpacity
                key={option}
                style={[styles.recurrenceChip, recurrence === option && styles.recurrenceChipSelected]}
                onPress={() => setRecurrence(option)}
                accessibilityRole="button"
                accessibilityLabel={option}
                accessibilityState={{ selected: recurrence === option }}
              >
                <Text
                  style={[
                    styles.recurrenceChipText,
                    recurrence === option && styles.recurrenceChipTextSelected,
                  ]}
                >
                  {option.charAt(0).toUpperCase() + option.slice(1)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 16 : 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
    backgroundColor: '#FFF',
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
    color: '#1A1A1A',
  },
  cancelText: {
    fontSize: 16,
    color: '#666',
  },
  saveText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#3B82F6',
  },
  saveTextDisabled: {
    color: '#CCC',
  },
  form: {
    flex: 1,
    padding: 16,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333',
    marginBottom: 6,
    marginTop: 16,
  },
  input: {
    backgroundColor: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: 44,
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
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    marginRight: 8,
    minHeight: 44,
  },
  memberChipSelected: {
    backgroundColor: '#3B82F6',
    borderColor: '#3B82F6',
  },
  memberChipText: {
    fontSize: 14,
    color: '#333',
  },
  memberChipTextSelected: {
    color: '#FFF',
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
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepperButtonText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#3B82F6',
  },
  stepperValue: {
    fontSize: 16,
    fontWeight: '500',
    color: '#333',
  },
  recurrenceRow: {
    flexDirection: 'row',
    gap: 8,
  },
  recurrenceChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: 44,
    justifyContent: 'center',
  },
  recurrenceChipSelected: {
    backgroundColor: '#3B82F6',
    borderColor: '#3B82F6',
  },
  recurrenceChipText: {
    fontSize: 14,
    color: '#333',
  },
  recurrenceChipTextSelected: {
    color: '#FFF',
  },
});
