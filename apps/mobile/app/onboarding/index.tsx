import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  View,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  AccessibilityInfo,
  findNodeHandle,
  Keyboard,
  Platform,
  useWindowDimensions,
} from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { runRestoreFlow } from '../../components/backup/restoreFlow'
import { householdJoin } from '../../components/sync/syncStore'
import { useHouseholdSyncFlags } from '../../hooks/useHouseholdSyncFlags'
import { homePath } from '../../lib/shell/route'
import { readStartsOnToday, skipTodayNotice } from '../../lib/today/store'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { getDb, getRepos } from '../../lib/db/client'
import { logError } from '../../lib/logger'
import { hasPin, isValidPin, PinAlreadySetError, SecureStoreNotReadyError, setPin } from '../../lib/pin'
import { MEMBER_COLORS, nextMemberColor } from '../../lib/member-colors'
import { ROLE_LABELS } from '../../lib/household/member-picker'
import { notificationScheduler, type PermissionState } from '../../lib/notifications/scheduler'
import {
  finishOnboarding,
  onboardingResumeStep,
  OnboardingValidationError,
  saveOnboarding,
  validateHouseholdName,
  validateMembers,
  WIZARD_STEPS,
  type DraftMember,
  type MemberRole,
  type WizardStep,
} from '../../lib/onboarding/setup'
import {
  canonicalTimeZone,
  commonZones,
  pickerMaxHeight,
  SEARCH_RESULT_LIMIT,
  searchZones,
  timeZoneOptions,
  zoneLabel,
} from '../../lib/timezones'
import { deviceTimeZone } from '../../lib/wallclock'
import { DEVICE_MODES, DEVICE_MODE_CHOICES, DEVICE_MODE_QUESTION, defaultDeviceMode, type DeviceMode } from '../../lib/device-mode'
import { isPadDevice } from '../../hooks/useDeviceMode'
import { MemberAvatar } from '../../components/household/MemberAvatar'
import { memberInitial } from '../../lib/member-avatar'
import { useAppTheme, readableOnLoose, MIN_TAP_TARGET, type Palette } from '../../theme'

// Development builds only: Metro leaves the file out of a release (lib/demo/not-in-release.test.ts).
const DemoHouseholdButton =
  typeof __DEV__ !== 'undefined' && __DEV__
    ? (require('../../components/demo/DemoHouseholdButton') as typeof import('../../components/demo/DemoHouseholdButton')).DemoHouseholdButton
    : null

const ROLE_HINTS: Record<MemberRole, string> = {
  admin: 'Manages members, rewards and settings',
  member: 'Can view and edit household content',
  child: 'Earns stars for chores and redeems rewards',
}

const STEP_TITLES: Record<WizardStep, string> = {
  household: 'Set up your household',
  members: 'Who lives here?',
  pin: 'Security PIN (optional)',
  device: DEVICE_MODE_QUESTION,
  notifications: 'Reminders',
}

/** Height of the on-screen keyboard (0 when hidden), so the picker can stay above it. */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const subs = [
      Keyboard.addListener(show, (e) => setHeight(e.endCoordinates?.height ?? 0)),
      Keyboard.addListener(hide, () => setHeight(0)),
    ]
    return () => subs.forEach((sub) => sub.remove())
  }, [])
  return height
}

/**
 * First-run wizard. Nothing is written until Finish: then the household and
 * every member are created in one transaction (lib/onboarding/setup.ts), and
 * only after it commits are kv current_member_id and onboarding_complete set.
 * If the app died between the two, the household already exists and the
 * wizard resumes at the members step.
 */
