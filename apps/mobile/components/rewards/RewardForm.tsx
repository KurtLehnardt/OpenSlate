import { usePresented } from '../../hooks/usePresented'
import React, { useEffect, useMemo, useRef, useState } from 'react'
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
  Image,
} from 'react-native'
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons'
import * as DocumentPicker from 'expo-document-picker'
import { getRepos } from '../../lib/db/client'
import { useHousehold } from '../../contexts/HouseholdContext'
import { ADMIN_ACCESS_EXPIRED_MESSAGE, ADMIN_ACCESS_EXPIRED_TITLE, hasAdminAccessNow } from '../../lib/pin-guard'
import { createSubmitGuard } from '../../lib/submit-guard'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'
import { useContentStyle } from '../layout/ScreenContainer'
import { generateId } from '../../lib/utils'
import {
  REWARD_ICONS,
  buildFileValue,
  buildIconValue,
  DEFAULT_REWARD_ICON,
  IMAGE_UNREADABLE_MESSAGE,
  checkPickedImage,
  imageSizeError,
  rewardImageFileName,
  type ImageExtension,
} from '../../lib/reward-image'
import { deleteRewardImageFile, storeRewardImage } from '../../lib/reward-image-files'
import { deleteFileQuietly } from '../../lib/backup/cache-files'
import { MAX_IMAGE_LONG_EDGE, fitLongEdge } from '../../lib/media-limits'
import { downscalePhoto } from '../../lib/photo-downscale'
import { RewardIconBadge } from './RewardImage'

const MIN_STAR_COST = 1
const MAX_STAR_COST = 100
const STAR_COST_PRESETS = [5, 10, 20, 50]

interface RewardFormProps {
  visible: boolean
  onClose: () => void
  /** Called after a successful write so the caller can refetch. */
  onSaved: () => void
}

/** Pixel size of a local picture; rejects with a short message when it cannot be read. */
const imageSize = (uri: string) =>
  new Promise<{ width: number; height: number }>((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      () => reject(new Error(IMAGE_UNREADABLE_MESSAGE))
    )
  })

/** What the user picked for the reward's picture; nothing is copied until Save. */
type Choice =
  | { kind: 'none' }
  | { kind: 'icon'; key: string }
  | { kind: 'picture'; uri: string; ext: ImageExtension }

/**
 * Create a reward: title, description, star cost and a picture. The picture is
 * a default icon ('icon:<key>') or an image picked from the device, copied to
 * the documents folder on Save ('file:<name>'); the form never writes a web
 * address. `is_active` is left to the column default.
 *
 * Saves to the local database through `repos.rewards`. The caller gates the
 * form behind the parental lock; there is no server-side admin check locally.
 */
