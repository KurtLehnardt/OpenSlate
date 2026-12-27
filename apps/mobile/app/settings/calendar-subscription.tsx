import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { View, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator } from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useIcsSubscriptionsQuery } from '../../hooks/queries/useIcsSubscriptionsQuery'
import { getIcsRefresher, subscribeToCalendar } from '../../components/external-calendar/icsRuntime'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { getRepos } from '../../lib/db/client'
import { EVENT_COLOR_OPTIONS } from '../../lib/event-colors'
import { FEED_HELP, SECRET_ADDRESS_WARNING, MAX_NAME_CHARS, deleteFlowReducer, nextFreeColor } from '../../lib/external-calendar/ics/form'
import { describeUpdateState } from '../../lib/external-calendar/ics/relative-time'
import { feedHost, maskFeedUrl } from '../../lib/external-calendar/ics/url'
import { requireAdminAccess } from '../../lib/pin-guard'
import { useAppTheme, type Palette } from '../../theme'

/**
 * Subscribe to a calendar (no `id` parameter) or change one (`id`). The address of
 * an existing subscription is masked until "Show address" is tapped, and cannot
 * be changed: delete the subscription and subscribe again. Deleting needs a
 * confirmation shown in the screen itself.
 */
export default function CalendarSubscriptionScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  const router = useRouter()
  const { allowed } = useAdminGate('Calendar subscriptions')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { members } = useHousehold()
  const { data: subs = [] } = useIcsSubscriptionsQuery()
  const existing = id ? subs.find((s) => s.id === id) : undefined

  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [color, setColor] = useState<string | null>(null)
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [del, dispatchDelete] = useReducer((s: 'idle' | 'confirming', a: 'ask' | 'keep' | 'confirm') => deleteFlowReducer(s, a).state, 'idle')
  const loaded = useRef(false)
  const abort = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  // router.back() after the screen went away would pop whatever screen is now on top.
  const goBack = useCallback(() => {
    if (mounted.current) router.back()
  }, [router])

  // Fill the form once from the subscription being edited.
  useEffect(() => {
    if (existing && !loaded.current) {
      loaded.current = true
      setName(existing.name)
      setColor(existing.color)
      // Only members who are still active: a removed member (or one missing after a restore) must not be sent back with the save.
      setMemberIds(existing.memberIds.filter((m) => members.some((a) => a.id === m)))
    }
  }, [existing, members])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      abort.current?.abort()
    }
  }, [])

  const chosenColor = color ?? nextFreeColor(subs.map((s) => s.color))
  const toggleMember = (memberId: string) => setMemberIds((cur) => (cur.includes(memberId) ? cur.filter((m) => m !== memberId) : [...cur, memberId]))

  const subscribe = useCallback(async () => {
    if (saving) return
    if (!(await requireAdminAccess('Subscribe to a calendar'))) return
    setSaving(true)
    setError(null)
    abort.current = new AbortController()
    try {
      const result = await subscribeToCalendar(
        { url, name, color: chosenColor, memberIds, existingUrls: subs.map((s) => s.url) },
        abort.current.signal
      )
      if (!result.ok) setError(result.message)
      else goBack()
    } finally {
      setSaving(false)
    }
  }, [saving, url, name, chosenColor, memberIds, subs, goBack])

  const save = useCallback(async () => {
    if (!existing || saving) return
    if (!(await requireAdminAccess('Change a calendar'))) return
    setSaving(true)
    setError(null)
    try {
      // An empty name falls back to the address's host, as a new subscription falls back to the calendar's own name or its host.
      const finalName = name.trim() === '' ? feedHost(existing.url) : name
      await (await getRepos()).icsSubscriptions.update(existing.id, { name: finalName, color: chosenColor, memberIds })
      goBack()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.')
    } finally {
      setSaving(false)
    }
  }, [existing, saving, name, chosenColor, memberIds, goBack])

  const remove = useCallback(async () => {
    if (!existing) return
    if (deleteFlowReducer(del, 'confirm').remove === false) return
    if (!(await requireAdminAccess('Remove a calendar'))) return
    try {
      await (await getRepos()).icsSubscriptions.remove(existing.id)
      goBack()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove.')
    }
  }, [existing, del, goBack])

  const refreshNow = useCallback(async () => {
    if (!existing) return
    setSaving(true)
    try {
      await getIcsRefresher().refresh(existing.id)
    } finally {
      setSaving(false)
    }
  }, [existing])

  if (!allowed) return <View style={styles.container} />
  if (id && !existing) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color={accent} />
      </View>
    )
  }

  const colorChips = (
    <View style={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel="Calendar colour">
      {EVENT_COLOR_OPTIONS.map((o) => {
        const selected = o.value.toUpperCase() === chosenColor.toUpperCase()
        return (
          <TouchableOpacity
            key={o.value}
            style={[styles.swatch, { backgroundColor: o.value }, selected && styles.swatchSelected]}
            onPress={() => setColor(o.value)}
            accessibilityRole="radio"
            accessibilityLabel={o.name}
            accessibilityState={{ selected }}
          >
            {selected ? <Text style={[styles.swatchTick, { color: colors.textOnAccent }]}>✓</Text> : null}
          </TouchableOpacity>
        )
      })}
    </View>
  )

  const memberChips = (
    <View style={styles.chipRow}>
      {members.map((m) => {
        const selected = memberIds.includes(m.id)
        return (
          <TouchableOpacity
            key={m.id}
            style={[styles.chip, selected && { backgroundColor: accent }]}
            onPress={() => toggleMember(m.id)}
            accessibilityRole="checkbox"
            accessibilityLabel={m.name}
            accessibilityState={{ checked: selected }}
          >
            <Text style={[styles.chipText, selected && { color: colors.textOnAccent }]}>{m.name}</Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )

  const state = existing ? describeUpdateState(existing, new Date()) : null

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]} keyboardShouldPersistTaps="handled">
      {existing ? (
        <View style={styles.card}>
          <Text style={styles.label}>Address</Text>
          <Text style={styles.value} selectable={revealed} accessibilityLabel={revealed ? 'Calendar address' : `Calendar address, hidden. Host ${feedHost(existing.url)}`}>
            {revealed ? existing.url : maskFeedUrl(existing.url)}
          </Text>
          <TouchableOpacity
            style={styles.link}
            onPress={() => setRevealed((r) => !r)}
            accessibilityRole="button"
            accessibilityLabel={revealed ? 'Hide address' : 'Show address'}
          >
            <Text style={[styles.linkText, { color: accent }]}>{revealed ? 'Hide address' : 'Show address'}</Text>
          </TouchableOpacity>
          <Text style={styles.hint}>{SECRET_ADDRESS_WARNING}</Text>
          {state ? <Text style={[styles.hint, state.kind === 'error' && styles.errorText]}>{state.text}</Text> : null}
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.label}>Calendar address</Text>
          <TextInput
            style={styles.input}
            value={url}
            onChangeText={setUrl}
            placeholder="https:// or webcal://"
            placeholderTextColor={colors.placeholder}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            textContentType="URL"
            accessibilityLabel="Calendar address"
            accessibilityHint="Paste the iCal address of the calendar"
          />
          <Text style={styles.warning}>{SECRET_ADDRESS_WARNING}</Text>
          <Text style={styles.hint}>{FEED_HELP.google}</Text>
          <Text style={styles.hint}>{FEED_HELP.icloud}</Text>
          <Text style={styles.hint}>{FEED_HELP.others}</Text>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.label}>Name (optional)</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          maxLength={MAX_NAME_CHARS}
          placeholder="Uses the calendar's own name"
          placeholderTextColor={colors.placeholder}
          accessibilityLabel="Calendar name"
        />
        <Text style={[styles.label, styles.spaced]}>Colour</Text>
        {colorChips}
        <Text style={[styles.label, styles.spaced]}>Who is it for?</Text>
        {memberChips}
        <Text style={styles.hint}>{memberIds.length === 0 ? 'Nobody chosen: it shows as Family, under every member filter.' : 'It shows under the filters of the chosen members.'}</Text>
      </View>

      {error ? (
        <Text style={styles.errorText} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}

      {existing ? (
        <>
          <TouchableOpacity style={[styles.primary, { backgroundColor: accent }]} onPress={() => void save()} disabled={saving} accessibilityRole="button" accessibilityLabel="Save changes">
            {saving ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={[styles.primaryText, { color: colors.textOnAccent }]}>Save changes</Text>}
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondary} onPress={() => void refreshNow()} disabled={saving || !existing.enabled} accessibilityRole="button" accessibilityLabel="Refresh now">
            <Text style={[styles.linkText, { color: accent }]}>Refresh now</Text>
          </TouchableOpacity>

          {del === 'idle' ? (
            <TouchableOpacity style={styles.secondary} onPress={() => dispatchDelete('ask')} accessibilityRole="button" accessibilityLabel={`Remove ${existing.name}`}>
              <Text style={styles.dangerText}>Remove this calendar</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.confirm} accessibilityRole="alert">
              <Text style={styles.confirmText}>Remove {existing.name}? Its events leave the calendar and the saved copy on this device is deleted.</Text>
              <View style={styles.confirmRow}>
                <TouchableOpacity style={styles.keep} onPress={() => dispatchDelete('keep')} accessibilityRole="button" accessibilityLabel="Keep calendar">
                  <Text style={[styles.linkText, { color: accent }]}>Keep</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.danger} onPress={() => void remove()} accessibilityRole="button" accessibilityLabel="Remove calendar">
                  <Text style={styles.dangerButtonText}>Remove calendar</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </>
      ) : (
        <TouchableOpacity
          style={[styles.primary, { backgroundColor: accent }, saving && styles.busy]}
          onPress={() => void subscribe()}
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel="Subscribe"
          accessibilityState={{ disabled: saving, busy: saving }}
        >
          {saving ? <ActivityIndicator color={colors.textOnAccent} /> : <Text style={[styles.primaryText, { color: colors.textOnAccent }]}>Subscribe</Text>}
        </TouchableOpacity>
      )}
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { alignItems: 'center', justifyContent: 'center' },
    content: { paddingVertical: 20, paddingBottom: 48 },
    card: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, marginBottom: 16 },
    label: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, marginBottom: 6, textTransform: 'uppercase' },
    spaced: { marginTop: 16 },
    value: { fontSize: 15, color: colors.textPrimary },
    input: {
      minHeight: 44,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      fontSize: 16,
      color: colors.textPrimary,
      backgroundColor: colors.background,
    },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 8, lineHeight: 18 },
    warning: { fontSize: 13, fontWeight: '600', color: colors.textPrimary, marginTop: 8 },
    link: { minHeight: 44, justifyContent: 'center' },
    linkText: { fontSize: 15, fontWeight: '600' },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, backgroundColor: colors.surfaceSecondary, minHeight: 44, justifyContent: 'center' },
    chipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    swatch: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.surface },
    swatchSelected: { borderColor: colors.textPrimary },
    swatchTick: { fontSize: 18, fontWeight: '700' },
    primary: { minHeight: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginBottom: 8 },
    primaryText: { fontSize: 16, fontWeight: '600' },
    busy: { opacity: 0.7 },
    secondary: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    errorText: { color: colors.dangerText, fontSize: 14, marginBottom: 12 },
    dangerText: { color: colors.dangerText, fontSize: 15, fontWeight: '600' },
    confirm: { backgroundColor: colors.dangerLight, borderRadius: 12, padding: 16, marginTop: 8 },
    confirmText: { fontSize: 14, color: colors.textPrimary, lineHeight: 20 },
    confirmRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 12 },
    keep: { minHeight: 44, minWidth: 64, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
    danger: { minHeight: 44, backgroundColor: colors.danger, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    dangerButtonText: { color: colors.textOnDanger, fontSize: 15, fontWeight: '600' },
  })
