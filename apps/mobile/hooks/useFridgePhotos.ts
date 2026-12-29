import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { pickPhotos } from '../components/recipe-ideas/pickPhotos';
import { deleteFileQuietly } from '../lib/backup/cache-files';
import { logError } from '../lib/logger';
import { createFridgePhotos, NO_PHOTOS, type FridgePhotos, type PhotoFrom, type PhotoReader, type PhotoState } from '../lib/recipe-ideas/photo';

/**
 * The photos of one "Photo" button (lib/recipe-ideas/photo.ts) with the app around them: the copies are deleted when the
 * app goes to the background and when the screen closes.
 */
export function useFridgePhotos(reader: PhotoReader, onSure: (names: readonly string[]) => void, missing: readonly string[]) {
  const [state, setState] = useState<PhotoState>(NO_PHOTOS);
  const latest = useRef({ onSure, missing });
  useEffect(() => {
    latest.current = { onSure, missing };
  }, [onSure, missing]);

  const made = useRef<FridgePhotos | null>(null);
  const photos = useCallback((): FridgePhotos => {
    made.current ??= createFridgePhotos({
      reader,
      pick: pickPhotos,
      discard: (uri) => void deleteFileQuietly(uri),
      onChange: setState,
      onSure: (names) => latest.current.onSure(names),
      missing: () => latest.current.missing,
      onError: (error, op) => logError('recipe-ideas', error, { op }),
    });
    return made.current;
  }, [reader]);

  useEffect(() => {
    const app = AppState.addEventListener('change', (next) => {
      if (next === 'background') made.current?.background();
    });
    return () => {
      app.remove();
      made.current?.clear();
    };
  }, []);

  const add = useCallback((from: PhotoFrom) => void photos().add(from), [photos]);
  const accept = useCallback((name: string) => made.current?.accept(name), []);
  const cancel = useCallback(() => made.current?.cancel(), []);
  const clear = useCallback(() => made.current?.clear(), []);
  return { state, add, accept, cancel, clear };
}
