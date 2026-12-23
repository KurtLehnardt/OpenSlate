/**
 * Pictures on another device (docs/specs/household-sync.md, section 9). Until photos
 * are shared (a later phase), household sharing syncs a reward's or a recipe's row,
 * which names its picture file (`file:<name>`), but not the file. So on another device
 * the row names a file that is not there. While sharing is on, such a picture shows a
 * labelled placeholder instead of the plain "no picture" look of a restore without
 * photos, and Change photo or Remove photo on it asks first, so nobody removes the
 * picture on every device by mistake.
 *
 * Only while household sharing is on: in a build without it, or with it off, a
 * missing file looks and behaves exactly as before.
 */

/** The label of the placeholder, spoken and shown. */
export const PICTURE_ELSEWHERE = 'Picture on another device'

/** Whether a stored picture is on another device: sharing is on, the row names a file, and the file is not here. */
export function isPictureElsewhere(sharingOn: boolean, fileName: string | null | undefined, fileHere: boolean): boolean {
  return sharingOn && typeof fileName === 'string' && fileName !== '' && !fileHere
}

/** The question before Change photo or Remove photo on such a picture. */
export function pictureElsewhereQuestion(action: 'change' | 'remove'): { title: string; message: string; confirm: string } {
  return action === 'change'
    ? {
        title: 'Replace this picture?',
        message: 'This picture is on another device and not on this one. A new picture replaces it on every device.',
        confirm: 'Replace',
      }
    : {
        title: 'Remove this picture?',
        message: 'This picture is on another device and not on this one. Removing it removes it on every device.',
        confirm: 'Remove',
      }
}
