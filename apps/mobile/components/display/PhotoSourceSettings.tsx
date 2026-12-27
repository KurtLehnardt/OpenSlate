import React, { useEffect, useMemo, useState } from 'react'
import { AppState, Platform, StyleSheet, Switch, TouchableOpacity, View } from 'react-native'
import { Text } from '../ui/Text'
import { useAlbumsQuery } from '../../hooks/queries/usePhotosQuery'
import { photoCountLabel } from '../../lib/photo-albums'
import { SELECTED_PHOTOS_ID, albumKindLabel, albumTitle, withoutAlbum } from '../../lib/photos-library/albums'
import { libraryPort, type LibraryPort } from '../../lib/photos-library/native'
import { getLibraryAccess, type LibraryAccess } from '../../lib/photos-library/permission'
import { isForegroundTransition } from '../../lib/external-calendar/refresh'
import { useReduceMotion } from '../../hooks/useReduceMotion'
import {
  INTERVAL_SECONDS_OPTIONS,
  PHOTO_MOTIONS,
  PHOTO_TRANSITIONS,
  type AlbumMode,
  type PhotoMotion,
  type PhotoTransition,
  type ScreensaverSettings,
} from '../../lib/screensaver/settings'
import { useAppTheme, type Palette } from '../../theme'

interface Props {
  settings: ScreensaverSettings
  /** Saves a patch (the screen's admin-checked change). */
  change: (patch: Partial<ScreensaverSettings>) => void
  disabled?: boolean
  /** Opens the Photos library album picker (app/settings/screensaver-albums). */
  onAddAlbums?: () => void
  /** The Photos library (a fake in tests); read only for its access state, and only when library albums are chosen. */
  port?: LibraryPort
}

const MODE_LABELS: Record<AlbumMode, string> = { marked: 'Albums marked for the screensaver', chosen: 'Choose albums' }
const MODES: AlbumMode[] = ['marked', 'chosen']

const MOTION_LABELS: Record<PhotoMotion, string> = { none: 'None', 'slow-zoom': 'Slow zoom', 'ken-burns': 'Ken Burns' }
const MOTION_HINTS: Record<PhotoMotion, string> = {
  none: 'Photos stay still',
  'slow-zoom': 'Each photo zooms in slowly while it shows',
  'ken-burns': 'Each photo drifts and zooms slowly, in a different direction each time',
}
const TRANSITION_LABELS: Record<PhotoTransition, string> = { crossfade: 'Crossfade', cut: 'Cut' }
const TRANSITION_HINTS: Record<PhotoTransition, string> = {
  crossfade: 'The next photo fades in over the last one',
  cut: 'The next photo replaces the last one at once',
}

/** Under the Photos library heading: what it is, and that it is this device's own choice. */
export const LIBRARY_HINT =
  'Show albums straight from the Photos app, including photos and videos in iCloud Photos. Nothing is imported or copied: ' +
  'the albums are read on this device each time the screensaver starts, so new photos in them show up by themselves. ' +
  'Each device chooses its own albums; the choice is not shared with other devices.'
export const LIBRARY_VIDEO_HINT =
  'Videos from Photos longer than 2 minutes, and slow-motion, Cinematic and spatial videos, are not shown. If access to Photos is turned off in iOS Settings, these albums are skipped.'
export const IMPORTED_HINT = 'Copies kept in OpenSlate, added on the Photos screen. They play together with the albums from Photos.'

/** Chosen albums that do not play in the current Photos access state (the access is read, never asked for, here). */
export const LIMITED_ACCESS_HINT =
  'Photos access is set to Selected Photos, so only Selected photos can play; the other albums are skipped until you allow Full Access in iOS Settings.'
export const NO_ACCESS_HINT = 'Access to Photos is off, so these albums are skipped. Add albums… shows how to turn it on.'

/** The access state, read (never asked for) while `active`, and again on return to the foreground (from iOS Settings). */
function useLibraryAccessState(active: boolean, port: LibraryPort): LibraryAccess | null {
  const [access, setAccess] = useState<LibraryAccess | null>(null)
  useEffect(() => {
    if (!active) {
      setAccess(null)
      return
    }
    let alive = true
    const read = () => {
      void getLibraryAccess(port).then((a) => {
        if (alive) setAccess(a)
      })
    }
    read()
    let previous = AppState.currentState
    const sub = AppState.addEventListener('change', (next) => {
      if (isForegroundTransition(previous, next)) read()
      previous = next
    })
    return () => {
      alive = false
      sub.remove()
    }
  }, [active, port])
  return access
}

