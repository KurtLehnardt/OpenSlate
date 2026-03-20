/**
 * Centralized image configuration for expo-image.
 * Use SkyliteImage instead of React Native Image for automatic
 * disk + memory caching and blurhash placeholder support.
 */

export const IMAGE_CACHE_POLICY = {
  // Cache images for 7 days
  expiresIn: 7 * 24 * 60 * 60,
}

// Default blurhash for loading state (light gray)
export const DEFAULT_BLURHASH = 'L6PZfSi_.AyE_3t7t7R**0o#DgR4'

// Avatar size presets
export const AVATAR_SIZES = {
  small: 32,
  medium: 44,
  large: 64,
} as const
