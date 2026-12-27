import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState, Linking, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../ui/Text'
import { Image } from 'expo-image'
import { Ionicons } from '@expo/vector-icons'
import {
  MAX_LIBRARY_ALBUMS,
  SELECTED_PHOTOS_ID,
  SELECTED_PHOTOS_REF,
  albumTitle,
  applyPickerSelection,
  itemCountLabel,
  matchAlbum,
  pickerAlbums,
  pickerSelectionSize,
  type LibraryAlbum,
  type LibraryAlbumRef,
} from '../../lib/photos-library/albums'
import { libraryPort, type AlbumPeek, type LibraryPort } from '../../lib/photos-library/native'
import { describeLibraryAccess, getLibraryAccess, requestLibraryAccess, type LibraryAccess } from '../../lib/photos-library/permission'
import { isForegroundTransition } from '../../lib/external-calendar/refresh'
import { useAppTheme, type Palette } from '../../theme'

interface Props {
  /** The library albums chosen now (settings.libraryAlbums). */
  chosen: readonly LibraryAlbumRef[]
  /** Save the new list (the screen checks the PIN and goes back). */
  onSave: (refs: LibraryAlbumRef[]) => void | Promise<void>
  onCancel: () => void
  /** The Photos library (a fake in tests). */
  port?: LibraryPort
}

/** Shown when the list is full (MAX_LIBRARY_ALBUMS). */
export const ALBUM_LIMIT_NOTE = `At most ${MAX_LIBRARY_ALBUMS} albums can be chosen. Untick one to choose another.`

/** Shown on every state: the choice is this device's own. */
export const DEVICE_ONLY_NOTE = 'Albums are chosen on each device from its own Photos library. They are not shared with other devices, and nothing is uploaded.'

const COVER = 56

/** Covers are read one at a time and shown in batches, so a long list does not start a burst of requests or re-renders. */
const COVER_BATCH = 8

/** The PhotoKit id to peek for a row: the Selected photos stand-in is every item the app may see. */
const peekId = (album: LibraryAlbum): string | null => (album.id === SELECTED_PHOTOS_ID ? null : album.id)

/**
 * The Photos library album picker (docs/specs/photos-library-albums.md): the
 * albums of this device's Photos library with a cover, a count and a tick each.
 *
 * Opening it is the only time OpenSlate asks for access to Photos: when access
 * was never asked for, iOS's prompt appears as the picker opens (the person
 * tapped Add albums to get here), over the text that says what it is for. The
 * screensaver never asks. Then, by state:
 *  - full access: every album (folders included, smart albums with items), ticked when chosen;
 *  - Selected Photos: iOS lists no albums, so the selected photos are one album, with
 *    Manage selection (the system sheet) and a way to Settings for full access;
 *  - denied or restricted: a way to Settings, and nothing to choose.
 * Covers are thumbnails decoded at their small size (expo-image through PhotoKit), not cached on disk.
 */
