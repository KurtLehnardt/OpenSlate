import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Image, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native'
import { Text } from '../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useAppTheme } from '../../theme'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useHouseholdSyncView } from '../../hooks/useHouseholdSync'
import { useHouseholdJoinPrompt } from '../../hooks/useHouseholdSyncFlags'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { useHousehold } from '../../contexts/HouseholdContext'
import { appEraseDeps } from '../../components/backup/restoreFlow'
import { resetKrogerClient, sendGuard } from '../../components/grocery/krogerRuntime'
import { householdJoin } from '../../components/sync/syncStore'
import {
  getIncludePhotosAndVideos,
  photosAndVideosBytes,
  setIncludePhotosAndVideos,
  sharedFileCounts,
  sharingCopy,
  SharingError,
  type CloudKitCheckReport,
  type HeldBackItem,
  type Participant,
  type ShareAnchor,
  type ZoneRef,
} from '../../components/sync/syncRuntime'
import { deleteInviteQrCodes } from '../../lib/backup/cache-files'
import { dayKeyLabel } from '../../lib/dates'
import { formatBytes } from '../../lib/backup/archive'
import { eraseFlow } from '../../lib/backup/flows'
import { requireAdminAccess } from '../../lib/pin-guard'
import { logError } from '../../lib/logger'
import { ONBOARDING_PATH } from '../../lib/shell/route'

const {
  CHOOSE_TEXT,
  DELETE_QUESTION,
  INCLUDE_FILES_LABEL,
  INCLUDE_FILES_NOTE,
  LEAVE_QUESTION,
  MERGE_QUESTION,
  OWN_DEVICES_HINT,
  PEOPLE_EXPLANATION,
  PUBLIC_RESET_WARNING,
  QR_CODE_HINT,
  REPLACE_QUESTION,
  SHARING_EXPLANATION,
  STALLED_CHANGED,
  STALLED_GONE,
  STOP_SHARING_QUESTION,
  backUpRoute,
  countLines,
  errorText,
  failureCode,
  fileCountLines,
  heldBackLabel,
  joinMessage,
  joinQuestion,
  moreHeldBack,
  noticeText,
  ownerMessage,
  participantLine,
  removeQuestion,
  saysStorageFull,
  sharingErrorText,
  stalledText,
  statusText,
  turnOffQuestion,
  turnOnMessage,
  uploadKind,
} = sharingCopy

type Busy = null | 'on' | 'join' | 'replace' | 'merge' | 'delete' | 'off' | 'sync' | 'check' | 'invite' | 'qr' | 'remove' | 'stop' | 'leave'

/** How many held-back changes the status names one by one (#342); the rest are counted. */
const HELD_BACK_SHOWN = 3

/** Where a held-back change opens, by table: the screens that show one row by its id. */
const HELD_BACK_ROUTES: Readonly<Record<string, string>> = {
  events: '/event/',
  lists: '/list/',
  recipes: '/recipe/',
  tasks: '/task/',
  pantry_items: '/pantry/',
}

const heldBackRoute = (item: HeldBackItem): string | null =>
  item.exists && HELD_BACK_ROUTES[item.table] ? `${HELD_BACK_ROUTES[item.table]}${encodeURIComponent(item.id)}` : null

/** The QR code's side in pixels (drawn on the device, shown at half that in points). */
const QR_SIZE = 600
type Choice = { kind: 'choose'; zone: ZoneRef; householdId: string } | { kind: 'stalled'; zone: ZoneRef; householdId: string; mine: boolean } | null

const isDevBuild = typeof __DEV__ !== 'undefined' && __DEV__ === true

function alert(m: { title: string; message: string }): Promise<void> {
  return new Promise((resolve) => {
    Alert.alert(m.title, m.message, [{ text: 'OK', onPress: () => resolve() }], { cancelable: true, onDismiss: () => resolve() })
  })
}

