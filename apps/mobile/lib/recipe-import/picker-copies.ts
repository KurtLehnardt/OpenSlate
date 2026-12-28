/**
 * The photo picker copies every chosen picture into <caches>/ImagePicker before
 * it answers. When it fails halfway (one of several pictures cannot be copied),
 * the app never hears of the copies already made. This finds and removes them.
 */
import { Directory, File, Paths } from 'expo-file-system'
import { deleteFileQuietly } from '../backup/cache-files'

function pickerFiles(): File[] {
  try {
    const dir = new Directory(Paths.cache, 'ImagePicker')
    return dir.exists ? dir.list().filter((e): e is File => e instanceof File) : []
  } catch {
    return []
  }
}

/** Runs the picker. When it fails, removes the pictures that it left behind, and only those. */
export async function removingLeftovers<T>(pick: () => Promise<T>): Promise<T> {
  const before = new Set(pickerFiles().map((f) => f.uri))
  try {
    return await pick()
  } catch (err) {
    for (const f of pickerFiles()) if (!before.has(f.uri)) deleteFileQuietly(f)
    throw err
  }
}
