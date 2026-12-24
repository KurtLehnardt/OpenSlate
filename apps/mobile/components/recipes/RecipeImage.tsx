import React, { useState } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import { Image } from 'expo-image'
import { recipeImageFileNameOf } from '../../lib/recipe-image'
import { recipeImageUri } from '../../lib/recipe-image-files'
import { FILE_STATE_LABELS, isPictureElsewhere } from '../../lib/picture-elsewhere'
import { useHouseholdSyncFlags } from '../../hooks/useHouseholdSyncFlags'
import { useSharedFile } from '../../hooks/useSharedFile'
import { PictureElsewhere } from '../sync/PictureElsewhere'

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
 * the file is already local, keeps no disk copy, and keeps the small thumbnail in memory so a list scrolls smoothly.
 * While household sharing is on, a picture whose file is on another device shows a
 * labelled placeholder in the same place instead (lib/picture-elsewhere.ts).
 */
function RecipeImageComponent({ value, uri: pickedUri, style, label }: RecipeImageProps) {
  // Resolved on every render (a cheap exists check), so a file that comes back after a restore shows up.
  const name = pickedUri ? null : recipeImageFileNameOf(value)
  const uri = pickedUri ?? (name ? recipeImageUri(name) : null)
  const sharingOn = useHouseholdSyncFlags().enabled
  // While sharing is on and the file is not here: where it is, and a new render once it may have arrived.
  const shared = useSharedFile('recipe', name, uri !== null)

  if (!uri && isPictureElsewhere(sharingOn, name, false)) {
    return <PictureElsewhere style={style} label={shared.state ? FILE_STATE_LABELS[shared.state] : undefined} />
  }
  if (!uri) return null
  // Keyed on the uri, so a failure is forgotten when the file changes or comes back (a restore).
  return <RecipeImageFile key={uri} uri={uri} style={style} label={label} />
}

function RecipeImageFile({ uri, style, label }: { uri: string; style: StyleProp<ViewStyle>; label: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <Image
      source={{ uri }}
      style={style as never}
      contentFit="cover"
      cachePolicy="memory"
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
