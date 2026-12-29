/** The camera and the system picker for photos of the fridge. The flow around them is lib/recipe-ideas/photo.ts. */
import * as ImagePicker from 'expo-image-picker';
import { pickedPicture } from '../../lib/media-limits';
import type { PhotoFrom, PickedPhotos } from '../../lib/recipe-ideas/photo';
import { presentation } from '../../lib/screensaver/presented';

async function open(from: PhotoFrom, limit: number): Promise<PickedPhotos> {
  // Neither the place nor the camera is of interest.
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: false, exif: false };
  if (from === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return { kind: 'denied' };
  const result =
    from === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : // The system picker needs no permission and shows the app only the chosen photos.
        await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: limit > 1, selectionLimit: limit, orderedSelection: true });
  return result.canceled ? { kind: 'cancelled' } : { kind: 'picked', photos: result.assets.map(pickedPicture) };
}

/** Every photo is a copy in the app's caches, which the caller deletes. */
export async function pickPhotos(from: PhotoFrom, limit: number): Promise<PickedPhotos> {
  // The screensaver cannot come up over the camera, and must not try.
  const closed = presentation.register();
  try {
    return await open(from, limit);
  } finally {
    closed();
  }
}