/** Ask with the given choices; resolves the chosen value, or null on Cancel. */
function ask<T extends string>(title: string, message: string, choices: { text: string; value: T; destructive?: boolean }[]): Promise<T | null> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
        ...choices.map((c) => ({ text: c.text, style: c.destructive ? ('destructive' as const) : ('default' as const), onPress: () => resolve(c.value) })),
      ],
      { cancelable: true, onDismiss: () => resolve(null) }
    )
  })
}

const FAILED = { title: 'Something went wrong', message: 'Household sharing could not finish. Nothing on this device was lost. Try again.' }

/** Delete the invitation QR code picture (PRIVACY.md item 9): its link is no use after these actions. */
function dropQrCodes(): void {
  try {
    deleteInviteQrCodes()
  } catch (err) {
    logError('sync', err, { op: 'deleteInviteQrCodes' })
  }
}

/** Where a view is on screen (window coordinates), for the sharing sheet's popover on iPad; null when it cannot be measured. */
function measureAnchor(view: View | null): Promise<ShareAnchor | null> {
  return new Promise((resolve) => {
    if (!view || typeof view.measureInWindow !== 'function') {
      resolve(null)
      return
    }
    try {
      view.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }))
    } catch {
      resolve(null)
    }
  })
}

/**
 * Settings, Household sharing (docs/specs/household-sync.md 7.2, 7.5, 11; issue
 * #279): turn on (the first upload), the choices when iCloud already has a
 * household or another device's upload stopped, the status with what waits, Sync
 * now and Turn off. An admin area behind the PIN, like Backup & Restore; every
 * action that changes something checks admin access again (the PIN unless its
 * unlock window is open, or an admin profile when no PIN is set).
 *
 * Phase 4 (#280; 7.3, 7.4, 7.6, 11.1): on the owner's device, the people in the
 * household, Invite a parent (Apple's sharing sheet), Show QR code, Remove and Stop
 * sharing with everyone; on an invited device, Leave the household; while off, Join a
 * household (paste the invitation link) and the invitation waiting for an answer.
 *
 * Listed in Settings only in a build made with OPENSLATE_ICLOUD_SYNC=1; anywhere
 * else this screen only says that the build has no household sync.
 */
