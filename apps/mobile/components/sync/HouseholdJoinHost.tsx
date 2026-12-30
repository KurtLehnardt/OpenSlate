import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, AppState, Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useHouseholdJoinPrompt } from '../../hooks/useHouseholdSyncFlags'
import { usePresented } from '../../hooks/usePresented'
import { createAfterDismiss } from '../../lib/after-dismiss'
import { getDb, getRepos } from '../../lib/db/client'
import { readCurrentMemberId, setCurrentMemberId } from '../../lib/household/current-member'
import { validateMemberName } from '../../lib/household/edit-member'
import { logError } from '../../lib/logger'
import { nextMemberColor } from '../../lib/member-colors'
import { requireAdminAccess } from '../../lib/pin-guard'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'
import { householdSyncRuntime, sharingCopy, SharingError, type ICloudHousehold, type Invitation, type JoinImpact } from './syncRuntime'
import { householdJoin } from './syncStore'

const {
  ICLOUD_HOUSEHOLD_CHANGED,
  JOIN_NOT_ALLOWED,
  JOIN_PREVIEW_FAILED,
  LOOK_FAILED_TITLE,
  LOOKING_IN_ICLOUD,
  REJOIN_WAIT,
  USE_ICLOUD_HOUSEHOLD,
  USE_MY_ICLOUD,
  failureCode,
  iCloudMessage,
  iCloudQuestion,
  invitationMessage,
  invitationQuestion,
  joinMessage,
  sharingErrorText,
} = sharingCopy

/** CloudKit's codes for a zone that is not there any more: the household was deleted after it was found. */
const ZONE_GONE: ReadonlySet<string | null> = new Set(['zoneNotFound', 'userDeletedZone'])

/**
 * What the join is told of the question: it said that this device has no household, so one that came since is not replaced
 * (#479), and it mentioned these commands from Siri, so no later one is deleted.
 */
const expecting = (on: JoinImpact): { expectNoHousehold?: true; waiting?: readonly string[] } => ({
  ...(on.hasHousehold === false ? { expectNoHousehold: true } : {}),
  ...(on.waiting?.length ? { waiting: on.waiting } : {}),
})

/** Where the sheet is: asking (the paste field, or the question), waiting for the PIN, joining, or asking who you are. */
type Phase = 'ask' | 'pin' | 'joining' | 'who'

/**
 * The join sheet (docs/specs/household-sync.md 7.4; phase 4, #280), mounted once in
 * the root layout so a tapped invitation reaches it on the welcome screen of a fresh
 * install as well as in the app:
 *   1. the paste-link field (Join a household, the fallback of section 5), or
 *   2. the question: "Join <household>?", shared by the owner as iCloud names them
 *      (not the title, which the sender chose), what it replaces on this device, Back
 *      up first, and the PIN before joining on a device that has a household;
 *   3. the join itself: the runtime accepts the share only now, then installs the
 *      household through the sync engine (12.4);
 *   4. "Who are you?": the members of the joined household, plus Add me (an admin).
 *      Skipped when this device's profile is a member of the household (re-joining).
 *
 * It also uses the household in this Apple Account's own iCloud (7.5, #479), from the welcome
 * screen or from an invitation to the own household: it looks there without changing anything,
 * asks the question of Settings (or a short one on a device with no household), then goes on
 * with steps 3 and 4 without a share. It never offers Replace.
 *
 * In a build without household sync nothing ever opens it, and it renders nothing.
 */
