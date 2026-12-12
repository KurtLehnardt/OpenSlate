import React, { useMemo, useState } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import { Image } from 'expo-image'
import { recipeImageFileNameOf } from '../../lib/recipe-image'
import { recipeImageUri } from '../../lib/recipe-image-files'

interface RecipeImageProps {
  /** The stored recipes.image_url value. */
  value: string | null | undefined
  /** A picture picked in the form and not saved yet (a cache uri); wins over `value`. */
  uri?: string | null
  /** Size and shape; the caller sets width and height. */
  style: StyleProp<ViewStyle>
  /** Spoken label, for example "Photo of Lasagna". */
  label: string
}

/**
 * A recipe's picture from <documents>/recipe-images, resolved at render time
 * (that path changes between installs). Renders nothing when the recipe has no
 * picture, when its file is missing (a recipe restored from a backup without
 * photos) or when it fails to load, so a card simply has no thumbnail. Never
 * loads a web address. expo-image decodes at the size of the view and, since
 * the file is already local, keeps no disk copy.
 */
function RecipeImageComponent({ value, uri: pickedUri, style, label }: RecipeImageProps) {
  const [failed, setFailed] = useState(false)
  const uri = useMemo(() => {
    if (pickedUri) return pickedUri
    const name = recipeImageFileNameOf(value)
    return name ? recipeImageUri(name) : null
  }, [value, pickedUri])

  if (!uri || failed) return null
  return (
    <Image
      source={{ uri }}
      style={style as never}
      contentFit="cover"
      cachePolicy="none"
      recyclingKey={uri}
      enforceEarlyResizing
      transition={0}
      onError={() => setFailed(true)}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
    />
  )
}

export const RecipeImage = React.memo(RecipeImageComponent)