export default function OnboardingScreen() {
  const { household, members: storedMembers, refresh, currentMember } = useHousehold()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form', 24)

  // Decided once: the gate only routes here after the household loaded.
  const [step, setStep] = useState<WizardStep>(() => onboardingResumeStep(!!household))
  const [householdName, setHouseholdName] = useState(household?.name ?? '')
  const [timezone, setTimezone] = useState(() => household?.timezone ?? deviceTimeZone())
  const [tzQuery, setTzQuery] = useState('')
  const [tzSearching, setTzSearching] = useState(false)
  const keyboardHeight = useKeyboardHeight()
  const { height: windowHeight } = useWindowDimensions()
  const [nameError, setNameError] = useState<string | null>(null)

  const existing = household ? storedMembers : []
  const [drafts, setDrafts] = useState<DraftMember[]>([])
  const [memberName, setMemberName] = useState('')
  const [memberColor, setMemberColor] = useState<string>(() => nextMemberColor(existing.map((m) => m.color)))
  const [memberRole, setMemberRole] = useState<MemberRole>(() =>
    existing.some((m) => m.role === 'admin') ? 'member' : 'admin'
  )
  const [membersError, setMembersError] = useState<string | null>(null)

  // Shared family display or personal (issue #366): preselected by the kind of device, saved at Finish.
  const [deviceMode, setDeviceMode] = useState<DeviceMode>(() => defaultDeviceMode(isPadDevice()))
  const [permission, setPermission] = useState<PermissionState | null>(null)
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [finishError, setFinishError] = useState<string | null>(null)
  const finishing = useRef(false)
  const router = useRouter()
  const [restoring, setRestoring] = useState(false)
  // Household sharing (docs/specs/household-sync.md 7.4): only in a build made with household sync.
  const { available: canJoinHousehold } = useHouseholdSyncFlags()

  // Today is not news to an install that is only being set up, however that ends (the wizard, a restore, a household from iCloud).
  useEffect(() => {
    getDb()
      .then(skipTodayNotice)
      .catch((err) => logError('onboarding', err, { phase: 'today-notice' }))
  }, [])

  // Restore replaces everything (household, members, onboarding_complete) in
  // one transaction, so on success the wizard is simply skipped.
  const restoreFromBackup = async () => {
    if (restoring || saving) return
    setRestoring(true)
    try {
      // Onboarding: no admin requirement (there may be no members yet). A
      // resumed wizard already has a household, and maybe a PIN: ask for it.
      if (await runRestoreFlow(() => currentMember, { requireAdmin: false, pin: !!household })) {
        await refresh()
        router.replace(homePath(await readStartsOnToday(await getDb(), { isPad: isPadDevice(), os: Platform.OS })) as never)
      }
    } finally {
      setRestoring(false)
    }
  }

  // Optional parental PIN (step 3). Saved to the Keychain right away; it does
  // not depend on the household rows written at Finish.
  const [pinFirst, setPinFirst] = useState('')
  const [pinConfirm, setPinConfirm] = useState('')
  const [pinError, setPinError] = useState<string | null>(null)
  const [pinSaving, setPinSaving] = useState(false)
  const [pinAlreadySet, setPinAlreadySet] = useState(false)

  // Short fixed list (device zone first); the full Intl list is only searched.
  const allZones = useMemo(() => timeZoneOptions(deviceTimeZone()), [])
  const commonList = useMemo(() => {
    const list = commonZones(deviceTimeZone())
    // A zone chosen through search (or saved earlier) stays visible, selected.
    return timezone && !list.includes(timezone) && canonicalTimeZone(timezone) ? [timezone, ...list] : list
  }, [timezone])
  const tzMatches = useMemo(() => searchZones(tzQuery, SEARCH_RESULT_LIMIT, allZones), [allZones, tzQuery])
  // The list shares the screen with the label, the chosen-zone box and the
  // search row (or field), so those are reserved before the keyboard cap.
  const tzMaxHeight = pickerMaxHeight(windowHeight, keyboardHeight, MIN_TAP_TARGET, 3 * MIN_TAP_TARGET)
  const pageRef = useRef<ScrollView>(null)
  const nameRef = useRef<TextInput>(null)
  const selectedTzRef = useRef<View>(null)
  const tzSearchRef = useRef<TextInput>(null)
  const tzSectionY = useRef(0)
  const focusTimers = useRef(new Set<ReturnType<typeof setTimeout>>())
  // A pending announcement must not fire after the screen is gone (or in the test that mounted it, after it ended).
  useEffect(() => {
    const timers = focusTimers.current
    return () => {
      for (const t of timers) clearTimeout(t)
      timers.clear()
    }
  }, [])
  /** Moves VoiceOver to `ref` once the screen has settled after a change. */
  const announceFocus = (ref: React.RefObject<View | TextInput | null>) => {
    const t = setTimeout(() => {
      focusTimers.current.delete(t)
      const node = ref.current ? findNodeHandle(ref.current) : null
      if (node) AccessibilityInfo.setAccessibilityFocus(node)
    }, 150)
    focusTimers.current.add(t)
  }
  const chooseTimezone = (z: string) => {
    setTimezone(z)
    setTzSearching(false)
    setTzQuery('')
    if (nameError) setNameError(null)
    announceFocus(selectedTzRef)
  }
  const openTzSearch = () => {
    // The name field may hold the keyboard: drop it so the search field's own
    // keyboard opens and the picker is scrolled above it (effect below).
    if (nameRef.current?.isFocused()) Keyboard.dismiss()
    setTzSearching(true)
  }
  // Searching: bring the picker above the keyboard (RN only scrolls the
  // focused field to the keyboard edge, which would leave the results under it)
  // and let VoiceOver follow to the search field.
  useEffect(() => {
    if (!tzSearching) return
    announceFocus(tzSearchRef)
  }, [tzSearching])
  useEffect(() => {
    if (!tzSearching || keyboardHeight === 0) return
    pageRef.current?.scrollTo({ y: Math.max(0, tzSectionY.current - 8), animated: true })
  }, [tzSearching, keyboardHeight])
  const tzValid = canonicalTimeZone(timezone) !== null

  useEffect(() => {
    if (step !== 'notifications' || permission !== null) return
    let active = true
    notificationScheduler
      .getPermission()
      .then((p) => active && setPermission(p))
      .catch(() => active && setPermission('unavailable'))
    return () => {
      active = false
    }
  }, [step, permission])

  useEffect(() => {
    if (step !== 'pin') return
    let active = true
    hasPin()
      .then((set) => active && setPinAlreadySet(set))
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [step])

  const savePin = async () => {
    if (!isValidPin(pinFirst)) {
      setPinError('The PIN must be 4 to 6 digits.')
      return
    }
    if (pinFirst !== pinConfirm) {
      setPinError('The two PINs do not match.')
      setPinConfirm('')
      return
    }
    setPinSaving(true)
    setPinError(null)
    try {
      await setPin(pinFirst)
      setPinFirst('')
      setPinConfirm('')
      setPinAlreadySet(true)
      setStep('device')
    } catch (err) {
      if (err instanceof PinAlreadySetError) {
        setPinAlreadySet(true)
        setPinFirst('')
        setPinConfirm('')
        return
      }
      if (!(err instanceof SecureStoreNotReadyError)) logError('onboarding', err, { step: 'pin' })
      setPinError(
        err instanceof SecureStoreNotReadyError
          ? 'Secure storage is not ready. Unlock this device and try again, or skip for now.'
          : 'Could not save the PIN. Try again, or skip.'
      )
    } finally {
      setPinSaving(false)
    }
  }

  const stepIndex = WIZARD_STEPS.indexOf(step)
  const goBack = () => {
    if (stepIndex > 0 && !saving) setStep(WIZARD_STEPS[stepIndex - 1])
  }

  const nextFromHousehold = () => {
    const name = validateHouseholdName(householdName)
    if (!name.ok) {
      setNameError(name.error)
      return
    }
    if (!tzValid) {
      setNameError('Pick a timezone from the list.')
      return
    }
    setNameError(null)
    setHouseholdName(name.value)
    setStep('members')
  }

  const addDraft = () => {
    const name = memberName.trim()
    if (!name) {
      setMembersError('Enter a name for this member.')
      return
    }
    const next = [...drafts, { name, color: memberColor, role: memberRole }]
    setDrafts(next)
    setMembersError(null)
    setMemberName('')
    setMemberRole('child')
    setMemberColor(nextMemberColor([...existing.map((m) => m.color), ...next.map((m) => m.color)]))
  }

  const removeDraft = (index: number) => setDrafts((prev) => prev.filter((_, i) => i !== index))

  const nextFromMembers = () => {
    // A name typed but not added yet counts: people expect Next to keep it.
    const pending = memberName.trim() ? [{ name: memberName.trim(), color: memberColor, role: memberRole }] : []
    try {
      const all = validateMembers(existing, [...drafts, ...pending])
      if (pending.length > 0) {
        setDrafts(all)
        setMemberName('')
      }
      setMembersError(null)
      setStep('pin')
    } catch (err) {
      setMembersError(err instanceof Error ? err.message : String(err))
    }
  }

  const askPermission = async () => {
    if (asking) return
    setAsking(true)
    try {
      setPermission(await notificationScheduler.requestPermission())
    } catch (err) {
      logError('onboarding', err, { phase: 'notification-permission' })
      setPermission('unavailable')
    } finally {
      setAsking(false)
    }
  }

  const finish = async () => {
    if (finishing.current) return
    finishing.current = true
    setSaving(true)
    setFinishError(null)
    try {
      const repos = await getRepos()
      const saved = await saveOnboarding(repos, { householdName, timezone, members: drafts })
      // Committed: the drafts are stored members now. A retry after a failure
      // below must not create them a second time.
      setDrafts([])
      await finishOnboarding(await getDb(), saved.currentMemberId, deviceMode)
      // The kv write emits on the bus too; refresh so the gate sees
      // onboardingComplete right away and moves to the tab shell.
      await refresh()
    } catch (err) {
      logError('onboarding', err, { phase: 'finish' })
      setFinishError(
        err instanceof OnboardingValidationError
          ? err.message
          : 'Setup could not be saved. Please try again.'
      )
      setSaving(false)
    } finally {
      finishing.current = false
    }
  }

  const primary = (label: string, onPress: () => void, opts: { disabled?: boolean; busy?: boolean } = {}) => (
    <TouchableOpacity
      style={[styles.primaryButton, { backgroundColor: accent }, opts.disabled && styles.disabled]}
      onPress={onPress}
      disabled={opts.disabled || opts.busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!opts.disabled, busy: !!opts.busy }}
    >
      {opts.busy ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={styles.primaryButtonText}>{label}</Text>}
    </TouchableOpacity>
  )

  const tzRow = (z: string, selected: boolean) => (
    <TouchableOpacity
      key={z}
      style={[styles.tzRow, selected && { backgroundColor: colors.primaryLight }]}
      onPress={() => chooseTimezone(z)}
      accessibilityRole="radio"
      accessibilityLabel={zoneLabel(z)}
      accessibilityState={{ selected, checked: selected }}
    >
      <Text style={styles.tzRowText}>{zoneLabel(z)}</Text>
      {selected ? <Ionicons name="checkmark" size={18} color={accent} /> : null}
    </TouchableOpacity>
  )

  const renderHousehold = () => (
    <>
      <TouchableOpacity
        style={styles.restoreLink}
        onPress={restoreFromBackup}
        disabled={restoring || saving}
        accessibilityRole="button"
        accessibilityLabel="Restore from a backup"
        accessibilityHint="Replaces setup with a backup file"
        accessibilityState={{ disabled: restoring || saving, busy: restoring }}
      >
        {restoring ? (
          <ActivityIndicator color={accent} />
        ) : (
          <Text style={styles.restorePrompt}>
            Have a backup? <Text style={[styles.restoreNote, { color: accent }]}>Restore from a backup</Text>
          </Text>
        )}
      </TouchableOpacity>

      {canJoinHousehold ? (
        <>
          <TouchableOpacity
            style={styles.restoreLink}
            onPress={() => householdJoin.openPaste()}
            disabled={restoring || saving}
            accessibilityRole="button"
            accessibilityLabel="Join a household"
            accessibilityHint="Uses a household another parent shares with you instead of setting one up"
            accessibilityState={{ disabled: restoring || saving }}
          >
            <Text style={styles.restorePrompt}>
              Invited to a household? <Text style={[styles.restoreNote, { color: accent }]}>Join a household</Text>
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.restoreLink}
            onPress={() => householdJoin.openICloud()}
            disabled={restoring || saving}
            accessibilityRole="button"
            accessibilityLabel="Use the household in my iCloud"
            accessibilityHint="Looks for a household in the iCloud of this device's Apple Account, and asks before it uses it"
            accessibilityState={{ disabled: restoring || saving }}
          >
            <Text style={styles.restorePrompt}>
              Already have a household? <Text style={[styles.restoreNote, { color: accent }]}>Use the household in my iCloud</Text>
            </Text>
          </TouchableOpacity>
        </>
      ) : null}

      {DemoHouseholdButton ? <DemoHouseholdButton disabled={restoring || saving} /> : null}

      <Text style={styles.label}>Household name</Text>
      <TextInput
        ref={nameRef}
        style={styles.input}
        value={householdName}
        onChangeText={(t) => {
          setHouseholdName(t)
          if (nameError) setNameError(null)
        }}
        placeholder="e.g. The Smith Family"
        placeholderTextColor={colors.placeholder}
        accessibilityLabel="Household name"
        autoCapitalize="words"
        returnKeyType="next"
        maxLength={120}
        autoFocus={!household}
      />

      <View onLayout={(e) => (tzSectionY.current = e.nativeEvent.layout.y)}>
        <Text style={styles.label}>Timezone</Text>
        <View
          ref={selectedTzRef}
          style={[styles.selectedTz, !tzValid && styles.invalidBorder]}
          accessible
          accessibilityLabel={`Selected timezone ${zoneLabel(timezone)}`}
        >
          <Ionicons name="globe-outline" size={18} color={colors.textTertiary} />
          <Text style={styles.selectedTzText}>{zoneLabel(timezone)}</Text>
        </View>
        {tzSearching ? (
          <>
            <TextInput
              ref={tzSearchRef}
              style={[styles.input, styles.tzSearchInput]}
              value={tzQuery}
              onChangeText={setTzQuery}
              placeholder="Type a city or region"
              placeholderTextColor={colors.placeholder}
              accessibilityLabel="Search timezones by city or region"
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
            <ScrollView
              style={[styles.tzList, { maxHeight: tzMaxHeight }]}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              accessibilityRole="radiogroup"
              accessibilityLabel="Timezone search results"
            >
              {tzQuery.trim() === '' ? (
                <Text style={styles.tzEmpty}>Type a city or region, like Denver or Europe.</Text>
              ) : tzMatches.length === 0 ? (
                <Text style={styles.tzEmpty}>No timezone matches "{tzQuery.trim()}".</Text>
              ) : null}
              {tzMatches.map((z) => tzRow(z, z === timezone))}
            </ScrollView>
            <TouchableOpacity
              style={styles.tzBack}
              onPress={() => {
                setTzSearching(false)
                setTzQuery('')
              }}
              accessibilityRole="button"
              accessibilityLabel="Back to common timezones"
            >
              <Text style={[styles.tzBackText, { color: accent }]}>Back to common timezones</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <ScrollView
              style={[styles.tzList, { maxHeight: tzMaxHeight }]}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              accessibilityRole="radiogroup"
              accessibilityLabel="Timezone"
            >
              {commonList.map((z) => tzRow(z, z === timezone))}
            </ScrollView>
            <TouchableOpacity
              style={styles.tzSearchRow}
              onPress={openTzSearch}
              accessibilityRole="button"
              accessibilityLabel="Search other timezones"
            >
              <Text style={[styles.tzRowText, { color: accent }]}>Search other timezones...</Text>
              <Ionicons name="search" size={18} color={accent} />
            </TouchableOpacity>
          </>
        )}
      </View>

      {nameError ? <Text style={styles.error}>{nameError}</Text> : null}
      {primary('Next', nextFromHousehold)}
    </>
  )

  const memberRow = (key: string, m: { name: string; color: string; role: MemberRole; avatar_url?: string | null }, onRemove?: () => void) => (
    <View key={key} style={styles.memberRow}>
      <MemberAvatar
        avatar={m.avatar_url}
        initial={memberInitial(m.name)}
        size={40}
        fill={m.color}
        textColor={readableOnLoose(m.color)}
        textStyle={styles.avatarText}
      />
      <View style={styles.memberText}>
        <Text style={styles.memberName}>{m.name}</Text>
        <Text style={styles.hint}>{ROLE_LABELS[m.role]}{onRemove ? '' : ' (saved)'}</Text>
      </View>
      {onRemove ? (
        <TouchableOpacity
          onPress={onRemove}
          style={styles.iconButton}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${m.name}`}
        >
          <Ionicons name="close-circle" size={22} color={colors.textTertiary} />
        </TouchableOpacity>
      ) : null}
    </View>
  )

  const renderMembers = () => (
    <>
      <Text style={styles.body}>
        Add everyone who will use OpenSlate. At least one admin is needed. You can add more later in
        Settings.
      </Text>

      {existing.map((m) => memberRow(m.id, m))}
      {drafts.map((m, i) => memberRow(`draft-${i}`, m, () => removeDraft(i)))}

      <View style={styles.card}>
        <Text style={styles.label}>Name</Text>
        <TextInput
          style={styles.input}
          value={memberName}
          onChangeText={(t) => {
            setMemberName(t)
            if (membersError) setMembersError(null)
          }}
          placeholder="Name"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Member name"
          autoCapitalize="words"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={addDraft}
          maxLength={60}
        />

        <Text style={styles.label}>Colour</Text>
        <View style={styles.colorGrid}>
          {MEMBER_COLORS.map((c) => (
            <TouchableOpacity
              key={c}
              style={[styles.colorSwatch, { backgroundColor: c }, memberColor === c && styles.colorSwatchSelected]}
              onPress={() => setMemberColor(c)}
              accessibilityLabel={`Colour ${c}`}
              accessibilityRole="button"
              accessibilityState={{ selected: memberColor === c }}
            />
          ))}
        </View>

        <Text style={styles.label}>Role</Text>
        {(['admin', 'member', 'child'] as const).map((r) => {
          const selected = memberRole === r
          return (
            <TouchableOpacity
              key={r}
              style={[styles.roleRow, selected && { borderColor: accent, backgroundColor: colors.primaryLight }]}
              onPress={() => setMemberRole(r)}
              accessibilityRole="radio"
              accessibilityLabel={`${ROLE_LABELS[r]}. ${ROLE_HINTS[r]}`}
              accessibilityState={{ selected, checked: selected }}
            >
              <Ionicons
                name={selected ? 'radio-button-on' : 'radio-button-off'}
                size={20}
                color={selected ? accent : colors.textTertiary}
              />
              <View style={styles.memberText}>
                <Text style={styles.memberName}>{ROLE_LABELS[r]}</Text>
                <Text style={styles.hint}>{ROLE_HINTS[r]}</Text>
              </View>
            </TouchableOpacity>
          )
        })}

        <TouchableOpacity
          style={[styles.secondaryButton, { borderColor: accent }, !memberName.trim() && styles.disabled]}
          onPress={addDraft}
          disabled={!memberName.trim()}
          accessibilityRole="button"
          accessibilityLabel="Add member"
          accessibilityState={{ disabled: !memberName.trim() }}
        >
          <Text style={[styles.secondaryButtonText, { color: accent }]}>Add member</Text>
        </TouchableOpacity>
      </View>

      {membersError ? <Text style={styles.error}>{membersError}</Text> : null}
      {primary('Next', nextFromMembers)}
    </>
  )

  const pinField = (label: string, value: string, onChange: (v: string) => void) => (
    <>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={(t) => {
          onChange(t.replace(/\D/g, '').slice(0, 6))
          if (pinError) setPinError(null)
        }}
        keyboardType="number-pad"
        secureTextEntry
        maxLength={6}
        autoComplete="off"
        textContentType="oneTimeCode"
        editable={!pinSaving}
        accessibilityLabel={label}
      />
    </>
  )

  const renderPin = () =>
    pinAlreadySet ? (
      <>
        <Text style={styles.body}>A Security PIN is already set.</Text>
        {primary('Next', () => setStep('device'))}
      </>
    ) : (
      <>
        {pinField('PIN', pinFirst, setPinFirst)}
        {pinField('Enter the PIN again', pinConfirm, setPinConfirm)}
        {pinError ? <Text style={styles.error}>{pinError}</Text> : null}
        {primary('Set PIN', savePin, { busy: pinSaving, disabled: pinFirst.length < 4 || pinConfirm.length < 4 })}
        <TouchableOpacity
          style={[styles.secondaryButton, { borderColor: accent }]}
          onPress={() => {
            setPinFirst('')
            setPinConfirm('')
            setPinError(null)
            setStep('device')
          }}
          disabled={pinSaving}
          accessibilityRole="button"
          accessibilityLabel="Skip"
        >
          <Text style={[styles.secondaryButtonText, { color: accent }]}>Skip</Text>
        </TouchableOpacity>
      </>
    )

  const renderDevice = () => (
    <>
      <Text style={styles.body}>
        This changes who can tick chores and redeem rewards here. You can change it later in Settings, Display.
      </Text>
      <View accessibilityRole="radiogroup">
        {DEVICE_MODES.map((m) => {
          const selected = deviceMode === m
          return (
            <TouchableOpacity
              key={m}
              style={[styles.roleRow, selected && { borderColor: accent, backgroundColor: colors.primaryLight }]}
              onPress={() => setDeviceMode(m)}
              accessibilityRole="radio"
              accessibilityLabel={`${DEVICE_MODE_CHOICES[m].label}. ${DEVICE_MODE_CHOICES[m].hint}`}
              accessibilityState={{ selected, checked: selected }}
            >
              <Ionicons
                name={selected ? 'radio-button-on' : 'radio-button-off'}
                size={20}
                color={selected ? accent : colors.textTertiary}
              />
              <View style={styles.memberText}>
                <Text style={styles.memberName}>{DEVICE_MODE_CHOICES[m].label}</Text>
                <Text style={styles.hint}>{DEVICE_MODE_CHOICES[m].hint}</Text>
              </View>
            </TouchableOpacity>
          )
        })}
      </View>
      {primary('Next', () => setStep('notifications'))}
    </>
  )

  const permissionText: Record<PermissionState, string> = {
    granted: 'Notifications are on.',
    denied: 'Notifications are off. You can turn them on in the Settings app.',
    undetermined: '',
    unavailable: 'Notifications are not available on this device.',
  }

  const renderNotifications = () => (
    <>
      <Text style={styles.body}>
        OpenSlate can remind you about events and send a daily task digest. This step is optional.
      </Text>
      {permission && permissionText[permission] ? <Text style={styles.hint}>{permissionText[permission]}</Text> : null}
      {permission === 'undetermined' ? (
        <TouchableOpacity
          style={[styles.secondaryButton, { borderColor: accent }]}
          onPress={askPermission}
          disabled={asking || saving}
          accessibilityRole="button"
          accessibilityLabel="Turn on notifications"
          accessibilityState={{ busy: asking }}
        >
          {asking ? (
            <ActivityIndicator color={accent} />
          ) : (
            <Text style={[styles.secondaryButtonText, { color: accent }]}>Turn on notifications</Text>
          )}
        </TouchableOpacity>
      ) : null}

      {finishError ? <Text style={styles.error}>{finishError}</Text> : null}
      {primary(permission === 'undetermined' ? 'Skip and finish' : 'Finish setup', finish, { busy: saving })}
    </>
  )

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'bottom']}>
      <ScrollView
        ref={pageRef}
        contentContainerStyle={[styles.content, contentStyle]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.topBar}>
          {stepIndex > 0 ? (
            <TouchableOpacity
              onPress={goBack}
              style={styles.iconButton}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Ionicons name="chevron-back" size={24} color={accent} />
            </TouchableOpacity>
          ) : (
            <View style={styles.iconButton} />
          )}
          <Text style={styles.stepCount} accessibilityLabel={`Step ${stepIndex + 1} of ${WIZARD_STEPS.length}`}>
            Step {stepIndex + 1} of {WIZARD_STEPS.length}
          </Text>
          <View style={styles.iconButton} />
        </View>

        <Text style={styles.title} accessibilityRole="header">
          {stepIndex === 0 ? 'Welcome to OpenSlate' : STEP_TITLES[step]}
        </Text>
        {stepIndex === 0 ? <Text style={styles.subtitle}>{STEP_TITLES.household}</Text> : null}

        {step === 'household' && renderHousehold()}
        {step === 'members' && renderMembers()}
        {step === 'pin' && renderPin()}
        {step === 'device' && renderDevice()}
        {step === 'notifications' && renderNotifications()}
      </ScrollView>
    </SafeAreaView>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  safe: { flex: 1 },
  content: { paddingVertical: 24, paddingBottom: 48 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  iconButton: { minWidth: MIN_TAP_TARGET, minHeight: MIN_TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  stepCount: { fontSize: 13, color: colors.textSecondary },
  title: { fontSize: 28, fontWeight: '700', color: colors.textPrimary, marginBottom: 4 },
  subtitle: { fontSize: 17, color: colors.textSecondary, marginBottom: 8 },
  body: { fontSize: 16, color: colors.textSecondary, lineHeight: 22, marginVertical: 12 },
  label: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: MIN_TAP_TARGET,
  },
  selectedTz: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
    paddingHorizontal: 14,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSecondary,
  },
  selectedTzText: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: colors.textPrimary },
  invalidBorder: { borderColor: colors.danger },
  tzList: {
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  tzRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    minHeight: MIN_TAP_TARGET,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderLight,
  },
  tzRowText: { flexShrink: 1, fontSize: 15, color: colors.textPrimary },
  hint: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
  restoreLink: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignSelf: 'flex-start', maxWidth: '100%' },
  restorePrompt: { fontSize: 15, color: colors.textSecondary },
  restoreNote: { fontSize: 15, fontWeight: '600', textDecorationLine: 'underline' },
  tzSearchInput: { marginTop: 0 },
  tzSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 8,
    paddingHorizontal: 14,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  tzEmpty: { fontSize: 14, color: colors.textSecondary, padding: 14 },
  tzBack: { minHeight: MIN_TAP_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
  tzBackText: { fontSize: 15, fontWeight: '600' },
  error: { fontSize: 14, color: colors.dangerText, marginTop: 12 },
  primaryButton: {
    marginTop: 24,
    minHeight: 48,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: { color: colors.textOnAccent, fontSize: 17, fontWeight: '600' },
  secondaryButton: {
    marginTop: 16,
    minHeight: MIN_TAP_TARGET,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: { fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.4 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginTop: 12,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginTop: 8,
  },
  avatarText: { fontSize: 18, fontWeight: '700' },
  memberText: { flex: 1 },
  memberName: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
  colorGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  colorSwatch: { width: MIN_TAP_TARGET, height: MIN_TAP_TARGET, borderRadius: MIN_TAP_TARGET / 2 },
  colorSwatchSelected: { borderWidth: 3, borderColor: colors.textPrimary },
  roleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginBottom: 8,
    minHeight: MIN_TAP_TARGET,
  },
})
