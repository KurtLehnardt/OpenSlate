import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, ActivityIndicator, AppState, Modal, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useHouseholdJoinPrompt } from '../../hooks/useHouseholdSyncFlags'
import { usePresented } from '../../hooks/usePresented'
import { createAfterDismiss } from '../../lib/after-dismiss'
import { getDb, getRepos } from '../../lib/db/client'
import { readCurrentMemberId } from '../../lib/household/current-member'
import { validateMemberName } from '../../lib/household/edit-member'
import { logError } from '../../lib/logger'
import { nextMemberColor } from '../../lib/member-colors'
import { requireAdminAccess } from '../../lib/pin-guard'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'
import { householdSyncRuntime, sharingCopy, SharingError, type Invitation, type JoinImpact } from './syncRuntime'
import { householdJoin } from './syncStore'

const { JOIN_NOT_ALLOWED, JOIN_PREVIEW_FAILED, REJOIN_WAIT, failureCode, invitationMessage, invitationQuestion, sharingErrorText } = sharingCopy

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
  const [done, setDone] = useState<{ title: string; message: string } | null>(null)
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
    setError(null)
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
        setDone(invitationMessage(p))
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
    householdJoin.close()
  }

  const cancel = () => {
    if (busy || phase === 'joining') return
    if (phase === 'who') {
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

  /**
   * Join after the person confirmed (and gave the PIN where it was needed), or, with
   * `onlyRejoin`, accept again an invitation for the household this device already syncs, which
   * asked nothing: that never joins (#335 B2).
   */
  const join = async (inv: Invitation, opts: { onlyRejoin?: boolean } = {}) => {
    const rt = householdSyncRuntime()
    if (!rt) return
    setPhase('joining')
    setJoinedTitle(inv.title)
    // The automatic path has no question on screen to go back to: a failure offers Retry (#335 r2 N1).
    const failedAutomatically = (message: string) => {
      setPhase('ask')
      setPreviewFailed(true)
      setError(message)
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
        await refresh()
        // Some records could not be shown here yet (quarantined): said on the next step.
        const m = invitationMessage(r)
        setError(m ? m.message : null)
        // A profile that is a member of the joined household was kept (re-joining): nothing to ask.
        if (await readCurrentMemberId(await getDb())) {
          finish()
          return
        }
        setPhase('who')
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
        setDone(m)
        return
      }
      // Not joined, nothing on this device changed (busy, not ready, update first): the question stays.
      const text = m ? `${m.title}. ${m.message}` : null
      if (opts.onlyRejoin) failedAutomatically(text ?? sharingErrorText('internalError'))
      else if (text) setError(text)
    } catch (err) {
      const text = sharingErrorText(failureCode(err) ?? 'internalError', { invited: true })
      if (!(err instanceof SharingError)) logError('sync', err, { op: 'joinInvitation' })
      if (opts.onlyRejoin) {
        failedAutomatically(text)
        return
      }
      setPhase('ask')
      setError(text)
    }
  }

  joinRef.current = join

  const confirmJoin = () => {
    if (!invitation || busy || !impact) return
    const inv = invitation
    // On a device that has a household (finished setting up or not), joining replaces it: the PIN
    // first (7.4 step 2, #335 N7). The PIN prompt is a modal of its own, so this sheet closes first
    // (iOS shows one at a time).
    if (impact.hasHousehold !== false) {
      setPhase('pin')
      setError(null)
      afterDismiss.arm(() => {
        void (async () => {
          const ok = await requireAdminAccess('Join a household', { destructive: { member: memberRef.current } })
          if (ok) {
            await join(inv)
            return
          }
          setPhase('ask')
          setError(JOIN_NOT_ALLOWED)
        })()
      })
      return
    }
    void join(inv)
  }

  /** Read the preview again; an automatic re-accept that answered ask_again may run once more. */
  const retry = () => {
    askedAgainRef.current = null
    setPreviewTry((n) => n + 1)
  }

  const backUpFirst = () => {
    // The invitation stays: Settings, Household sharing offers it again after the backup.
    setPhase('ask')
    householdJoin.close()
    // "Back up first, with photos" opens Backup & Restore with Include photos turned on (#345 round 2).
    const label = invitation && impact ? invitationQuestion(invitation, impact).backUp : null
    const route = sharingCopy.backUpRoute(label ?? '')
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
      await refresh()
      await setCurrentMember(created.id)
      finish()
    } catch (err) {
      logError('sync', err, { op: 'addMe' })
      setError('This profile could not be added. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!visible && phase !== 'pin') return null

  const q = invitation && impact ? invitationQuestion(invitation, impact) : null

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

  let body: React.ReactNode
  if (done && phase === 'ask') {
    body = (
      <>
        <Text style={styles.title} accessibilityRole="header">
          {done.title}
        </Text>
        <Text style={styles.body}>{done.message}</Text>
        {button('OK', finish, 'primary')}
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
        {q?.backUp && onboardingComplete ? button(q.backUp, backUpFirst, 'outline', busy) : null}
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
