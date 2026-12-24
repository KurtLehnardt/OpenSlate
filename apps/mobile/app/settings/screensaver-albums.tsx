import React, { useCallback } from 'react'
import { Alert, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useScreensaverSettings } from '../../hooks/useScreensaverSettings'
import { LibraryAlbumPicker } from '../../components/display/LibraryAlbumPicker'
import { requireAdminAccess } from '../../lib/pin-guard'
import type { LibraryAlbumRef } from '../../lib/photos-library/albums'
import { useAppTheme } from '../../theme'

/**
 * Settings, Screensaver, Add albums (docs/specs/photos-library-albums.md): the
 * albums of this device's Photos library that the screensaver shows. An admin
 * area like the screensaver settings: entering asks for the PIN (when one is
 * set) and saving checks it again. Only the choice is saved, on this device.
 */
export default function ScreensaverAlbumsScreen() {
  const router = useRouter()
  const { allowed } = useAdminGate('Screensaver albums')
  const { colors } = useAppTheme()
  const { settings, loading, update } = useScreensaverSettings()

  const save = useCallback(
    async (libraryAlbums: LibraryAlbumRef[]) => {
      if (!(await requireAdminAccess('Change screensaver settings'))) return
      try {
        await update({ libraryAlbums })
        router.back()
      } catch (err) {
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      }
    },
    [update, router]
  )

  if (!allowed || loading) return <View style={{ flex: 1, backgroundColor: colors.background }} />
  return <LibraryAlbumPicker chosen={settings.libraryAlbums} onSave={save} onCancel={() => router.back()} />
}
