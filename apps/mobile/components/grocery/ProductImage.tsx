import React, { useState } from 'react'
import { View, StyleSheet } from 'react-native'
import { Image } from 'expo-image'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { safeImageUrl } from '../../lib/grocery/kroger/image-url'
import { useAppTheme } from '../../theme'

interface ProductImageProps {
  /** The picture address from Kroger's answer. Anything that is not an https kroger.com address is not loaded. */
  url: string | null
  size: number
  /** Spoken label, for example "Picture of Kroger 2% Reduced Fat Milk". */
  label: string
}

/**
 * A Kroger product picture, shown in its original form as Kroger's branding rules ask: never
 * cropped (contentFit contain), no filter, and nothing drawn over it. Kept in memory only, never
 * on disk. Like RecipeImage, it draws a quiet placeholder when there is no picture or it fails.
 */
export function ProductImage({ url, size, label }: ProductImageProps) {
  const { colors } = useAppTheme()
  const [failed, setFailed] = useState(false)
  const safe = safeImageUrl(url)
  const box = { width: size, height: size, borderRadius: 8, backgroundColor: colors.surfaceSecondary }
  if (!safe || failed) {
    return (
      <View style={[styles.center, box]} accessible accessibilityRole="image" accessibilityLabel="No picture available">
        <MaterialCommunityIcons name="cart-outline" size={size / 2} color={colors.textTertiary} />
      </View>
    )
  }
  return (
    <Image
      source={{ uri: safe }}
      style={box}
      contentFit="contain"
      cachePolicy="memory"
      recyclingKey={safe}
      transition={0}
      onError={() => setFailed(true)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
    />
  )
}

const styles = StyleSheet.create({ center: { alignItems: 'center', justifyContent: 'center' } })