export function HouseholdJoinHost() {
  const prompt = useHouseholdJoinPrompt()
  const router = useRouter()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { household, members, onboardingComplete, currentMember, refresh, setCurrentMember } = useHousehold()
  const memberRef = useRef(currentMember)
  memberRef.current = currentMember

  const [phase, setPhase] = useState<Phase>('ask')
  const [impact, setImpact] = useState<JoinImpact | null>(null)
  const [link, setLink] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newName, setNewName] = useState('')
  const [joinedTitle, setJoinedTitle] = useState('')
  /** Why the invitation needs no answer after all (already in it, own household): shown until OK. */
  const [done, setDone] = useState<{ title: string; message: string; own?: boolean } | null>(null)
  /** What Use the household in my iCloud found (7.5, #479); null while it looks. */
  const [look, setLook] = useState<ICloudHousehold | null>(null)
  /** Why iCloud could not be asked. */
  const [lookFailed, setLookFailed] = useState<string | null>(null)
  /** Look again. */
  const [lookTry, setLookTry] = useState(0)
  /** Why the sheet reads the invitation or looks in iCloud again: it stays on screen with the new question. */
  const againRef = useRef<string | null>(null)
  /** A confirmed join is on its way (the PIN included): another tap does nothing. */
  const acting = useRef(false)
  const [afterDismiss] = useState(() => createAfterDismiss())
  useEffect(() => () => afterDismiss.cancel(), [afterDismiss])

  const invitation = prompt.invitation as Invitation | null
  const pasting = prompt.paste && !invitation
  /** Read the preview again (Retry after it failed). */
  const [previewTry, setPreviewTry] = useState(0)
  const [previewFailed, setPreviewFailed] = useState(false)
  const joinRef = useRef<(inv: Invitation, opts?: { onlyRejoin?: boolean }) => Promise<void>>(async () => undefined)
  const phaseRef = useRef<Phase>(phase)
  phaseRef.current = phase
  /**
   * The invitation whose automatic re-accept answered ask_again. If its preview still says this
   * device syncs that household (the run could not check with iCloud: CloudKit asked the app to
   * wait, or the run failed), it is not re-accepted again by itself: that would go round and round
   * (#338). Retry tries once more.
   */
  const askedAgainRef = useRef<string | null>(null)
  useEffect(() => {
    if (!prompt.open) askedAgainRef.current = null
  }, [prompt.open])

  // What the invitation is for this device, read when it is shown and before any question or PIN
  // (#335 N3): its own household, one this device already syncs (then it is accepted again at once,
  // which lets iCloud verify the device), sync on with another household, or the question.
  useEffect(() => {
    if (!invitation || !prompt.open) return
    let alive = true
    setImpact(null)
    setError(againRef.current)
    againRef.current = null
    setPreviewFailed(false)
    const rt = householdSyncRuntime()
    if (!rt) return
    rt.previewInvitation(invitation)
      .then((p) => {
        if (!alive) return
        if (p.kind === 'ask') {
          setImpact(p.impact)
          return
        }
        if (p.kind === 'already_joined') {
          // The re-accept answered ask_again and nothing changed since: say why, offer Retry (#338).
          if (askedAgainRef.current === invitation.id) {
            setPreviewFailed(true)
            setError(REJOIN_WAIT)
            return
          }
          // Only while the question would show: never over "Who are you?" or a join under way (#335 r2 N3).
          // It can only accept again: if this device turns out not to sync that household after
          // all (removed meanwhile), the runtime answers ask_again and the question follows (B2).
          if (phaseRef.current === 'ask') void joinRef.current(invitation, { onlyRejoin: true })
          return
        }
        rt.dismissInvitation()
        showDone(p)
      })
      .catch((err: unknown) => {
        logError('sync', err, { op: 'previewInvitation' })
        if (!alive) return
        setPreviewFailed(true)
        setError(JOIN_PREVIEW_FAILED)
      })
    return () => {
      alive = false
    }
  }, [invitation, prompt.open, previewTry])

  // Use the household in my iCloud (7.5, #479): look there when the sheet opens for it. This only reads.
  useEffect(() => {
    if (!prompt.icloud) return
    const rt = householdSyncRuntime()
    if (!rt) return
    let alive = true
    const why = againRef.current
    againRef.current = null
    setError(why)
    setLook(null)
    setLookFailed(null)
    // One announcement cuts off the one before: the reason for looking again is said with what was found.
    const say = (title: string) => AccessibilityInfo.announceForAccessibility(why ? `${why} ${title}` : title)
    if (!why) say(LOOKING_IN_ICLOUD)
    rt.lookInICloud()
      .then((found) => {
        if (!alive) return
        setLook(found)
        const said = found.kind === 'found' ? iCloudQuestion(found.name, found.impact) : iCloudMessage(found)
        if (said) say(said.title)
      })
      .catch((err: unknown) => {
        const code = failureCode(err)
        if (!code) logError('sync', err, { op: 'lookInICloud' })
        if (!alive) return
        setLookFailed(sharingErrorText(code ?? 'internalError'))
        say(LOOK_FAILED_TITLE)
      })
    return () => {
      alive = false
    }
  }, [prompt.icloud, lookTry])

  // The paste screen starts without the error of the question before it.
  useEffect(() => {
    if (prompt.paste) setError(null)
  }, [prompt.paste])

  const visible = phase === 'joining' || phase === 'who' || (phase === 'ask' && prompt.open)
  const modalVisible = usePresented(visible)

  // Whether iOS presented the sheet (onShow). It refuses a second modal (an event or recipe sheet
  // was up when the link was tapped): then the sheet is offered again on the return to the app
  // (#335 N2). Listened to only while the sheet should be up, so a build without household sync,
  // which never opens it, adds no listener.
  const shown = useRef(false)
  useEffect(() => {
    if (!modalVisible) shown.current = false
  }, [modalVisible])
  useEffect(() => {
    if (!prompt.open) return
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && !shown.current && householdJoin.get().invitation) householdJoin.reopen()
    })
    return () => sub.remove()
  }, [prompt.open])

  // VoiceOver says what the sheet is doing (accessibilityLiveRegion is Android only).
  useEffect(() => {
    if (phase === 'joining') AccessibilityInfo.announceForAccessibility(`Joining ${joinedTitle.trim() || 'the household'}`)
    if (phase === 'who') AccessibilityInfo.announceForAccessibility('Joined. Who are you?')
  }, [phase, joinedTitle])

  const finish = () => {
    askedAgainRef.current = null
    setPhase('ask')
    setLink('')
    setError(null)
    setNewName('')
    setDone(null)
    setLook(null)
    setLookFailed(null)
    householdJoin.close()
  }

  /** The invitation needs no answer: say why until OK, or offer the household in the own iCloud (#479). */
  const showDone = (r: Parameters<typeof invitationMessage>[0]) => {
    const m = invitationMessage(r)
    setDone(m ? { ...m, own: r.kind === 'own_household' } : null)
  }

  const cancel = () => {
    if (busy || phase === 'joining') return
    // Nothing to forget: the household in the own iCloud is no invitation.
    if (phase === 'who' || prompt.icloud) {
      finish()
      return
    }
    householdSyncRuntime()?.dismissInvitation()
    householdJoin.forget()
    finish()
  }

  const resolveLink = async () => {
    const rt = householdSyncRuntime()
    if (!rt || busy) return
    setBusy(true)
    setError(null)
    try {
      // The runtime offers the resolved invitation to this sheet (householdJoin.offer).
      await rt.resolveInvitationLink(link)
    } catch (err) {
      setError(sharingErrorText(failureCode(err) ?? 'internalError', { invited: true }))
      if (!(err instanceof SharingError)) logError('sync', err, { op: 'resolveInvitationLink' })
    } finally {
      setBusy(false)
    }
  }

  /** The join did not happen: the reason under the question, and said by VoiceOver. */
  const failed = (message: string) => {
    setError(message)
    AccessibilityInfo.announceForAccessibility(message)
  }

  /** The household is on this device: ask who the person is, unless this device's profile is one of its members. */
  const joined = async (m: { message: string } | null) => {
    await refresh()
    // Some records could not be shown here yet (quarantined): said on the next step.
    setError(m ? m.message : null)
    // A profile that is a member of the joined household was kept (re-joining): nothing to ask.
    if (await readCurrentMemberId(await getDb())) {
      finish()
      return
    }
    setPhase('who')
  }

  /**
   * Join after the person confirmed (and gave the PIN where it was needed), or, with
   * `onlyRejoin`, accept again an invitation for the household this device already syncs, which
   * asked nothing: that never joins (#335 B2).
   */
  const join = async (inv: Invitation, opts: { onlyRejoin?: boolean } & ReturnType<typeof expecting> = {}) => {
    const rt = householdSyncRuntime()
    if (!rt) return
    setPhase('joining')
    setJoinedTitle(inv.title)
    // The automatic path has no question on screen to go back to: a failure offers Retry (#335 r2 N1).
    const failedAutomatically = (message: string) => {
      setPhase('ask')
      setPreviewFailed(true)
      failed(message)
    }
    try {
      const r = await rt.joinInvitation(inv, opts)
      if (r.kind === 'ask_again') {
        // Not in that household any more, or it could not be checked: read it again, which shows the
        // question (and asks for the PIN), or says to try again later; never a second automatic try (#338).
        if (opts.onlyRejoin) askedAgainRef.current = inv.id
        setPhase('ask')
        setPreviewTry((n) => n + 1)
        return
      }
      if (r.kind === 'joined') {
        await joined(invitationMessage(r))
        return
      }
      setPhase('ask')
      if (r.kind === 'cancelled') {
        finish()
        return
      }
      const m = invitationMessage(r)
      if (r.kind === 'already_joined' || r.kind === 'own_household' || r.kind === 'not_household' || r.kind === 'sync_on') {
        // Nothing more to answer: the invitation is done with; the sheet says why until OK.
        householdSyncRuntime()?.dismissInvitation()
        showDone(r)
        return
      }
      // Not joined, nothing on this device changed (busy, not ready, update first): the question stays.
      const text = m ? `${m.title}. ${m.message}` : null
      if (r.kind === 'household_here' && text) {
        // The question was about a device with no household: ask again, now with what is removed.
        await refresh()
        againRef.current = text
        setPreviewTry((n) => n + 1)
        AccessibilityInfo.announceForAccessibility(text)
        return
      }
      if (opts.onlyRejoin) failedAutomatically(text ?? sharingErrorText('internalError'))
      else if (text) failed(text)
    } catch (err) {
      const text = sharingErrorText(failureCode(err) ?? 'internalError', { invited: true })
      if (!(err instanceof SharingError)) logError('sync', err, { op: 'joinInvitation' })
      if (opts.onlyRejoin) {
        failedAutomatically(text)
        return
      }
      setPhase('ask')
      failed(text)
    }
  }

  joinRef.current = join

  /** Join the household found in the own iCloud, after the person confirmed (and gave the PIN where it was needed). */
  const joinFromICloud = async (found: Extract<ICloudHousehold, { kind: 'found' }>) => {
    const rt = householdSyncRuntime()
    if (!rt) return
    setPhase('joining')
    setJoinedTitle(found.name ?? '')
    try {
      const r = await rt.useHouseholdInICloud(found.zone, found.householdId, expecting(found.impact))
      const m = joinMessage(r)
      if (r.kind === 'joined') {
        await joined(m)
        return
      }
      setPhase('ask')
      if (r.kind === 'cancelled') {
        finish()
        return
      }
      if (r.kind === 'changed') {
        // The question was about another household: look again and ask about the one that is there now.
        againRef.current = ICLOUD_HOUSEHOLD_CHANGED
        setLookTry((n) => n + 1)
        return
      }
      if (r.kind === 'household_here' && m) {
        await refresh()
        againRef.current = `${m.title}. ${m.message}`
        setLookTry((n) => n + 1)
        return
      }
      if (m) failed(`${m.title}. ${m.message}`)
    } catch (err) {
      setPhase('ask')
      const code = failureCode(err)
      if (ZONE_GONE.has(code)) {
        // Deleted from iCloud since: looking again says so.
        setLookTry((n) => n + 1)
        return
      }
      if (!code) logError('sync', err, { op: 'useHouseholdInICloud' })
      failed(sharingErrorText(code ?? 'internalError'))
    }
  }

  /**
   * The person confirmed. On a device that has a household (finished setting up or not), joining
   * replaces it: the PIN first (7.4 step 2, #335 N7). The PIN prompt is a modal of its own, so this
   * sheet closes first (iOS shows one at a time).
   */
  const confirm = (on: JoinImpact, reason: string, go: () => Promise<void>) => {
    if (acting.current) return
    acting.current = true
    setError(null)
    const run = async () => {
      try {
        if (on.hasHousehold !== false && !(await requireAdminAccess(reason, { destructive: { member: memberRef.current } }))) {
          setPhase('ask')
          failed(JOIN_NOT_ALLOWED)
          return
        }
        await go()
      } finally {
        acting.current = false
      }
    }
    if (on.hasHousehold === false) {
      void run()
      return
    }
    setPhase('pin')
    afterDismiss.arm(() => void run())
  }

  const confirmJoin = () => {
    if (!invitation || busy || !impact) return
    const inv = invitation
    confirm(impact, 'Join a household', () => join(inv, expecting(impact)))
  }

  const confirmICloud = () => {
    if (look?.kind !== 'found') return
    const found = look
    confirm(found.impact, USE_ICLOUD_HOUSEHOLD, () => joinFromICloud(found))
  }

  const lookAgain = () => setLookTry((n) => n + 1)

  /** Read the preview again; an automatic re-accept that answered ask_again may run once more. */
  const retry = () => {
    askedAgainRef.current = null
    setPreviewTry((n) => n + 1)
  }

  const backUpFirst = (label: string) => {
    // The invitation stays: Settings, Household sharing offers it again after the backup.
    setPhase('ask')
    householdJoin.close()
    // "Back up first, with photos" opens Backup & Restore with Include photos turned on (#345 round 2).
    const route = sharingCopy.backUpRoute(label)
    afterDismiss.arm(() => router.push(route as never))
  }

  const chooseMember = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      await setCurrentMember(id)
      finish()
    } finally {
      setBusy(false)
    }
  }

  const addMe = async () => {
    if (busy || !household) return
    const check = validateMemberName(newName)
    if (!check.ok) {
      setError(check.message)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const repos = await getRepos()
      const created = await repos.members.create({
        household_id: household.id,
        name: check.name,
        color: nextMemberColor(members.map((m) => m.color)),
        role: 'admin',
      })
      // Stored directly: setCurrentMember does not know the new member until a render after the refresh, and
      // would store nobody (issue #498).
      await setCurrentMemberId(await getDb(), created.id)
      await refresh()
      finish()
    } catch (err) {
      logError('sync', err, { op: 'addMe' })
      setError('This profile could not be added. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!visible && phase !== 'pin') return null

  const q = invitation && impact ? invitationQuestion(invitation, impact, { canBackUp: onboardingComplete }) : null

  const button = (label: string, onPress: () => void, kind: 'primary' | 'outline', disabled = false) => (
    <TouchableOpacity
      key={label}
      style={[styles.button, kind === 'primary' ? { backgroundColor: accent } : [styles.outline, { borderColor: accent }], disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.buttonText, { color: kind === 'primary' ? colors.textOnAccent : accent }]}>{label}</Text>
    </TouchableOpacity>
  )

  const useMyICloud = () => {
    setDone(null)
    setError(null)
    householdJoin.openICloud()
  }

  /** Use the household in my iCloud (7.5, #479): looking, the question, or why there is nothing to use. */
  const renderICloud = () => {
    const found = look?.kind === 'found' ? look : null
    if (found) {
      const ask = iCloudQuestion(found.name, found.impact, { canBackUp: onboardingComplete })
      const { backUp } = ask
      return (
        <>
          <Text style={styles.title} accessibilityRole="header">
            {ask.title}
          </Text>
          <Text style={styles.body}>{ask.message}</Text>
          {button(USE_ICLOUD_HOUSEHOLD, confirmICloud, 'primary')}
          {backUp && onboardingComplete ? button(backUp, () => backUpFirst(backUp), 'outline') : null}
          {button('Cancel', cancel, 'outline')}
        </>
      )
    }
    const m = lookFailed ? { title: LOOK_FAILED_TITLE, message: lookFailed } : look ? iCloudMessage(look, { welcome: !onboardingComplete }) : null
    if (!m) {
      return (
        <>
          <View style={styles.center} accessibilityLiveRegion="polite">
            <ActivityIndicator color={accent} />
            <Text style={styles.body}>{LOOKING_IN_ICLOUD}</Text>
          </View>
          {button('Cancel', cancel, 'outline')}
        </>
      )
    }
    const kind = look?.kind
    const settled = kind === 'already_joined' || kind === 'sync_on' || kind === 'update_required'
    // The welcome screen, where a household is set up, is under this sheet.
    const setUp = (kind === 'not_found' || kind === 'not_ready') && !onboardingComplete
    const setUpButton = setUp ? button('Set up a new household', finish, kind === 'not_found' ? 'primary' : 'outline') : null
    return (
      <>
        <Text style={styles.title} accessibilityRole="header">
          {m.title}
        </Text>
        <Text style={styles.body}>{m.message}</Text>
        {kind === 'not_found' ? setUpButton : null}
        {settled ? button('OK', finish, 'primary') : button('Look again', lookAgain, setUp && kind === 'not_found' ? 'outline' : 'primary')}
        {kind === 'not_ready' ? setUpButton : null}
        {kind === 'not_found' ? button('Paste an invitation', () => householdJoin.openPaste(), 'outline') : null}
        {settled || setUp ? null : button('Cancel', cancel, 'outline')}
      </>
    )
  }

  let body: React.ReactNode
  if (done && phase === 'ask') {
    body = (
      <>
        <Text style={styles.title} accessibilityRole="header">
          {done.title}
        </Text>
        <Text style={styles.body}>{done.message}</Text>
        {done.own ? button(USE_MY_ICLOUD, useMyICloud, 'primary') : null}
        {button('OK', finish, done.own ? 'outline' : 'primary')}
      </>
    )
  } else if (phase === 'joining') {
    body = (
      <View style={styles.center} accessibilityLiveRegion="polite">
        <ActivityIndicator color={accent} />
        <Text style={styles.body}>{`Joining ${joinedTitle.trim() || 'the household'}. This can take a minute.`}</Text>
      </View>
    )
  } else if (phase === 'who') {
    body = (
      <>
        <Text style={styles.title} accessibilityRole="header">
          Who are you?
        </Text>
        <Text style={styles.body}>Pick your profile on this device, or add yourself. Other devices keep their own choice.</Text>
        {members.map((m) => (
          <TouchableOpacity
            key={m.id}
            style={styles.row}
            onPress={() => void chooseMember(m.id)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={`Choose ${m.name}`}
          >
            <View style={[styles.dot, { backgroundColor: m.color }]} />
            <Text style={styles.rowText}>{m.name}</Text>
          </TouchableOpacity>
        ))}
        <Text style={styles.label}>Add me</Text>
        <TextInput
          style={styles.input}
          value={newName}
          onChangeText={(t) => {
            setNewName(t)
            if (error) setError(null)
          }}
          placeholder="Your name"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Your name"
          autoCapitalize="words"
          maxLength={200}
        />
        {button('Add me', () => void addMe(), 'primary', busy || !newName.trim())}
        {button('Later', finish, 'outline', busy)}
      </>
    )
  } else if (prompt.icloud) {
    body = renderICloud()
  } else if (pasting) {
    body = (
      <>
        <Text style={styles.title} accessibilityRole="header">
          Join a household
        </Text>
        <Text style={styles.body}>
          Paste the invitation link the owner sent you (Copy Link in their sharing sheet, or the link in the message). This device must be signed in to the Apple Account they invited.
        </Text>
        <TextInput
          style={styles.input}
          value={link}
          onChangeText={(t) => {
            setLink(t)
            if (error) setError(null)
          }}
          placeholder="https://www.icloud.com/share/..."
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Invitation link"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          maxLength={2048}
        />
        {button(busy ? 'Checking...' : 'Continue', () => void resolveLink(), 'primary', busy || !link.trim())}
        {button('Cancel', cancel, 'outline', busy)}
      </>
    )
  } else if (invitation) {
    body = (
      <>
        <Text style={styles.title} accessibilityRole="header">
          {q?.title ?? `Join ${invitation.title.trim() || 'a household'}?`}
        </Text>
        {q ? <Text style={styles.body}>{q.message}</Text> : previewFailed ? null : <ActivityIndicator color={accent} />}
        {previewFailed ? button('Retry', retry, 'primary', busy) : null}
        {button('Join', confirmJoin, 'primary', !q || busy)}
        {q?.backUp && onboardingComplete ? button(q.backUp, () => backUpFirst(q.backUp ?? ''), 'outline', busy) : null}
        {button('Cancel', cancel, 'outline', busy)}
      </>
    )
  } else {
    body = <ActivityIndicator color={accent} />
  }

  return (
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={cancel}
      onShow={() => (shown.current = true)}
      onDismiss={() => afterDismiss.dismissed()}
    >
      <ScrollView style={styles.sheet} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {body}
        {error ? (
          <Text style={[styles.body, { color: colors.danger }]} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </ScrollView>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    sheet: { flex: 1, backgroundColor: colors.background },
    content: { padding: 24, gap: 12 },
    center: { alignItems: 'center', gap: 12, paddingVertical: 48 },
    title: { fontSize: 24, fontWeight: '700', color: colors.textPrimary },
    body: { fontSize: 16, lineHeight: 22, color: colors.textSecondary },
    label: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginTop: 8 },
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
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: MIN_TAP_TARGET, paddingVertical: 8 },
    dot: { width: 16, height: 16, borderRadius: 8 },
    rowText: { fontSize: 17, color: colors.textPrimary },
    button: { alignItems: 'center', justifyContent: 'center', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 14, minHeight: 52 },
    outline: { borderWidth: 2, backgroundColor: 'transparent' },
    disabled: { opacity: 0.5 },
    buttonText: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  })
