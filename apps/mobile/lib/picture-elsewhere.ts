/**
 * Photos and pictures that are not on this device yet (docs/specs/household-sync.md,
 * section 9). Household sharing syncs a media row, or a reward's or a recipe's row
 * naming its picture file (`file:<name>`), as a row, and the file itself as a `File`
 * record downloaded on its own (phase 5, lib/sync/files.ts). Until the file is here,
 * such a photo or picture shows a labelled placeholder instead of the plain "not on
 * this device" look of a restore without photos:
 *   - "Downloading": the file is in the household's iCloud and on its way;
 *   - "Not shared yet": the device that has it has not shared it (Include photos and
 *     videos is off there, or it has not uploaded it yet);
 *   - "Too large to share": over the size cap, so it stays on the device that has it.
 * Change photo or Remove photo on such a picture, and deleting such a photo, ask
 * first, so nobody removes a picture on every device by mistake.
 *
 * Only while household sharing is on: in a build without it, or with it off, a
 * missing file looks and behaves exactly as before.
 *
 * The queue state lives in the device-only table sync_files (schema v12); this file
 * only reads it, so the tiles do not load the sync engine.
 */
import type { Driver } from './db/driver'

/** The label of the placeholder when the file's state is not known, spoken and shown. */
export const PICTURE_ELSEWHERE = 'Picture on another device'

/** The kinds of file a synced row names (lib/sync/types.ts FileKind). */
export type SharedFileKind = 'photo' | 'reward' | 'recipe'

/** Where a file this device lacks is, while sharing is on. */
export type FileShareState = 'downloading' | 'not_shared' | 'too_large'

/** The labels of the placeholders (section 9), spoken and shown. */
export const FILE_STATE_LABELS: Readonly<Record<FileShareState, string>> = {
  downloading: 'Downloading',
  not_shared: 'Not shared yet',
  too_large: 'Too large to share',
}

/** The state a sync_files entry means for a file that is not here; no entry: not shared yet. */
export function fileShareStateOf(entry: { state: string; system_fields: string | null } | null | undefined): FileShareState {
  if (entry?.state === 'too_large') return 'too_large'
  if (entry && entry.system_fields !== null) return 'downloading'
  return 'not_shared'
}

/** Every sync_files entry as the placeholder state of its file, keyed `<kind>:<name>` (one query). */
export async function readFileShareStates(d: Driver): Promise<Map<string, FileShareState>> {
  const out = new Map<string, FileShareState>()
  for (const e of await d.all<{ kind: string; name: string; state: string; system_fields: string | null }>('SELECT kind, name, state, system_fields FROM sync_files')) {
    out.set(`${e.kind}:${e.name}`, fileShareStateOf(e))
  }
  return out
}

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

/** The name of this device in the delete question: the one it is shown on (Platform.isPad). */
export const deviceWord = (isPad: boolean): string => (isPad ? 'iPad' : 'iPhone')

/**
 * How many of the photos asked about are not on this device yet, said as the delete
 * questions say it: "This photo is not on this iPhone yet.", "1 of them is not on this
 * iPad yet.", "They are not on this iPhone yet." `count` of `total`.
 */
export function notHereSentence(opts: { isPad: boolean; kind?: 'photo' | 'video'; count?: number; total?: number }): string {
  const device = deviceWord(opts.isPad)
  const total = opts.total ?? 1
  const count = opts.count ?? 1
  if (total === 1) return `This ${opts.kind === 'video' ? 'video' : 'photo'} is not on this ${device} yet.`
  const some = count === 1 ? '1 of them is' : count === total ? 'They are' : `${count} of them are`
  return `${some} not on this ${device} yet.`
}

/**
 * The question before deleting photos or videos whose file is not on this device yet
 * (section 9): "This photo is not on this iPhone yet. Delete it on every device?"
 * `count` is how many of the selected ones are not here, of `total`.
 */
export function photoNotHereQuestion(opts: { isPad: boolean; kind?: 'photo' | 'video'; count?: number; total?: number }): {
  title: string
  message: string
  confirm: string
} {
  const total = opts.total ?? 1
  if (total === 1) {
    const one = opts.kind === 'video' ? 'video' : 'photo'
    return { title: `Delete this ${one}?`, message: `${notHereSentence(opts)} Delete it on every device?`, confirm: 'Delete everywhere' }
  }
  return { title: `Delete ${total} photos?`, message: `${notHereSentence(opts)} Delete them on every device?`, confirm: 'Delete everywhere' }
}