export function LibraryAlbumPicker({ chosen, onSave, onCancel, port = libraryPort }: Props) {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const [access, setAccess] = useState<LibraryAccess | null>(null)
  const [albums, setAlbums] = useState<LibraryAlbum[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [ticked, setTicked] = useState<Set<string> | null>(null)
  const [peeks, setPeeks] = useState<Record<string, AlbumPeek>>({})
  // Bumped when the selected photos change (Manage selection), so the stand-in row reads its cover and count again.
  const [selectionVersion, setSelectionVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  const asked = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const ask = useCallback(async () => {
    asked.current = true
    setBusy(true)
    try {
      const next = await requestLibraryAccess(port)
      if (alive.current) setAccess(next)
    } finally {
      if (alive.current) setBusy(false)
    }
  }, [port])

  const readAccess = useCallback(async () => {
    const next = await getLibraryAccess(port)
    if (!alive.current) return
    setAccess(next)
    // Never asked: the prompt comes with opening the picker, once.
    if (next === 'undetermined' && !asked.current) void ask()
  }, [port, ask])

  // The state now, and again on return from Settings.
  useEffect(() => {
    void readAccess()
    let previous = AppState.currentState
    const sub = AppState.addEventListener('change', (next) => {
      if (isForegroundTransition(previous, next)) void readAccess()
      previous = next
    })
    return () => sub.remove()
  }, [readAccess])

  // With Selected Photos access, Manage selection changes the photos without leaving the app: listen for it while that shows.
  useEffect(() => {
    if (access !== 'limited') return
    let sub: { remove: () => void } | null = null
    try {
      sub = port.watch(() => {
        if (alive.current) setSelectionVersion((v) => v + 1)
      })
    } catch {
      sub = null
    }
    return () => sub?.remove()
  }, [access, port])

  // The albums this state offers: every album with full access, the Selected photos stand-in with Selected Photos access.
  useEffect(() => {
    if (access === 'limited') {
      setAlbums([{ ...SELECTED_PHOTOS_REF, count: 0, folder: null }])
      setLoadFailed(false)
      return
    }
    if (access !== 'full') {
      setAlbums(null)
      return
    }
    let cancelled = false
    port
      .getAlbums()
      .then((list) => {
        if (cancelled || !alive.current) return
        setAlbums(pickerAlbums(list))
        setLoadFailed(false)
      })
      .catch(() => {
        if (cancelled || !alive.current) return
        setAlbums([])
        setLoadFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [access, port])

  // What is ticked starts as what is chosen (found by id, or by title and type), once per list.
  useEffect(() => {
    if (!albums) return
    setTicked((prev) => {
      const next = new Set<string>()
      for (const r of chosen) {
        const a = matchAlbum(r, albums)
        if (a) next.add(a.id)
      }
      // Keep what the person already ticked on this screen (the list was read again on return from Settings).
      if (prev) for (const id of prev) if (albums.some((a) => a.id === id)) next.add(id)
      return next
    })
    // `chosen` is read when a list arrives; a later change of it comes back through a new list.
  }, [albums])

  // Covers and counts, one album at a time.
  useEffect(() => {
    if ((access !== 'full' && access !== 'limited') || !albums || albums.length === 0) return
    let cancelled = false
    void (async () => {
      let batch: Record<string, AlbumPeek> = {}
      const flush = () => {
        if (cancelled || !alive.current || Object.keys(batch).length === 0) return
        const add = batch
        batch = {}
        setPeeks((p) => ({ ...p, ...add }))
      }
      for (const a of albums) {
        if (cancelled) return
        try {
          batch[a.id] = await port.peek(peekId(a))
        } catch {
          // No cover and the listed count: the row still shows and can be ticked.
        }
        if (Object.keys(batch).length >= COVER_BATCH) flush()
      }
      flush()
    })()
    return () => {
      cancelled = true
    }
  }, [access, albums, port, selectionVersion])

  const full = albums !== null && ticked !== null && pickerSelectionSize(chosen, albums, ticked) >= MAX_LIBRARY_ALBUMS
  const toggle = (id: string) =>
    setTicked((prev) => {
      const next = new Set(prev ?? [])
      if (next.has(id)) next.delete(id)
      // The list holds at most MAX_LIBRARY_ALBUMS: a new tick past that is refused (the note says why).
      else if (albums && pickerSelectionSize(chosen, albums, next) < MAX_LIBRARY_ALBUMS) next.add(id)
      return next
    })

  const openSettings = () => {
    void Linking.openSettings().catch(() => {})
  }
  const manageSelection = () => {
    void port.presentPermissionsPicker().catch(() => {})
  }
  const save = async () => {
    if (!albums || !ticked) return
    setBusy(true)
    try {
      await onSave(applyPickerSelection(chosen, albums, ticked))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  if (access === null) return <View style={styles.container} testID="library-picker-loading" />
  const copy = describeLibraryAccess(access)
  const canChoose = (access === 'full' || access === 'limited') && albums !== null && ticked !== null && !loadFailed

  const button = (label: string, onPress: () => void, testID: string, primary = false, hint?: string) => (
    <TouchableOpacity
      style={[styles.button, primary ? { backgroundColor: accent } : styles.secondary]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: busy }}
      testID={testID}
    >
      <Text style={[styles.buttonText, { color: primary ? colors.textOnAccent : accent }]}>{label}</Text>
    </TouchableOpacity>
  )

  const row = (a: LibraryAlbum) => {
    const on = ticked?.has(a.id) ?? false
    const title = albumTitle(a.title)
    const peek = peeks[a.id]
    const count = peek ? peek.count : a.count
    const details =
      a.id === SELECTED_PHOTOS_ID
        ? [peek ? itemCountLabel(peek.count) : null, 'The photos you selected for OpenSlate'].filter(Boolean).join(' · ')
        : [a.folder, itemCountLabel(count), a.type === 'smart' ? 'Smart album' : null].filter(Boolean).join(' · ')
    const cover = peek?.coverUri ?? null
    return (
      <TouchableOpacity
        key={a.id}
        style={styles.albumRow}
        onPress={() => toggle(a.id)}
        disabled={busy}
        accessibilityRole="checkbox"
        accessibilityLabel={`${title}, ${details}`}
        accessibilityState={{ checked: on, disabled: busy }}
        testID={`library-album-${a.id}`}
      >
        <View style={styles.cover}>
          {cover ? (
            <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="none" recyclingKey={`cover-${a.id}`} accessible={false} />
          ) : (
            <Ionicons name="images-outline" size={24} color={colors.textSecondary} />
          )}
        </View>
        <View style={styles.rowText}>
          <Text style={styles.label} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.hint} numberOfLines={1}>
            {details}
          </Text>
        </View>
        <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={on ? accent : colors.textSecondary} />
      </TouchableOpacity>
    )
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} testID={`library-picker-${access}`}>
      <View style={styles.section}>
        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.body}>{copy.body}</Text>
        {access === 'undetermined' && button('Continue', () => void ask(), 'library-ask', true, 'iOS asks whether OpenSlate may see your photos')}
        {access === 'denied' && button('Open Settings', openSettings, 'library-open-settings', true)}
        {access === 'limited' && (
          <View style={styles.actions}>
            {button('Manage selection', manageSelection, 'library-manage', false, 'Choose which photos OpenSlate may see')}
            {button('Allow Full Access in Settings', openSettings, 'library-full-access', false)}
          </View>
        )}
        <Text style={styles.hint}>{DEVICE_ONLY_NOTE}</Text>
      </View>

      {(access === 'full' || access === 'limited') && (
        <View style={styles.section} testID="library-album-list">
          {albums === null ? (
            <Text style={styles.hint}>Reading your albums…</Text>
          ) : loadFailed ? (
            <Text style={styles.hint}>The albums could not be read. Try again later.</Text>
          ) : albums.length === 0 ? (
            <Text style={styles.hint}>There are no albums in Photos on this device yet.</Text>
          ) : (
            albums.map(row)
          )}
          {full && (
            <Text style={styles.hint} testID="library-album-limit">
              {ALBUM_LIMIT_NOTE}
            </Text>
          )}
        </View>
      )}

      <View style={styles.actions}>
        {canChoose && button('Save', () => void save(), 'library-save', true)}
        {button('Cancel', onCancel, 'library-cancel')}
      </View>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 40 },
    section: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, marginBottom: 16 },
    title: { fontSize: 17, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
    body: { fontSize: 15, color: colors.textPrimary, marginBottom: 12 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
    rowText: { flex: 1 },
    albumRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 4 },
    cover: {
      width: COVER,
      height: COVER,
      borderRadius: 8,
      overflow: 'hidden',
      backgroundColor: colors.surfaceSecondary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    actions: { gap: 8, marginBottom: 8 },
    button: { minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 8 },
    secondary: { backgroundColor: colors.surfaceSecondary },
    buttonText: { fontSize: 16, fontWeight: '700' },
  })