export function RewardForm({ visible, onClose, onSaved }: RewardFormProps) {
  const modalVisible = usePresented(visible)
  const { household } = useHousehold()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [starCost, setStarCost] = useState(5)
  const [choice, setChoice] = useState<Choice>({ kind: 'none' })
  const [picking, setPicking] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  // The picker's temporary copy (Caches), deleted once replaced, saved or dismissed.
  const tempUri = useRef<string | null>(null)
  const [saving, setSaving] = useState(false)
  // One save at a time, taken before the first await (lib/submit-guard.ts).
  const [submit] = useState(createSubmitGuard)

  const dropTemp = () => {
    if (tempUri.current) deleteFileQuietly(tempUri.current)
    tempUri.current = null
  }

  useEffect(() => {
    if (visible) {
      setTitle('')
      setDescription('')
      setStarCost(5)
      setChoice({ kind: 'none' })
    } else {
      dropTemp()
    }
    return dropTemp
  }, [visible])

  const chooseIcon = (key: string) => {
    dropTemp()
    // Tapping the chosen icon again clears it.
    setChoice((c) => (c.kind === 'icon' && c.key === key ? { kind: 'none' } : { kind: 'icon', key }))
  }

  const choosePicture = async () => {
    if (picking || saving) return
    setPicking(true)
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: 'image/*', copyToCacheDirectory: true, multiple: false })
      const asset = picked.canceled ? null : picked.assets?.[0]
      if (!asset) return
      const check = checkPickedImage({ name: asset.name, size: asset.size, mimeType: asset.mimeType })
      if (!check.ok) {
        deleteFileQuietly(asset.uri)
        Alert.alert('Picture not used', check.error)
        return
      }
      const { width, height } = await imageSize(asset.uri).catch(() => ({ width: 0, height: 0 }))
      const sizeError = imageSizeError(width, height)
      if (sizeError) {
        deleteFileQuietly(asset.uri)
        Alert.alert('Picture not used', sizeError)
        return
      }
      // Always re-encode: the stored picture is a JPEG of at most MAX_IMAGE_LONG_EDGE pixels.
      let shrunk: { uri: string }
      try {
        shrunk = await downscalePhoto(asset.uri, fitLongEdge(width, height, MAX_IMAGE_LONG_EDGE) ?? { width, height })
      } catch {
        Alert.alert('Picture not used', IMAGE_UNREADABLE_MESSAGE)
        return
      } finally {
        deleteFileQuietly(asset.uri)
      }
      dropTemp()
      tempUri.current = shrunk.uri
      setPreviewFailed(false)
      setChoice({ kind: 'picture', uri: shrunk.uri, ext: 'jpg' })
    } catch (err) {
      Alert.alert('Could not choose a picture', err instanceof Error ? err.message : 'Please try again.')
    } finally {
      setPicking(false)
    }
  }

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

    setSaving(true)
    let storedName: string | null = null
    try {
      let image_url: string | null = null
      if (choice.kind === 'icon') {
        image_url = buildIconValue(choice.key)
      } else if (choice.kind === 'picture') {
        storedName = storeRewardImage(choice.uri, rewardImageFileName(generateId(), choice.ext))
        image_url = buildFileValue(storedName)
      }
      const repos = await getRepos()
      await repos.rewards.create({
        household_id: household.id,
        title: title.trim(),
        description: description.trim() || null,
        star_cost: clampCost(starCost),
        image_url,
      })

      dropTemp()
      onSaved()
      onClose()
    } catch (err) {
      Alert.alert(
        'Could not create reward',
        err instanceof Error ? err.message : 'Please try again.'
      )
      // The reward was not saved, so its copied picture would be orphaned.
      if (storedName) deleteRewardImageFile(storedName)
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
      visible={modalVisible}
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
            placeholderTextColor={colors.placeholder}
            accessibilityLabel="Reward title"
            autoFocus
          />

          <Text style={styles.label}>Description</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            value={description}
            onChangeText={setDescription}
            placeholder="Optional description"
            placeholderTextColor={colors.placeholder}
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
                    color={selected ? colors.textOnAccent : colors.warning}
                  />
                  <Text style={[styles.presetText, selected && styles.presetTextSelected]}>
                    {preset}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>

          <Text style={styles.label}>Picture</Text>
          <View style={styles.iconGrid}>
            {REWARD_ICONS.map((i) => {
              const selected = choice.kind === 'icon' && choice.key === i.key
              return (
                <TouchableOpacity
                  key={i.key}
                  style={[styles.iconCell, selected && { borderColor: accent, backgroundColor: `${accent}14` }]}
                  onPress={() => chooseIcon(i.key)}
                  accessibilityRole="button"
                  accessibilityLabel={i.label}
                  accessibilityState={{ selected }}
                >
                  <RewardIconBadge icon={i} size={44} />
                  <Text style={styles.iconLabel} numberOfLines={2}>
                    {i.label}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>

          <TouchableOpacity
            style={[styles.pictureButton, { borderColor: accent }]}
            onPress={choosePicture}
            disabled={picking || saving}
            accessibilityRole="button"
            accessibilityLabel="Choose a picture"
            accessibilityState={{ disabled: picking || saving, busy: picking }}
          >
            {picking ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <>
                <MaterialCommunityIcons name="image-outline" size={20} color={accent} />
                <Text style={[styles.pictureButtonText, { color: accent }]}>Choose a picture</Text>
              </>
            )}
          </TouchableOpacity>

          {choice.kind === 'picture' ? (
            <View style={styles.preview}>
              {previewFailed ? (
                <RewardIconBadge icon={DEFAULT_REWARD_ICON} size={80} />
              ) : (
                <Image
                  source={{ uri: choice.uri }}
                  style={styles.previewImage}
                  accessibilityLabel="Chosen picture"
                  onError={() => setPreviewFailed(true)}
                />
              )}
              <TouchableOpacity
                style={styles.removeButton}
                onPress={() => {
                  dropTemp()
                  setChoice({ kind: 'none' })
                }}
                accessibilityRole="button"
                accessibilityLabel="Remove picture"
              >
                <Text style={styles.removeText}>Remove</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  )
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
    minWidth: MIN_TAP_TARGET,
    minHeight: MIN_TAP_TARGET,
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
    color: colors.textPrimary,
    minHeight: MIN_TAP_TARGET,
  },
  textArea: {
    height: 80,
    textAlignVertical: 'top',
  },
  iconGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  iconCell: {
    width: 92,
    minHeight: 92,
    paddingVertical: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 4,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.surface,
  },
  iconLabel: {
    fontSize: 12,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  pictureButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: colors.surface,
  },
  pictureButtonText: {
    fontSize: 16,
    fontWeight: '600',
  },
  preview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 12,
  },
  previewImage: {
    width: 80,
    height: 80,
    borderRadius: 8,
  },
  removeButton: {
    minHeight: MIN_TAP_TARGET,
    minWidth: MIN_TAP_TARGET,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  removeText: {
    fontSize: 16,
    color: colors.dangerText,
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
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  costInput: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    minHeight: MIN_TAP_TARGET,
    minWidth: 80,
    fontSize: 16,
    textAlign: 'center',
    color: colors.textPrimary,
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
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: MIN_TAP_TARGET,
  },
  presetText: {
    fontSize: 14,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  presetTextSelected: {
    color: colors.textOnAccent,
  },
})
