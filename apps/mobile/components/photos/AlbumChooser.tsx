import React, { useMemo } from 'react'
import { FlatList, Modal, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { usePresented } from '../../hooks/usePresented'
import type { AlbumSummary } from '../../lib/db/repos/types'
import { photoCountLabel } from '../../lib/photo-albums'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

interface ChooserRow {
  id: string | null
  title: string
  subtitle: string
}

interface AlbumChooserListProps {
  albums: readonly AlbumSummary[]
  /** The album the photos are in now; left out of the list. */
  currentAlbumId?: string | null
  onChoose: (albumId: string | null) => void
  /** Text colours for use on a dark surface (the viewer). */
  onDark?: boolean
}

/** Rows: "No album" (stays in All photos), then every other album. Plain content, so it can sit in a sheet or inside the viewer's Modal. */
export function AlbumChooserList({ albums, currentAlbumId, onChoose, onDark }: AlbumChooserListProps) {
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const rows = useMemo<ChooserRow[]>(() => {
    const out: ChooserRow[] = []
    if (currentAlbumId) out.push({ id: null, title: 'No album', subtitle: 'Only in All photos' })
    for (const a of albums) {
      if (a.id !== currentAlbumId) out.push({ id: a.id, title: a.title, subtitle: photoCountLabel(a.mediaCount) })
    }
    return out
  }, [albums, currentAlbumId])
  const text = onDark ? colors.white : colors.textPrimary
  const sub = onDark ? colors.white : colors.textSecondary

  if (rows.length === 0) {
    return <Text style={[styles.empty, { color: sub }]}>Create an album first, then move photos into it.</Text>
  }
  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.id ?? 'none'}
      renderItem={({ item }) => (
        <TouchableOpacity
          style={styles.row}
          onPress={() => onChoose(item.id)}
          accessibilityRole="button"
          accessibilityLabel={`${item.title}, ${item.subtitle}`}
        >
          <Ionicons name={item.id ? 'albums-outline' : 'remove-circle-outline'} size={22} color={text} />
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: text }]}>{item.title}</Text>
            <Text style={[styles.rowSub, { color: sub }]}>{item.subtitle}</Text>
          </View>
        </TouchableOpacity>
      )}
    />
  )
}

interface AlbumChooserSheetProps extends Omit<AlbumChooserListProps, 'onDark'> {
  visible: boolean
  title?: string
  onClose: () => void
}

/** "Move to album" as a sheet. */
export function AlbumChooserSheet({ visible, title = 'Move to album', onClose, ...list }: AlbumChooserSheetProps) {
  const modalVisible = usePresented(visible)
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  return (
    <Modal visible={modalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.header}>
          <View style={styles.headerSide} />
          <Text style={styles.headerTitle} accessibilityRole="header">
            {title}
          </Text>
          <TouchableOpacity style={[styles.headerSide, styles.headerRight]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Cancel">
            <Text style={[styles.cancel, { color: accent }]}>Cancel</Text>
          </TouchableOpacity>
        </View>
        <AlbumChooserList {...list} />
      </View>
    </Modal>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    sheet: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 56,
      paddingHorizontal: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      backgroundColor: colors.surface,
    },
    headerSide: { width: 80, minHeight: MIN_TAP_TARGET, justifyContent: 'center' },
    headerRight: { alignItems: 'flex-end' },
    headerTitle: { flex: 1, textAlign: 'center', color: colors.textPrimary, fontSize: 17, fontWeight: '600' },
    cancel: { fontSize: 17 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, paddingHorizontal: 20, paddingVertical: 8 },
    rowText: { flex: 1 },
    rowTitle: { fontSize: 17, fontWeight: '500' },
    rowSub: { fontSize: 13, marginTop: 2 },
    empty: { padding: 24, fontSize: 15, textAlign: 'center' },
  })