export default function HouseholdSharingScreen() {
  const { accent, colors } = useAppTheme()
  const { formatDateTime } = useTimeFormat()
  const contentStyle = useContentStyle('form')
  const router = useRouter()
  const { allowed } = useAdminGate('Household sharing')
  const { currentMember, household, refresh: refreshHousehold } = useHousehold()
  const memberRef = useRef(currentMember)
  memberRef.current = currentMember
  const { runtime, view, refresh } = useHouseholdSyncView()
  const [busy, setBusy] = useState<Busy>(null)
  const [choice, setChoice] = useState<Choice>(null)
  const [check, setCheck] = useState<CloudKitCheckReport | null>(null)
  const joinPrompt = useHouseholdJoinPrompt()
  const [people, setPeople] = useState<Participant[] | null>(null)
  const [peopleError, setPeopleError] = useState<string | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const inviteRef = useRef<View>(null)
  const [includeFiles, setIncludeFiles] = useState<boolean | null>(null)
  const [files, setFiles] = useState<{ uploading: number; downloading: number; tooLarge: number } | null>(null)

  const enabledNow = view?.enabled === true

  // Include photos and videos and the file counts (section 9), read again with every new view (after each run).
  useEffect(() => {
    if (!enabledNow) {
      setIncludeFiles(null)
      setFiles(null)
      return
    }
    let live = true
    void (async () => {
      try {
        const [on, counts] = await Promise.all([getIncludePhotosAndVideos(), sharedFileCounts()])
        if (!live) return
        setIncludeFiles(on)
        setFiles(counts)
      } catch (err) {
        logError('sync', err, { op: 'files' })
      }
    })()
    return () => {
      live = false
    }
  }, [enabledNow, view])

  /**
   * The size of the photos and videos here, read only when the words will name it, and once while they do (#461): the
   * read is synchronous, and a new view comes every second during a run.
   */
  const showSize = view !== null && enabledNow && includeFiles === true && !view.upload && view.pending === 0 && saysStorageFull(view.status)
  const mediaSize = useMemo(() => {
    const bytes = showSize ? photosAndVideosBytes() : null
    return bytes ? formatBytes(bytes) : null
  }, [showSize])

  /** Include photos and videos on or off on this device; the next run follows it. */
  const toggleIncludeFiles = () => {
    if (includeFiles === null) return
    const next = !includeFiles
    setIncludeFiles(next)
    void setIncludePhotosAndVideos(next).catch((err: unknown) => {
      logError('sync', err, { op: 'includeFiles' })
      setIncludeFiles(!next)
    })
  }
  const isOwner = enabledNow && view?.zone?.scope === 'private' && !view.upload
  const isParticipant = enabledNow && view?.zone?.scope === 'shared'

  /** The people in the household (7.6), read from iCloud on the owner's device. */
  const loadPeople = useCallback(async () => {
    if (!runtime) return
    try {
      setPeople(await runtime.people())
      setPeopleError(null)
    } catch (err) {
      setPeopleError(sharingErrorText(failureCode(err) ?? 'internalError'))
      if (!(err instanceof SharingError)) logError('sync', err, { op: 'people' })
    }
  }, [runtime])

  useEffect(() => {
    if (isOwner) void loadPeople()
    else {
      setPeople(null)
      setQr(null)
    }
  }, [isOwner, loadPeople])

  const formatTime = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? 'at an unknown time' : formatDateTime(d)
  }

  /** An event's start (a wall-clock time on this device): the day of an all-day event, else date and time. */
  const formatWhen = (start: string, allDay: boolean) => (allDay ? dayKeyLabel(start.slice(0, 10)) : formatTime(start))

  /** The PIN (or, with no PIN set, an admin profile) right before an action. */
  const mayAct = (reason: string) => requireAdminAccess(reason, { destructive: { member: memberRef.current } })

  const run = async (kind: Exclude<Busy, null>, fn: () => Promise<void>) => {
    if (busy) return
    setBusy(kind)
    try {
      await fn()
    } catch (err) {
      if (!(err instanceof SharingError)) logError('sync', err, { op: kind })
      const code = failureCode(err)
      await alert(code ? { title: 'Household sharing', message: sharingErrorText(code, { invited: view?.zone?.scope === 'shared' }) } : FAILED)
    } finally {
      setBusy(null)
      await refresh()
    }
  }

  if (!allowed) {
    return (
      <View style={[styles.wait, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={accent} />
      </View>
    )
  }

  if (!runtime) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={[contentStyle, styles.content]}>
        <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
          <Text style={[styles.body, { color: colors.textPrimary }]}>
            This build of OpenSlate has no household sharing. It needs the installed app built with household sync turned on.
          </Text>
        </View>
      </ScrollView>
    )
  }

  const turnOn = () =>
    run('on', async () => {
      if (!(await mayAct('Turn on household sharing'))) return
      const r = await runtime.turnOn()
      if (r.kind === 'choose') {
        setChoice({ kind: 'choose', zone: r.zone, householdId: r.householdId })
        return
      }
      if (r.kind === 'stalled') {
        setChoice({ kind: 'stalled', zone: r.zone, householdId: r.householdId, mine: r.mine })
        return
      }
      setChoice(null)
      const m = turnOnMessage(r)
      if (m) await alert(m)
    })

  /** `householdId`: the household in iCloud, when known; null (a household_mismatch pause) means another household. */
  const useHouseholdInICloud = (zone: ZoneRef, householdId: string | null, stopped = false) =>
    run('join', async () => {
      // Read now, not from the last view: the count of changes it loses, and whether it removes this device's photos.
      const impact = await runtime.joinPreview(householdId)
      const q = joinQuestion({ ...impact, stopped })
      const pick = await ask(q.title, q.message, [
        { text: q.backUp, value: 'backup' },
        { text: 'Use the household in iCloud', value: 'join', destructive: true },
      ])
      if (pick === 'backup') {
        // "Back up first, with photos" opens Backup & Restore with Include photos turned on.
        router.push(backUpRoute(q.backUp) as never)
        return
      }
      if (pick !== 'join' || !(await mayAct('Use the household in iCloud'))) return
      // The household the question was about: another one in iCloud by now answers 'changed', and nothing is joined (#331 item 3).
      const r = await runtime.useHouseholdInICloud(zone, householdId, { stopped, waiting: impact.waiting })
      if (r.kind === 'joined') {
        setChoice(null)
        await refreshHousehold()
      }
      // Another device replaced the household meanwhile: back to Turn on, which shows the choices again.
      if (r.kind === 'changed') setChoice(null)
      const m = joinMessage(r)
      if (m) await alert(m)
    })

  const replace = (zone: ZoneRef) =>
    run('replace', async () => {
      if ((await ask(REPLACE_QUESTION.title, REPLACE_QUESTION.message, [{ text: 'Replace', value: 'yes', destructive: true }])) !== 'yes') return
      if (!(await mayAct("Replace iCloud with this device's data"))) return
      const r = await runtime.replace(zone)
      setChoice(null)
      const m = turnOnMessage(r)
      if (m) await alert(m)
    })

  const merge = (zone: ZoneRef) =>
    run('merge', async () => {
      if ((await ask(MERGE_QUESTION.title, MERGE_QUESTION.message, [{ text: 'Merge', value: 'yes' }])) !== 'yes') return
      if (!(await mayAct('Merge with the household in iCloud'))) return
      const r = await runtime.merge(zone)
      // Another household is in iCloud: the other choices stay on the screen.
      if (r.kind !== 'other_household') setChoice(null)
      const m = turnOnMessage(r)
      if (m) await alert(m)
    })

  const deleteFromICloud = (zone: ZoneRef) =>
    run('delete', async () => {
      if ((await ask(DELETE_QUESTION.title, DELETE_QUESTION.message, [{ text: 'Delete from iCloud', value: 'yes', destructive: true }])) !== 'yes') return
      if (!(await mayAct('Delete the household from iCloud'))) return
      const r = await runtime.deleteFromICloud(zone)
      setChoice(null)
      if (r === 'deleted') {
        dropQrCodes()
        setQr(null)
      }
      if (r === 'changed') await alert(STALLED_CHANGED)
      else if (r === 'gone') await alert(STALLED_GONE)
      else if (r === 'app_busy') await alert(turnOnMessage({ kind: 'app_busy' })!)
    })

  const turnOff = () =>
    run('off', async () => {
      const current = await runtime.view()
      const q = turnOffQuestion({ pending: current.pending, uploading: current.upload ? uploadKind(current.upload) : false, status: current.status })
      if ((await ask(q.title, q.message, [{ text: 'Turn off', value: 'yes', destructive: true }])) !== 'yes') return
      if (!(await mayAct('Turn off household sharing'))) return
      await runtime.turnOff()
      setChoice(null)
      dropQrCodes()
      setQr(null)
    })

  const syncNow = () =>
    run('sync', async () => {
      await runtime.syncNow()
    })

  const runCheck = () =>
    run('check', async () => {
      if (!(await mayAct('CloudKit check'))) return
      setCheck(await runtime.cloudKitCheck())
    })

  // --- Sharing across Apple IDs (phase 4) ---------------------------------------------

  const invite = () =>
    run('invite', async () => {
      if (!(await mayAct('Invite a parent'))) return
      const r = await runtime.invite(await measureAnchor(inviteRef.current))
      if (r.kind !== 'done') {
        await alert(ownerMessage(r))
        return
      }
      await loadPeople()
      if (r.publicReset) await alert(PUBLIC_RESET_WARNING)
    })

  const showQrCode = () =>
    run('qr', async () => {
      if (qr) {
        setQr(null)
        return
      }
      if (!(await mayAct('Show the invitation QR code'))) return
      const r = await runtime.inviteCode(QR_SIZE)
      if (r.kind !== 'done') {
        await alert(ownerMessage(r))
        return
      }
      setQr(r.uri)
    })

  const removePerson = (p: Participant) =>
    run('remove', async () => {
      const q = removeQuestion(participantLine(p).name)
      if ((await ask(q.title, q.message, [{ text: 'Remove', value: 'yes', destructive: true }])) !== 'yes') return
      if (!(await mayAct('Remove a person from the household'))) return
      try {
        const r = await runtime.removePerson(p.id)
        if (r.kind !== 'removed') await alert(ownerMessage(r))
      } catch (err) {
        // Nobody matched (a list read before a change): said, and the list is read again; never a silent "removed".
        if (!(err instanceof SharingError)) throw err
        await loadPeople()
        await alert({ title: 'Household sharing', message: sharingErrorText(err.code) })
        return
      }
      await loadPeople()
    })

  const stopSharing = () =>
    run('stop', async () => {
      if ((await ask(STOP_SHARING_QUESTION.title, STOP_SHARING_QUESTION.message, [{ text: 'Stop sharing', value: 'yes', destructive: true }])) !== 'yes') return
      if (!(await mayAct('Stop sharing the household'))) return
      const r = await runtime.stopSharing()
      if (r.kind !== 'stopped') await alert(ownerMessage(r))
      setQr(null)
      await loadPeople()
    })

  const leave = () =>
    run('leave', async () => {
      const pick = await ask(LEAVE_QUESTION.title, LEAVE_QUESTION.message, [
        { text: 'Leave, keep the data', value: 'keep' },
        { text: 'Leave and erase this device', value: 'erase', destructive: true },
      ])
      if (pick === null || !(await mayAct('Leave the household'))) return
      const r = await runtime.leave()
      if (r === 'app_busy') {
        await alert(turnOnMessage({ kind: 'app_busy' })!)
        return
      }
      if (r !== 'left') return
      if (pick !== 'erase') return
      // Erase all data, with its own questions and PIN (lib/backup/flows.ts), as Backup & Restore does.
      if (await eraseFlow(appEraseDeps(() => memberRef.current), { stale: false })) {
        resetKrogerClient()
        sendGuard.acknowledge()
        await refreshHousehold()
        router.replace(ONBOARDING_PATH as never)
      }
    })

  const dismissShareWarning = () => void runtime.dismissShareWarning()

  const enabled = view?.enabled === true
  const status = view?.status
  const disabled = busy !== null
  const counts = status ? countLines(status) : []
  const heldBackShown = (view?.heldBack ?? []).slice(0, HELD_BACK_SHOWN)
  // Only below a named one: a status an older build wrote names none, and the count above says it all (#343 review, N3).
  const heldBackMore = status && heldBackShown.length > 0 ? moreHeldBack(status.heldBack - heldBackShown.length) : null
  const sameHousehold = choice !== null && choice.householdId === household?.id
  const mismatch = enabled && status?.paused === 'household_mismatch' && view?.zone

  const button = (label: string, onPress: () => void, kind: 'primary' | 'outline' | 'danger', which: Exclude<Busy, null>) => {
    const color = kind === 'primary' ? colors.textOnAccent : kind === 'danger' ? colors.textOnDanger : accent
    return (
      <TouchableOpacity
        key={label}
        style={[
          styles.button,
          kind === 'primary' && { backgroundColor: accent },
          kind === 'danger' && { backgroundColor: colors.danger },
          kind === 'outline' && [styles.outline, { borderColor: accent }],
          disabled && styles.disabled,
        ]}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled, busy: busy === which }}
      >
        {busy === which ? <ActivityIndicator color={color} /> : <Text style={[styles.buttonText, { color }]}>{label}</Text>}
      </TouchableOpacity>
    )
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={[contentStyle, styles.content]}>
      <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Household sharing</Text>
        {SHARING_EXPLANATION.map((p) => (
          <Text key={p} style={[styles.hint, { color: colors.textSecondary }]}>
            {p}
          </Text>
        ))}
      </View>

      {status?.notice && !enabled ? (
        <View style={[styles.nudge, { backgroundColor: colors.warningLight }]} accessibilityRole="alert">
          <Ionicons name="information-circle-outline" size={18} color={colors.warning} />
          <Text style={[styles.nudgeText, { color: colors.textPrimary }]}>{noticeText(status.notice)}</Text>
          <TouchableOpacity onPress={() => void runtime.dismissNotice()} accessibilityRole="button" accessibilityLabel="Dismiss notice">
            <Text style={[styles.link, { color: accent }]}>OK</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Shown whenever an invitation waits, also while the sheet should be up: iOS may not have presented it (#335 N2). */}
      {joinPrompt.invitation ? (
        <View style={[styles.nudge, { backgroundColor: colors.warningLight }]} accessibilityRole="alert">
          <Ionicons name="mail-unread-outline" size={18} color={colors.warning} />
          <Text style={[styles.nudgeText, { color: colors.textPrimary }]}>
            {`An invitation to join ${joinPrompt.invitation.title.trim() || 'a household'} is waiting for your answer.`}
          </Text>
          <TouchableOpacity onPress={() => householdJoin.reopen()} accessibilityRole="button" accessibilityLabel="Answer the invitation">
            <Text style={[styles.link, { color: accent }]}>Answer</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {enabled && status?.shareReset ? (
        <View style={[styles.nudge, { backgroundColor: colors.warningLight }]} accessibilityRole="alert">
          <Ionicons name="warning-outline" size={18} color={colors.warning} />
          <Text style={[styles.nudgeText, { color: colors.textPrimary }]}>{PUBLIC_RESET_WARNING.message}</Text>
          <TouchableOpacity onPress={dismissShareWarning} accessibilityRole="button" accessibilityLabel="Dismiss warning">
            <Text style={[styles.link, { color: accent }]}>OK</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Status</Text>
        {view ? (
          <Text style={[styles.body, { color: colors.textPrimary }]} accessibilityLiveRegion="polite">
            {statusText(view, formatTime, { mediaSize, photosCanHelp: includeFiles === true })}
          </Text>
        ) : (
          <ActivityIndicator color={accent} />
        )}
        {enabled && view?.upload && view.status.lastError && !view.status.paused && !(view.running && saysStorageFull(view.status)) ? (
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            {/* An upload sends rows only: turning off photos would make no room for it (#461). */}
            {errorText(view.status.lastError, { invited: view.zone?.scope === 'shared', photosCanHelp: false })}
          </Text>
        ) : null}
        {enabled && view && view.pending > 0 && !view.upload ? (
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            {view.pending === 1 ? '1 change on this device has not been sent yet.' : `${view.pending} changes on this device have not been sent yet.`}
          </Text>
        ) : null}
        {enabled
          ? counts.map((line) => (
              <Text key={line} style={[styles.hint, { color: colors.textPrimary }]}>
                {line}
              </Text>
            ))
          : null}
        {/* Which changes cannot be shared (#342), so the person can find one and edit it. */}
        {enabled
          ? heldBackShown.map((item) => {
              const label = heldBackLabel(item, formatWhen)
              const route = heldBackRoute(item)
              return route ? (
                <TouchableOpacity
                  key={`${item.table}:${item.id}`}
                  style={styles.heldBack}
                  onPress={() => router.push(route as never)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${label}`}
                >
                  <Text style={[styles.hint, styles.heldBackText, { color: colors.textPrimary }]}>{label}</Text>
                  <Text style={[styles.link, { color: accent }]}>Open</Text>
                </TouchableOpacity>
              ) : (
                <Text key={`${item.table}:${item.id}`} style={[styles.hint, { color: colors.textPrimary }]}>
                  {label}
                </Text>
              )
            })
          : null}
        {enabled && heldBackMore ? <Text style={[styles.hint, { color: colors.textPrimary }]}>{heldBackMore}</Text> : null}
        {enabled ? (
          <>
            {mismatch && view?.zone ? button('Use the household in iCloud', () => useHouseholdInICloud(view.zone!, null), 'primary', 'join') : null}
            {button('Sync now', syncNow, mismatch ? 'outline' : 'primary', 'sync')}
            {button('Turn off on this device', turnOff, 'outline', 'off')}
          </>
        ) : choice === null ? (
          <>
            {button('Turn on', turnOn, 'primary', 'on')}
            {/* 7.4 step 1: the paste-link fallback, for a device invited by another Apple Account. */}
            {button('Join a household', () => householdJoin.openPaste(), 'outline', 'join')}
          </>
        ) : null}
      </View>

      {enabled && includeFiles !== null ? (
        <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Photos and videos</Text>
          <TouchableOpacity
            style={styles.person}
            onPress={toggleIncludeFiles}
            accessibilityRole="switch"
            accessibilityLabel={INCLUDE_FILES_LABEL}
            accessibilityState={{ checked: includeFiles }}
          >
            <View style={styles.personText}>
              <Text style={[styles.body, { color: colors.textPrimary }]}>{INCLUDE_FILES_LABEL}</Text>
            </View>
            <Switch
              value={includeFiles}
              onValueChange={toggleIncludeFiles}
              trackColor={{ false: colors.border, true: accent }}
              accessible={false}
              importantForAccessibility="no"
              pointerEvents="none"
            />
          </TouchableOpacity>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>{INCLUDE_FILES_NOTE}</Text>
          {(files ? fileCountLines(files, includeFiles) : []).map((line) => (
            <Text key={line} style={[styles.hint, { color: colors.textPrimary }]}>
              {line}
            </Text>
          ))}
        </View>
      ) : null}

      {isOwner ? (
        <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>People</Text>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>{PEOPLE_EXPLANATION}</Text>
          <Text style={[styles.hint, { color: colors.textPrimary }]}>{OWN_DEVICES_HINT}</Text>
          {people === null && !peopleError ? <ActivityIndicator color={accent} /> : null}
          {peopleError ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{peopleError}</Text> : null}
          {people && people.length === 0 ? (
            <Text style={[styles.hint, { color: colors.textSecondary }]}>Not shared with anyone yet.</Text>
          ) : null}
          {(people ?? []).map((p) => {
            const line = participantLine(p)
            return (
              <View key={p.id || line.name} style={styles.person}>
                <View style={styles.personText}>
                  <Text style={[styles.body, { color: colors.textPrimary }]}>{line.name}</Text>
                  <Text style={[styles.hint, { color: colors.textSecondary }]}>{line.status}</Text>
                </View>
                {!p.owner && p.status !== 'removed' ? (
                  <TouchableOpacity
                    style={styles.removeTap}
                    onPress={() => removePerson(p)}
                    disabled={busy !== null}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${line.name}`}
                  >
                    <Text style={[styles.link, { color: colors.danger }]}>Remove</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )
          })}
          <View ref={inviteRef} collapsable={false}>
            {button('Invite a parent', invite, 'primary', 'invite')}
          </View>
          {button(qr ? 'Hide QR code' : 'Show QR code', showQrCode, 'outline', 'qr')}
          {qr ? (
            <View style={styles.qr}>
              <Image source={{ uri: qr }} style={styles.qrImage} accessibilityLabel="Invitation QR code" resizeMode="contain" />
              <Text style={[styles.hint, { color: colors.textSecondary }]}>{QR_CODE_HINT}</Text>
            </View>
          ) : null}
          {people && people.some((p) => !p.owner) ? button('Stop sharing with everyone', stopSharing, 'danger', 'stop') : null}
        </View>
      ) : null}

      {isParticipant ? (
        <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Shared with you</Text>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            This household belongs to another Apple Account, which invited this device. Only the owner can invite or remove people.
          </Text>
          {button('Leave the household', leave, 'danger', 'leave')}
        </View>
      ) : null}

      {!enabled && choice?.kind === 'choose' ? (
        <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
          <Text style={[styles.body, { color: colors.textPrimary }]}>{CHOOSE_TEXT}</Text>
          {button('Use the household in iCloud', () => useHouseholdInICloud(choice.zone, choice.householdId), 'primary', 'join')}
          {button("Replace iCloud with this device's data", () => replace(choice.zone), 'outline', 'replace')}
          {button('Cancel', () => setChoice(null), 'outline', 'on')}
        </View>
      ) : null}

      {!enabled && choice?.kind === 'stalled' ? (
        <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
          <Text style={[styles.body, { color: colors.textPrimary }]}>{stalledText({ mine: choice.mine, sameHousehold })}</Text>
          {sameHousehold
            ? button('Merge with the household in iCloud', () => merge(choice.zone), 'primary', 'merge')
            : button('Use the household in iCloud', () => useHouseholdInICloud(choice.zone, choice.householdId, true), 'primary', 'join')}
          {button("Replace iCloud with this device's data", () => replace(choice.zone), 'outline', 'replace')}
          {choice.mine ? null : button('Delete the household from iCloud', () => deleteFromICloud(choice.zone), 'danger', 'delete')}
          {button('Cancel', () => setChoice(null), 'outline', 'on')}
        </View>
      ) : null}

      {isDevBuild ? (
        <View style={[styles.card, { backgroundColor: colors.surface, shadowColor: colors.black }]}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>CloudKit check (development builds)</Text>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            Saves, deletes and fetches a few test records in a throwaway zone of your iCloud, reports what iCloud answered, then deletes the zone. It never touches the household.
          </Text>
          {button('Run the CloudKit check', runCheck, 'outline', 'check')}
          {check ? (
            <View accessibilityLiveRegion="polite">
              <Text style={[styles.mono, { color: colors.textPrimary }]}>
                {[
                  `Save after delete: ${check.saveAfterDelete}`,
                  `Delete of a missing record: ${check.deleteMissing} (the batch's save: ${check.deleteMissingBatchSave})`,
                  `Feed reports the deletion: ${check.feedReportsDeletion === null ? 'not run' : check.feedReportsDeletion ? 'yes' : 'no'}`,
                  `Deletion answers: ${check.deletionCodes.join(', ') || 'none'}`,
                  `Probe zone deleted: ${check.zoneDeleted ? 'yes' : 'no'}`,
                  '',
                  ...check.steps,
                ].join('\n')}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  // Side padding and max width come from useContentStyle.
  content: { paddingVertical: 24, gap: 16 },
  wait: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: {
    borderRadius: 12,
    padding: 16,
    gap: 12,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  sectionTitle: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  body: { fontSize: 16, lineHeight: 22 },
  hint: { fontSize: 14, lineHeight: 20 },
  mono: { fontSize: 13, lineHeight: 18, fontFamily: 'Menlo' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  removeTap: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  personText: { flex: 1, gap: 2 },
  qr: { alignItems: 'center', gap: 8 },
  // The PNG has its own white quiet zone (HouseholdSyncSharing.swift), so it scans in a dark theme too.
  qrImage: { width: 300, height: 300 },
  nudge: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 8, padding: 12 },
  nudgeText: { flex: 1, fontSize: 14, lineHeight: 20 },
  link: { fontSize: 15, fontWeight: '600', padding: 4 },
  heldBack: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  heldBackText: { flex: 1 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    paddingHorizontal: 24,
    paddingVertical: 14,
    minHeight: 52,
  },
  outline: { borderWidth: 2, backgroundColor: 'transparent' },
  disabled: { opacity: 0.5 },
  buttonText: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
})
