/**
 * Photo upload tier limits.
 * Free: 30 photos, 10MB max per file
 * Premium: unlimited photos, 50MB max per file
 */

export const PHOTO_TIERS = {
  free: {
    maxPhotos: 30,
    maxFileSizeMB: 10,
    maxVideoSizeMB: 50,
    label: 'Free',
  },
  premium: {
    maxPhotos: Infinity,
    maxFileSizeMB: 50,
    maxVideoSizeMB: 200,
    label: 'Premium',
  },
} as const

export type PhotoTier = keyof typeof PHOTO_TIERS

export function getTier(isPremium: boolean): typeof PHOTO_TIERS['free'] | typeof PHOTO_TIERS['premium'] {
  return isPremium ? PHOTO_TIERS.premium : PHOTO_TIERS.free
}

export function getMaxFileSize(isPremium: boolean, isVideo: boolean): number {
  const tier = getTier(isPremium)
  return (isVideo ? tier.maxVideoSizeMB : tier.maxFileSizeMB) * 1024 * 1024
}
