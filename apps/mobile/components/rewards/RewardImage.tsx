import React, { useMemo, useState } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { DEFAULT_REWARD_ICON, parseRewardImage, type RewardIcon } from '../../lib/reward-image'
import { rewardImageUri } from '../../lib/reward-image-files'
import { FILE_STATE_LABELS, isPictureElsewhere } from '../../lib/picture-elsewhere'
import { useHouseholdSyncFlags } from '../../hooks/useHouseholdSyncFlags'
import { useSharedFile } from '../../hooks/useSharedFile'
import { PictureElsewhere } from '../sync/PictureElsewhere'

interface RewardImageProps {
  /** The stored rewards.image_url value. */
  value: string | null | undefined
  size?: number
  /** Spoken label for a picture; icons are decoration next to the title. */
  label?: string
}

/** A glyph in a circle tinted with its own colour. */
export function RewardIconBadge({ icon, size = 80 }: { icon: RewardIcon; size?: number }) {
  return (
    <View
      style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: `${icon.color}26` }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <MaterialCommunityIcons name={icon.icon} size={Math.round(size * 0.5)} color={icon.color} />
    </View>
  )
}

/**
 * A reward's picture by kind: icon in a tinted circle, a picture from the
 * documents folder (resolved now, because that path changes between installs),
 * an older web address, or the default star. A missing or unreadable picture
 * falls back to the star, except that while household sharing is on a picture
 * whose file is on another device shows a labelled placeholder (lib/picture-elsewhere.ts).
 */
function RewardImageComponent({ value, size = 80, label }: RewardImageProps) {
  const parsed = useMemo(() => parseRewardImage(value), [value])
  const [failed, setFailed] = useState(false)
  const [here, setHere] = useState(true)
  const shared = useSharedFile('reward', parsed.kind === 'file' ? parsed.name : null, here)
  // Resolved again when the shared files change: a picture that was downloading may be here now.
  const fileUri = useMemo(() => (parsed.kind === 'file' ? rewardImageUri(parsed.name) : null), [parsed, shared.version])
  if (parsed.kind === 'file' && (fileUri !== null) !== here) setHere(fileUri !== null)
  const sharingOn = useHouseholdSyncFlags().enabled

  if (parsed.kind === 'icon') return <RewardIconBadge icon={parsed.icon} size={size} />
  if (parsed.kind === 'file' && isPictureElsewhere(sharingOn, parsed.name, fileUri !== null)) {
    return <PictureElsewhere style={{ width: size, height: size }} compact={size < 64} label={shared.state ? FILE_STATE_LABELS[shared.state] : undefined} />
  }

  const uri = parsed.kind === 'file' ? fileUri : parsed.kind === 'url' ? parsed.url : null
  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: 8 }}
        accessibilityLabel={label}
        onError={() => setFailed(true)}
      />
    )
  }
  return <RewardIconBadge icon={DEFAULT_REWARD_ICON} size={size} />
}

export const RewardImage = React.memo(RewardImageComponent)

const styles = StyleSheet.create({
  circle: { justifyContent: 'center', alignItems: 'center' },
})
