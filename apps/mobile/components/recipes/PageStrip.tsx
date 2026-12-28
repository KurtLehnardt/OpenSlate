import React, { useMemo, useState } from 'react'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View, useWindowDimensions } from 'react-native'
import { Image } from 'expo-image'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { Text, useTextSize } from '../ui/Text'
import { MIN_TAP_TARGET, spacing, useAppTheme, type Palette } from '../../theme'
import { isUnreadable, type PhotoPage } from '../../lib/recipe-import/photo-pages'

interface PageStripProps {
  pages: readonly PhotoPage[]
  disabled: boolean
  onRemove: (page: PhotoPage) => void
  /** Offered on a page that could not be read. */
  onReplace: (page: PhotoPage) => void
}

const STATE_TEXT: Record<PhotoPage['state'], string> = {
  waiting: 'Not read yet',
  reading: 'Reading...',
  read: 'Read',
  empty: 'Could not be read',
  error: 'Could not be read',
}

/** The photographed pages of a recipe in order, each with its number and a way to take it out again. */
export function PageStrip({ pages, disabled, onRemove, onReplace }: PageStripProps) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { boxScale } = useTextSize()
  const { fontScale } = useWindowDimensions()
  // Wide enough for the words at a large text size; at most the whole row on a small phone.
  const width = Math.round(132 * Math.min(2, Math.max(1, boxScale, fontScale || 1)))
  return (
    <View style={styles.strip}>
      {pages.map((page, i) => {
        const name = `Page ${i + 1}`
        const state = STATE_TEXT[page.state]
        return (
          <View key={page.id} style={[styles.tile, { width }]}>
            <View accessible accessibilityLabel={`${name}, ${state}`} style={styles.info}>
              <PagePicture page={page} accent={accent} colors={colors} style={styles.picture} />
              <Text style={styles.name}>{name}</Text>
              <Text style={isUnreadable(page) ? styles.failed : styles.state}>{state}</Text>
            </View>
            {isUnreadable(page) ? (
              <TouchableOpacity
                style={styles.action}
                onPress={() => onReplace(page)}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={`Replace page ${i + 1}`}
                accessibilityState={{ disabled }}
              >
                <Text style={[styles.actionText, { color: accent }]}>Replace</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              style={styles.action}
              onPress={() => onRemove(page)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`Remove page ${i + 1}`}
              accessibilityState={{ disabled }}
            >
              <Text style={[styles.actionText, { color: disabled ? colors.textDisabled : colors.dangerText }]}>Remove</Text>
            </TouchableOpacity>
          </View>
        )
      })}
    </View>
  )
}

/** The picture while its file exists, then a sign for the result: the file is removed as soon as it is read. */
function PagePicture({ page, accent, colors, style }: { page: PhotoPage; accent: string; colors: Palette; style: object }) {
  const [broken, setBroken] = useState(false)
  if (page.uri && !broken && page.state === 'waiting') {
    return (
      <Image
        source={{ uri: page.uri }}
        style={style as never}
        contentFit="cover"
        // Decoded at the size of the tile, and kept in no cache.
        enforceEarlyResizing
        cachePolicy="none"
        recyclingKey={page.uri}
        transition={0}
        accessible={false}
        onError={() => setBroken(true)}
      />
    )
  }
  return (
    <View style={style}>
      {page.state === 'reading' ? (
        <ActivityIndicator color={accent} />
      ) : (
        <MaterialCommunityIcons
          name={page.state === 'read' ? 'text-box-check-outline' : isUnreadable(page) ? 'alert-circle-outline' : 'image-outline'}
          size={36}
          color={isUnreadable(page) ? colors.dangerText : colors.textSecondary}
        />
      )}
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    strip: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
    tile: {
      maxWidth: '100%',
      backgroundColor: colors.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.sm,
    },
    info: { gap: 2 },
    picture: {
      width: '100%',
      height: 132,
      borderRadius: 6,
      backgroundColor: colors.surfaceSecondary,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing.xs,
    },
    name: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
    state: { fontSize: 14, color: colors.textSecondary },
    failed: { fontSize: 14, color: colors.dangerText },
    action: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, justifyContent: 'center' },
    actionText: { fontSize: 15, fontWeight: '600' },
  })
