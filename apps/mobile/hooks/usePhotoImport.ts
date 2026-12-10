import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Image as RNImage, Linking } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import { File } from 'expo-file-system'
import { getRepos } from '../lib/db/client'
import { deleteMediaFile, storeMediaFile } from '../lib/media-files'
import { downscalePhoto } from '../lib/photo-downscale'
import {
  MAX_IMPORT_BATCH,
  PERMISSION_DENIED_MESSAGE,
  PERMISSION_DENIED_TITLE,
  importSummary,
  permissionAction,
  type PickedAsset,
} from '../lib/photo-import'
import { runPhotoImport, type PhotoImportDeps } from '../lib/photo-import-run'
import { generateId } from '../lib/utils'
import { logError } from '../lib/logger'

export interface ImportProgress {
  done: number
  total: number
  cancelling: boolean
}

function readSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => RNImage.getSize(uri, (width, height) => resolve({ width, height }), reject))
}

function discardTemp(uri: string): void {
  try {
    const f = new File(uri)
    if (f.exists) f.delete()
  } catch {
    // the system clears its cache
  }
}

/**
 * Add photos from the photo library: permission check, the system picker
 * (multi-select, up to MAX_IMPORT_BATCH), then runPhotoImport with progress
 * and Cancel. `progress` is null when no import is running.
 */
export function usePhotoImport(householdId: string | undefined): {
  progress: ImportProgress | null
  busy: boolean
  start: (albumId: string | null) => Promise<void>
  cancel: () => void
} {
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [picking, setPicking] = useState(false)
  const cancelled = useRef(false)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // Leaving the screen stops the import; what was added stays.
      cancelled.current = true
    }
  }, [])

  const start = useCallback(
    async (albumId: string | null) => {
      if (!householdId || running.current) return
      running.current = true
      setPicking(true)
      try {
        const perm = await ImagePicker.getMediaLibraryPermissionsAsync()
        if (permissionAction(perm) === 'settings') {
          Alert.alert(PERMISSION_DENIED_TITLE, PERMISSION_DENIED_MESSAGE, [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => void Linking.openSettings() },
          ])
          return
        }
        let result: ImagePicker.ImagePickerResult
        try {
          result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            allowsMultipleSelection: true,
            selectionLimit: MAX_IMPORT_BATCH,
            orderedSelection: true,
            exif: true,
            quality: 1,
          })
        } catch (err) {
          // A refusal that only shows when the picker opens.
          if (err instanceof Error && /permission|authori[sz]/i.test(err.message)) {
            Alert.alert(PERMISSION_DENIED_TITLE, PERMISSION_DENIED_MESSAGE, [
              { text: 'Not now', style: 'cancel' },
              { text: 'Open Settings', onPress: () => void Linking.openSettings() },
            ])
            return
          }
          throw err
        }
        if (result.canceled || result.assets.length === 0) return
        const assets: PickedAsset[] = result.assets.map((a) => ({
          uri: a.uri,
          fileName: a.fileName,
          mimeType: a.mimeType,
          type: a.type,
          width: a.width,
          height: a.height,
          exif: a.exif ?? null,
        }))
        setPicking(false)
        cancelled.current = false
        setProgress({ done: 0, total: assets.length, cancelling: false })
        const repos = await getRepos()
        const deps: PhotoImportDeps = {
          newId: generateId,
          readSize,
          downscale: downscalePhoto,
          storeFile: storeMediaFile,
          deleteFile: deleteMediaFile,
          discardTemp,
          countExisting: async () => (await repos.media.list(householdId)).length,
          createRow: (input) => repos.media.create(input),
        }
        const outcome = await runPhotoImport(deps, assets, {
          householdId,
          albumId,
          isCancelled: () => cancelled.current,
          onProgress: (done, total) => mounted.current && setProgress({ done, total, cancelling: cancelled.current }),
        })
        const summary = importSummary(outcome)
        if (summary && mounted.current) Alert.alert(summary.title, summary.message)
      } catch (err) {
        logError('photo-import', err)
        Alert.alert('Could not add photos', err instanceof Error ? err.message : 'Please try again.')
      } finally {
        running.current = false
        if (mounted.current) {
          setPicking(false)
          setProgress(null)
        }
      }
    },
    [householdId]
  )

  const cancel = useCallback(() => {
    cancelled.current = true
    setProgress((p) => (p ? { ...p, cancelling: true } : p))
  }, [])

  return { progress, busy: picking || progress !== null, start, cancel }
}
