import React, { useEffect, useState } from 'react'
import {
  View,
  Text,
  TextInput,
  Modal,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { getRepos } from '../../lib/db/client'
import { useHousehold } from '../../contexts/HouseholdContext'
import { ADMIN_ACCESS_EXPIRED_MESSAGE, ADMIN_ACCESS_EXPIRED_TITLE, hasAdminAccessNow } from '../../lib/pin-guard'
import { createSubmitGuard } from '../../lib/submit-guard'
import { useAppTheme, MIN_TAP_TARGET } from '../../theme'
import { useContentStyle } from '../layout/ScreenContainer'

const MIN_STAR_COST = 1
const MAX_STAR_COST = 100
const STAR_COST_PRESETS = [5, 10, 20, 50]

interface RewardFormProps {
  visible: boolean
  onClose: () => void
  /** Called after a successful write so the caller can refetch. */
  onSaved: () => void
}

/**
 * Create a reward. Mirrors apps/web reward-form.tsx: title, description,
 * star cost and an image URL (the web form takes a URL too — there is no
 * upload pipeline). `is_active` is left to the column default.
 *
 * Saves to the local database through `repos.rewards`. The caller gates the
 * form behind the parental lock; there is no server-side admin check locally.
 */
export function RewardForm({ visible, onClose, onSaved }: RewardFormProps) {
  const { household } = useHousehold()
  const { accent, colors } = useAppTheme()
  const contentStyle = useContentStyle('form')

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [starCost, setStarCost] = useState(5)
  const [imageUrl, setImageUrl] = useState('')
  const [saving, setSaving] = useState(false)
  // One save at a time, taken before the first await (lib/submit-guard.ts).
  const [submit] = useState(createSubmitGuard)

  useEffect(() => {
    if (visible) {
      setTitle('')
      setDescription('')
      setStarCost(5)
      setImageUrl('')
    }
  }, [visible])

  const clampCost = (value: number) =>
    Math.min(MAX_STAR_COST, Math.max(MIN_STAR_COST, Math.floor(value)))

  const handleCostInput = (text: string) => {
    const parsed = parseInt(text.replace(/[^0-9]/g, ''), 10)
    setStarCost(Number.isFinite(parsed) ? clampCost(parsed) : MIN_STAR_COST)
  }

  const handleSave = () => submit.run(saveReward)

  const saveReward = async () => {
    // Re-checked on submit (issue #96): the unlock window may have expired
    // while the form was open. No PIN prompt here: it cannot be shown over
    // this sheet, so close and ask the user to start again.
    if (!(await hasAdminAccessNow())) {
      Alert.alert(ADMIN_ACCESS_EXPIRED_TITLE, ADMIN_ACCESS_EXPIRED_MESSAGE, [{ text: 'OK', onPress: onClose }])
      return
    }
    if (!title.trim()) {
      Alert.alert('Title Required', 'Please enter a reward title.')
      return
    }
    if (!household) {
      Alert.alert('No Household', 'You need a household before creating rewards.')
      return
    }

    const trimmedUrl = imageUrl.trim()
    if (trimmedUrl && !/^https?:\/\/\S+$/i.test(trimmedUrl)) {
      Alert.alert('Invalid Image URL', 'Enter a full URL starting with http:// or https://, or leave it blank.')
      return
    }

    setSaving(true)
    try {
      const repos = await getRepos()
      await repos.rewards.create({
        household_id: household.id,
        title: title.trim(),
        description: description.trim() || null,
        star_cost: clampCost(starCost),
        image_url: trimmedUrl || null,
      })

      onSaved()
      onClose()
    } catch (err) {
      Alert.alert(
        'Could not create reward',
        err instanceof Error ? err.message : 'Please try again.'
      )
    } finally {
      setSaving(false)
    }
  }

  const handleCancel = () => {
    if (saving) return
    onClose()
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleCancel}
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
          <Text style={styles.headerTitle}>New Reward</Text>
          <TouchableOpacity
            onPress={handleSave}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Save reward"
            accessibilityState={{ disabled: !title.trim() || saving, busy: saving }}
            disabled={!title.trim() || saving}
          >
            {saving ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <Text
                style={[styles.saveText, { color: accent }, !title.trim() && styles.saveTextDisabled]}
              >
                Save
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.form}
          contentContainerStyle={[contentStyle, styles.formContent]}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          <Text style={styles.label}>Title</Text>
          <TextInput
            style={styles.input}
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Movie night pick"
            accessibilityLabel="Reward title"
            autoFocus
          />

          <Text style={styles.label}>Description</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            value={description}
            onChangeText={setDescription}
            placeholder="Optional description"
            accessibilityLabel="Reward description"
            multiline
            numberOfLines={3}
          />

          <Text style={styles.label}>Star Cost</Text>
          <View style={styles.stepper}>
            <TouchableOpacity
              style={styles.stepperButton}
              onPress={() => setStarCost((c) => clampCost(c - 1))}
              disabled={starCost <= MIN_STAR_COST}
              accessibilityRole="button"
              accessibilityLabel="Decrease star cost"
              accessibilityState={{ disabled: starCost <= MIN_STAR_COST }}
            >
              <Ionicons
                name="remove"
                size={22}
                color={starCost <= MIN_STAR_COST ? colors.textDisabled : accent}
              />
            </TouchableOpacity>
            <TextInput
              style={styles.costInput}
              value={String(starCost)}
              onChangeText={handleCostInput}
              keyboardType="number-pad"
              accessibilityLabel={`Star cost, ${starCost}`}
            />
            <TouchableOpacity
              style={styles.stepperButton}
              onPress={() => setStarCost((c) => clampCost(c + 1))}
              disabled={starCost >= MAX_STAR_COST}
              accessibilityRole="button"
              accessibilityLabel="Increase star cost"
              accessibilityState={{ disabled: starCost >= MAX_STAR_COST }}
            >
              <Ionicons
                name="add"
                size={22}
                color={starCost >= MAX_STAR_COST ? colors.textDisabled : accent}
              />
            </TouchableOpacity>
          </View>

          <View style={styles.presetRow}>
            {STAR_COST_PRESETS.map((preset) => {
              const selected = starCost === preset
              return (
                <TouchableOpacity
                  key={preset}
                  style={[styles.presetChip, selected && { backgroundColor: accent, borderColor: accent }]}
                  onPress={() => setStarCost(preset)}
                  accessibilityRole="button"
                  accessibilityLabel={`${preset} stars`}
                  accessibilityState={{ selected }}
                >
                  <Ionicons
                    name="star"
                    size={13}
                    color={selected ? colors.white : colors.warning}
                  />
                  <Text style={[styles.presetText, selected && styles.presetTextSelected]}>
                    {preset}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>

          <Text style={styles.label}>Image URL</Text>
          <TextInput
            style={styles.input}
            value={imageUrl}
            onChangeText={setImageUrl}
            placeholder="https://..."
            accessibilityLabel="Reward image URL"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
          <Text style={styles.hint}>Optional. Shown as the reward thumbnail.</Text>
        </ScrollView>
      </View>
    </Modal>
  )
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
    minWidth: MIN_TAP_TARGET,
    minHeight: MIN_TAP_TARGET,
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
  },
  saveTextDisabled: {
    color: '#CCC',
  },
  form: {
    flex: 1,
  },
  formContent: {
    paddingVertical: 16,
    paddingBottom: 32,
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
    minHeight: MIN_TAP_TARGET,
  },
  textArea: {
    height: 80,
    textAlignVertical: 'top',
  },
  hint: {
    fontSize: 12,
    color: '#888',
    marginTop: 6,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stepperButton: {
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    borderRadius: 22,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  costInput: {
    backgroundColor: '#FFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    paddingHorizontal: 14,
    minHeight: MIN_TAP_TARGET,
    minWidth: 80,
    fontSize: 16,
    textAlign: 'center',
    color: '#1A1A1A',
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: MIN_TAP_TARGET,
  },
  presetText: {
    fontSize: 14,
    color: '#333',
    fontWeight: '600',
  },
  presetTextSelected: {
    color: '#FFF',
  },
})
