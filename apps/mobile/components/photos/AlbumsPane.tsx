import React, { useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useLayoutWidth } from '../../hooks/useLayoutWidth'
import { usePhotoImport } from '../../hooks/usePhotoImport'
import { ALL_PHOTOS, useAlbumsQuery, useMediaQuery } from '../../hooks/queries/usePhotosQuery'
import { getRepos } from '../../lib/db/client'
import { albumGridLayout, photoCountLabel } from '../../lib/photo-albums'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'
import { AlbumNameModal } from './AlbumNameModal'
import { ImportProgressBar } from './ImportProgressBar'
import { PhotoThumb } from './PhotoThumb'
import { PhotosNotes } from './PhotosNotes'

interface CardItem {
  id: string
  title: string
  count: number
  coverFile: string | null
  screensaver: boolean
}

interface AlbumsPaneProps {
  /** The album shown in the detail pane (split layout); highlighted. */
  selectedId?: string
  onOpen: (id: string) => void
  /** Show an Add photos button (when no detail pane has one). */
  showAdd?: boolean
}

/** All photos first, then the albums, as cover cards with a count. Create albums here. */
export function AlbumsPane({ selectedId, onOpen, showAdd = false }: AlbumsPaneProps) {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { household } = useHousehold()
  const { albums, loading: albumsLoading } = useAlbumsQuery()
  const { media, loading: mediaLoading } = useMediaQuery(ALL_PHOTOS)
  const importer = usePhotoImport(household?.id)
  const [width, onLayout] = useLayoutWidth()
  const [creating, setCreating] = useState(false)
  const queryClient = useQueryClient()

  const items = useMemo<CardItem[]>(
    () => [
      { id: ALL_PHOTOS, title: 'All photos', count: media.length, coverFile: media[0]?.file_name ?? null, screensaver: false },
      ...albums.map((a) => ({
        id: a.id,
        title: a.title,
        count: a.mediaCount,
        coverFile: a.cover?.file_name ?? null,
        screensaver: a.is_screensaver,
      })),
    ],
    [albums, media]
  )
  const { columns, size } = useMemo(() => albumGridLayout(width - 32), [width])

  const createAlbum = async (title: string) => {
    if (!household) return
    const created = await (await getRepos()).albums.create({ household_id: household.id, title })
    setCreating(false)
    // The new album must be in the list before its pane opens, or the pane would find no album.
    await queryClient.refetchQueries({ queryKey: ['albums'] })
    onOpen(created.id)
  }

  return (
    <View style={styles.root} onLayout={onLayout}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          Albums
        </Text>
        <TouchableOpacity style={styles.button} onPress={() => setCreating(true)} accessibilityRole="button" accessibilityLabel="New album">
          <Ionicons name="albums-outline" size={20} color={accent} />
          <Text style={[styles.buttonText, { color: accent }]}>New album</Text>
        </TouchableOpacity>
        {showAdd ? (
          <TouchableOpacity
            style={[styles.addButton, { backgroundColor: accent }, importer.busy && styles.disabled]}
            onPress={() => void importer.start(null)}
            disabled={importer.busy}
            accessibilityRole="button"
            accessibilityLabel="Add photos"
            accessibilityState={{ disabled: importer.busy, busy: importer.busy }}
          >
            <Ionicons name="add" size={20} color={colors.textOnAccent} />
            <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>Add photos</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {importer.progress ? <ImportProgressBar progress={importer.progress} onCancel={importer.cancel} /> : null}

      {albumsLoading || mediaLoading ? (
        <ActivityIndicator style={styles.loading} color={accent} accessibilityLabel="Loading albums" />
      ) : (
        <FlatList
          key={columns}
          data={items}
          numColumns={columns}
          keyExtractor={(i) => i.id}
          columnWrapperStyle={columns > 1 ? styles.columnWrap : undefined}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.card, { width: size }]}
              onPress={() => onOpen(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${photoCountLabel(item.count)}${item.screensaver ? ', used for the screensaver' : ''}`}
              accessibilityState={{ selected: item.id === selectedId }}
            >
              <View style={[styles.cover, { width: size, height: size }, item.id === selectedId && { borderColor: accent, borderWidth: 3 }]}>
                {item.coverFile ? (
                  <PhotoThumb fileName={item.coverFile} thumbnail style={{ width: size, height: size }} />
                ) : (
                  <Ionicons name="images-outline" size={Math.round(size / 3)} color={colors.textTertiary} />
                )}
              </View>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.cardCount}>
                {photoCountLabel(item.count)}
                {item.screensaver ? '  ·  Screensaver' : ''}
              </Text>
            </TouchableOpacity>
          )}
          ListFooterComponent={<PhotosNotes />}
          contentContainerStyle={styles.listContent}
        />
      )}

      <AlbumNameModal
        visible={creating}
        album={null}
        existingTitles={albums.map((a) => a.title)}
        onSubmit={createAlbum}
        onClose={() => setCreating(false)}
      />
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 16, paddingTop: 12 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
    title: { flex: 1, minWidth: 100, color: colors.textPrimary, fontSize: 24, fontWeight: '700' },
    button: { minHeight: MIN_TAP_TARGET, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
    addButton: { minHeight: MIN_TAP_TARGET, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, borderRadius: 10 },
    buttonText: { fontSize: 16, fontWeight: '600' },
    disabled: { opacity: 0.4 },
    loading: { marginTop: 40 },
    listContent: { paddingBottom: 24 },
    columnWrap: { gap: 12 },
    card: { marginBottom: 16 },
    cover: {
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: colors.surfaceSecondary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardTitle: { color: colors.textPrimary, fontSize: 16, fontWeight: '600', marginTop: 6 },
    cardCount: { color: colors.textSecondary, fontSize: 13, marginTop: 1 },
  })
