/**
 * Makes the file that is sent when a parent agrees: the photo drawn again as a smaller JPEG, with nothing in the file but
 * the picture (lib/ai/jpeg.ts). The sheet shows this file, and its bytes are what goes into the request.
 *
 * One photo is decoded at a time, and its text form is made only right before the request: a 6th generation iPad has 2 GB.
 * The file is in the caches of the image manipulator. The caller deletes it, and the next launch does when the app was
 * killed before that (sweepPickerCache in lib/media-files.ts).
 */
import { File } from 'expo-file-system'
import { plainJpegSize, withoutMetadata } from '../../lib/ai/jpeg'
import { MAX_PHOTO_SIDE } from '../../lib/ai/payload'
import type { PreparedPhoto } from '../../lib/ai/types'
import { deleteFileQuietly } from '../../lib/backup/cache-files'
import { isSourceImageTooBig } from '../../lib/media-limits'
import { shrinkPhoto } from '../../lib/photo-downscale'

export interface PhotoFile {
  uri: string
  width: number
  height: number
  /** The size of the file. */
  bytes: number
}

/** Leaves the original where it is. Rejects when the photo cannot be read, and then leaves no file behind. */
export async function preparePhoto(uri: string): Promise<PhotoFile> {
  if (isSourceImageTooBig(new File(uri).size)) throw new Error('The photo is too large')
  const small = await shrinkPhoto(uri, MAX_PHOTO_SIDE)
  try {
    const file = new File(small.uri)
    const plain = withoutMetadata(await file.bytes())
    const size = plain && plainJpegSize(plain)
    if (!plain || !size) throw new Error('The photo is not a JPEG')
    file.write(plain)
    return { uri: small.uri, bytes: plain.length, ...size }
  } catch (error) {
    deleteFileQuietly(small.uri)
    throw error
  }
}

/** The photo as it goes into a request. Call it only after a parent has seen this file and agreed to send it. */
export async function approvedPhoto({ uri, width, height }: PhotoFile): Promise<PreparedPhoto> {
  return { jpegBase64: await new File(uri).base64(), width, height, approved: true }
}
