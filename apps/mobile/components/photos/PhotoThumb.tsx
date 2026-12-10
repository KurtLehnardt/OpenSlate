import React, { useMemo, useState } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Image } from 'expo-image'
import { Ionicons } from '@expo/vector-icons'
import { mediaFileUri } from '../../lib/media-files'
import { PHOTO_MISSING_LABEL } from '../../lib/photo-albums'
import { useAppTheme } from '../../theme'

interface PhotoThumbProps {
  fileName: string
  /** Edge in points when the parent does not size it (the grid passes a style instead). */
  size?: number
  style?: StyleProp<ViewStyle>
  /** 'cover' fills the square; 'contain' shows the whole photo (the viewer). */
  fit?: 'cover' | 'contain'
  /** Decode at the size of the view instead of the photo's full size (grid cells). */
  thumbnail?: boolean
  label?: string
}

/**
 * One photo from <documents>/photos, resolved at render time. A file that is
 * missing (a row restored from a backup made on another device) or that fails
 * to load shows a quiet placeholder, never an error.
 *
 * expo-image, not React Native's Image, because it caches in memory and on
 * disk and recycles views in long lists. With `thumbnail` it also decodes at
 * the size of the cell (enforceEarlyResizing) instead of decoding the full
 * photo first (a 4032 x 3024 photo is about 49 MB decoded), which is what
 * keeps a grid of 2,000 photos smooth.
 */
function PhotoThumbComponent({ fileName, size, style, fit = 'cover', thumbnail = false, label }: PhotoThumbProps) {
  const { colors } = useAppTheme()
  const [failed, setFailed] = useState(false)
  const uri = useMemo(() => mediaFileUri(fileName), [fileName])
  const box: StyleProp<ViewStyle> = [size ? { width: size, height: size } : styles.fill, style]

  if (!uri || failed) {
    return (
      <View
        style={[box, styles.placeholder, { backgroundColor: colors.surfaceSecondary }]}
        accessible
        accessibilityLabel={PHOTO_MISSING_LABEL}
        accessibilityRole="image"
      >
        <Ionicons name="image-outline" size={size && size < 80 ? 20 : 32} color={colors.textTertiary} />
      </View>
    )
  }
  return (
    <Image
      source={{ uri }}
      style={box as never}
      contentFit={fit}
      cachePolicy="memory-disk"
      recyclingKey={fileName}
      enforceEarlyResizing={thumbnail}
      transition={0}
      onError={() => setFailed(true)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label ?? 'Photo'}
    />
  )
}

export const PhotoThumb = React.memo(PhotoThumbComponent)

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
})