/** Under the motion and transition choices: what Reduce Motion does to them. */
export const REDUCE_MOTION_HINT = 'With Reduce Motion on in iOS Settings, photos do not move and every change is a cut, whatever is chosen here.'
export const REDUCE_MOTION_ON_NOTE = 'Reduce Motion is on, so photos are not moving and changes are cuts.'

/**
 * The photo slideshow options of the screensaver settings (#178): which
 * albums, how long each photo stays, shuffle and captions. Rendered by
 * app/settings/screensaver.tsx when the source is Photos.
 *
 * Albums from the Photos library come first (docs/specs/photos-library-albums.md):
 * read in place, chosen with Add albums (the picker screen) and removed here.
 * The imported albums follow, as before: "Use for screensaver" is the switch on
 * each album (albums.is_screensaver).
 */
export function PhotoSourceSettings({ settings, change, disabled = false, onAddAlbums, port = libraryPort }: Props) {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { albums } = useAlbumsQuery()
  const reduceMotion = useReduceMotion()

  const chip = (label: string, selected: boolean, onPress: () => void, key: string, role: 'radio' | 'checkbox' = 'radio', hint?: string) => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, selected && { backgroundColor: accent }]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected, checked: selected, disabled }}
    >
      <Text style={[styles.chipText, selected && { color: colors.textOnAccent }]}>{label}</Text>
    </TouchableOpacity>
  )

  const toggleAlbum = (id: string) => {
    const has = settings.albumIds.includes(id)
    change({ albumIds: has ? settings.albumIds.filter((x) => x !== id) : [...settings.albumIds, id] })
  }

  const markedCount = albums.filter((a) => a.is_screensaver).length
  const chosenCount = albums.filter((a) => settings.albumIds.includes(a.id)).length
  const importedEmpty = settings.albumMode === 'marked' ? markedCount === 0 : chosenCount === 0
  // Albums from Photos are iOS only (PhotoKit and iCloud Photos; Android declares no media permission).
  const libraryOffered = Platform.OS === 'ios'
  const library = libraryOffered ? settings.libraryAlbums : []
  const empty = importedEmpty && library.length === 0
  const access = useLibraryAccessState(library.length > 0, port)
  const accessHint =
    access === 'limited' && library.some((r) => r.id !== SELECTED_PHOTOS_ID)
      ? LIMITED_ACCESS_HINT
      : access === 'denied' || access === 'undetermined'
        ? NO_ACCESS_HINT
        : null

  return (
    <View>
      {libraryOffered && (
        <View testID="library-section">
          <Text style={[styles.title, styles.spaced]}>Albums from Photos</Text>
          <Text style={styles.hint}>{LIBRARY_HINT}</Text>
          {library.length === 0 ? (
            <Text style={styles.hint}>No albums from Photos yet.</Text>
          ) : (
            <View style={styles.gap} testID="library-albums">
              {library.map((ref) => {
                const title = albumTitle(ref.title)
                return (
                  <View key={ref.id} style={styles.row}>
                    <View style={styles.rowText}>
                      <Text style={styles.label} numberOfLines={1}>
                        {title}
                      </Text>
                      <Text style={styles.hint}>{albumKindLabel(ref)}</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.textButton}
                      onPress={() => change({ libraryAlbums: withoutAlbum(library, ref.id) })}
                      disabled={disabled}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${title}`}
                      accessibilityHint="The screensaver stops showing this album. Nothing is deleted from Photos."
                      accessibilityState={{ disabled }}
                    >
                      <Text style={[styles.textButtonText, { color: accent }]}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                )
              })}
            </View>
          )}
          {accessHint && (
            <Text style={styles.hint} testID="library-access-hint">
              {accessHint}
            </Text>
          )}
          <TouchableOpacity
            style={[styles.button, styles.gap, { backgroundColor: accent }]}
            onPress={onAddAlbums}
            disabled={disabled || !onAddAlbums}
            accessibilityRole="button"
            accessibilityLabel="Add albums from Photos"
            accessibilityHint="Lists the albums in the Photos app on this device"
            accessibilityState={{ disabled: disabled || !onAddAlbums }}
          >
            <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>Add albums…</Text>
          </TouchableOpacity>
          <Text style={styles.hint}>{LIBRARY_VIDEO_HINT}</Text>
        </View>
      )}

      <Text style={[styles.title, styles.spaced]}>{libraryOffered ? 'Imported albums' : 'Photos from'}</Text>
      {libraryOffered && <Text style={[styles.hint, styles.below]}>{IMPORTED_HINT}</Text>}
      <View style={styles.chipRow} accessibilityRole="radiogroup">
        {MODES.map((m) => chip(MODE_LABELS[m], settings.albumMode === m, () => change({ albumMode: m }), m))}
      </View>
      {settings.albumMode === 'chosen' &&
        (albums.length === 0 ? (
          <Text style={styles.hint}>There are no imported albums yet. Create one on the Photos screen of OpenSlate.</Text>
        ) : (
          <View style={[styles.chipRow, styles.gap]}>
            {albums.map((a) =>
              chip(`${a.title} (${photoCountLabel(a.mediaCount)})`, settings.albumIds.includes(a.id), () => toggleAlbum(a.id), a.id, 'checkbox')
            )}
          </View>
        ))}
      {settings.albumMode === 'marked' && (
        <Text style={styles.hint}>
          {markedCount === 0
            ? 'No imported album is marked yet. Turn on Use for screensaver on an album on the Photos screen.'
            : `${markedCount} ${markedCount === 1 ? 'album is' : 'albums are'} marked on the Photos screen.`}
        </Text>
      )}
      {empty && <Text style={styles.hint}>With no photos or videos to show, the screensaver shows the clock alone.</Text>}

      <Text style={[styles.title, styles.spaced]}>Show each photo for</Text>
      <View style={styles.chipRow} accessibilityRole="radiogroup">
        {INTERVAL_SECONDS_OPTIONS.map((s) => chip(`${s} sec`, settings.intervalSeconds === s, () => change({ intervalSeconds: s }), `i${s}`))}
      </View>
      <Text style={styles.hint}>
        Videos in the albums play muted, and stay until they end or this time has passed, whichever is longer. Tap the speaker button to hear one.
        With Reduce Motion on, photos stay twice as long and change without a fade, and videos show their first frame without playing.
      </Text>

      <Text style={[styles.title, styles.spaced]}>Photo motion</Text>
      <View style={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel="Photo motion">
        {PHOTO_MOTIONS.map((m) => chip(MOTION_LABELS[m], settings.photoMotion === m, () => change({ photoMotion: m }), `m-${m}`, 'radio', MOTION_HINTS[m]))}
      </View>
      <Text style={[styles.title, styles.spaced]}>Transition</Text>
      <View style={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel="Transition">
        {PHOTO_TRANSITIONS.map((t) =>
          chip(TRANSITION_LABELS[t], settings.photoTransition === t, () => change({ photoTransition: t }), `t-${t}`, 'radio', TRANSITION_HINTS[t])
        )}
      </View>
      <Text style={styles.hint}>{`Videos do not move. ${REDUCE_MOTION_HINT}`}</Text>
      {reduceMotion && <Text style={styles.hint}>{REDUCE_MOTION_ON_NOTE}</Text>}

      <View style={[styles.row, styles.spaced]}>
        <Text style={styles.label}>Shuffle</Text>
        <Switch value={settings.shuffle} onValueChange={(shuffle) => change({ shuffle })} disabled={disabled} accessibilityLabel="Shuffle photos" />
      </View>
      <View style={styles.row}>
        <View style={styles.rowText}>
          <Text style={styles.label}>Play videos muted</Text>
          <Text style={styles.hint}>Each video starts without sound. The speaker button on a video turns sound on until the screensaver closes.</Text>
        </View>
        <Switch
          value={settings.videosMuted}
          onValueChange={(videosMuted) => change({ videosMuted })}
          disabled={disabled}
          accessibilityLabel="Play videos muted"
        />
      </View>
      <Text style={styles.hint}>Swipe left or right on the screensaver to see the next or previous photo or video. A tap closes it.</Text>
      <View style={styles.row}>
        <Text style={styles.label}>Show captions</Text>
        <Switch
          value={settings.showCaption}
          onValueChange={(showCaption) => change({ showCaption })}
          disabled={disabled}
          accessibilityLabel="Show captions"
        />
      </View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    title: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 12 },
    spaced: { marginTop: 20 },
    gap: { marginTop: 12 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    rowText: { flex: 1 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, gap: 12 },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 20,
      backgroundColor: colors.surfaceSecondary,
      minHeight: 44,
      justifyContent: 'center',
    },
    chipText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    below: { marginTop: 0, marginBottom: 12 },
    button: { minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    buttonText: { fontSize: 16, fontWeight: '700' },
    textButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 8 },
    textButtonText: { fontSize: 15, fontWeight: '600' },
  })
