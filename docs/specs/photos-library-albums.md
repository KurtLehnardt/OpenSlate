# Screensaver albums from the Photos library (iCloud Photos, no import)

Closes issue #348. Part of #244, built on the screensaver of #178, #179 and #340.

Until now the screensaver showed only photos and videos imported (copied) into OpenSlate on the Photos screen. This change lets the screensaver show albums straight from the device's Photos library, iCloud Photos included. Nothing is copied: the chosen albums are read in place, on the device, each time the screensaver starts and now and then while it shows.

## Scope decisions

- **iOS only.** The source is PhotoKit (through `expo-media-library`) and iCloud Photos. On Android the section is not shown, no media permission is declared (`granularPermissions: []`, and `READ_MEDIA_VISUAL_USER_SELECTED` from the library's own manifest is blocked in `android.blockedPermissions`), and the playlist hook never reads. Android's photo picker, used by the Photos screen, needs no permission, so nothing there changes. The plugin still sets `requestLegacyExternalStorage` on the Android application, which only matters to Android 10 and grants nothing by itself.
- **No custom native module.** Everything goes through `expo-media-library` 18.2 (the version that matches Expo SDK 54), `expo-image` and `expo-video`, which are already in the app.
- **Shared iCloud albums are not offered.** `expo-media-library` lists only the top-level user collections (albums, and the albums inside folders) and the smart albums, and its `getAssetsAsync` reads only assets whose source is the person's own library (`includeAssetSourceTypes = typeUserLibrary`), so the photos of a shared album could not be read even with its id. The `'shared-cloud'` type is accepted in stored references so #344 or a later change can add it (that needs a native change or an upstream one). Folders are supported: their albums are listed with the folder name.
- **No stable cloud identifier.** `PHCloudIdentifier` is not exposed by `expo-media-library`, so a reference made on another device can only be matched by title and type (see below). On the device that chose an album, matching is by id only.
- **Smart albums** (Favorites, Videos, Recently Added and the like) are offered when they hold something. Hidden reads as empty and is not offered. Moments are not offered.

## Data model

Each chosen album is a reference, never a copy:

```ts
interface LibraryAlbumRef {
  kind: 'library'
  id: string     // PhotoKit's collection id on the device that chose it
  title: string  // the album's name when chosen
  type: 'album' | 'smart' | 'shared-cloud'
}
```

The list is `libraryAlbums` in the existing `screensaver.settings` kv JSON (`lib/screensaver/settings.ts`). That key is device only: not synced by household sharing and not in `BACKUP_KV_KEYS`, so it is never in a backup. Parsing is item by item (`normalizeAlbumRefs` in `lib/photos-library/albums.ts`): a bad item is dropped and the rest are kept, duplicates by id are dropped, at most 50 references, id and title at most 200 characters, and no other field survives a save. Settings saved before this change read back with an empty list. The picker refuses a tick past 50 and says why. When a read finds a chosen album renamed in Photos (by id), its stored title is refreshed (`refreshLibraryAlbumTitles` in `lib/screensaver/persist.ts`, one transaction, by id, written only when a title changed), so the settings show the current name and a later match by title uses it.

With Selected Photos access iOS gives the app no albums, only the photos the person selected. The picker then offers those photos as one stand-in album, `{ kind: 'library', id: 'selected-photos', title: 'Selected photos', type: 'smart' }`. It plays only while access is Selected Photos; with full access it would be the whole library, so it plays nothing then (it stays in the list, labelled, until removed).

## The seam for issue #344

`libraryPlaylist(refs, port, options)` in `lib/photos-library/playlist.ts` is the "albums for this screen" function: it turns any list of references into playlist entries. Today the list is the device's own `settings.libraryAlbums`, matched by id only: on the device that chose an album, a missing id means the album is gone, and another album that shares its name (in another folder, say) must not start playing in its place. The household album of #344, set by an admin and synced, can pass its own references to the same function with `matchByTitle: true`; `matchAlbum(ref, albums, { byTitle: true })` then also finds an album by title and type, which works across devices where the ids differ. When two albums share that title and type, nothing is guessed and the album is skipped.

## Playback

- **When the playlist is built.** `hooks/useLibraryPlaylist.ts` runs only while the screensaver overlay is up and the source is Photos (it lives inside the overlay's photo backdrop). It reads when the overlay appears (the playlist waits for that first read, at most 3 seconds, `LIBRARY_FIRST_READ_WAIT_MS`, so the first playlist holds both parts and a resume with shuffle off can land on a library slide), every 10 minutes while it shows (`LIBRARY_REFRESH_MS`), and on return to the foreground, at most once a minute (`LIBRARY_FOREGROUND_GAP_MS`). One read runs at a time, at most one timer is armed, and the slideshow gets a new list only when the read found a different one (`sameEntries`). With no library albums chosen it reads nothing, loads no native module, arms no timer and listens to nothing.
- **Reading.** Page by page with `getAssetsAsync` (200 per page, photos and videos, newest first), keeping only what an entry needs: the asset id, its `ph://` uri, the kind and a video's length. The whole library part of the playlist is capped at 2,000 items, shared fairly between the chosen albums (each gets an even share of what is left, so a small album's leftover goes to the next ones), and an album is read for at most 20 pages. A photo that is in two chosen albums plays once. An album that is missing or fails is skipped and the others play; a page that fails keeps what was read before it.
- **An album deleted during a read.** For an album id it cannot find, `expo-media-library`'s `getAssetsAsync` reads the whole library, with no error (`MediaLibraryModule.swift`, `getAssetsAsync` with a collection of nil). So after the pages are read the album list is read again, and the entries read from an album that is no longer there are dropped (an entry that another chosen album also holds stays). If that second list cannot be read, the read throws and the feed keeps the list it had. Ids are never reused, so the check is exact.
- **Merging.** The imported photos come first, then the library ones (`mergeEntries` in `hooks/useScreensaverPlaylist.ts`); with shuffle on the whole list is shuffled as before. When the library part is empty the imported list is handed on as the same object, so the slideshow sees no change at all.
- **Photos** are shown straight from their `ph://` uri by `expo-image`, which asks PhotoKit for the picture at the layer's size (`enforceEarlyResizing`, `cachePolicy="none"`, so nothing is written to an image cache) and downloads it from iCloud when the device keeps only a small copy. That happens while the photo is the hidden next layer, which is already one ahead. A library photo whose turn has come but that has not appeared is reported failed and skipped, like a photo that fails to decode, just before its interval ends (250 ms early), and after 30 seconds at most (`libraryStallMs`, `LIBRARY_PHOTO_LOAD_TIMEOUT_MS`). This matters because when PhotoKit cannot deliver a picture (offline, with Optimize Storage), expo-image's PhotoKit loader reports neither a load nor an error; without the timer such a photo would be tried again every pass. Photo layers key a `ph://` uri by the whole uri, since its last segment is the same for every asset.
- **Videos: prefetch one ahead.** A video needs a file the player can open. The slideshow (`lib/screensaver/slideshow.ts`) asks the prefetcher (`lib/photos-library/prefetch.ts`) for the slide right after the one on screen when it has no file yet; the prefetcher calls `getAssetInfoAsync(id, { shouldDownloadFromNetwork: true })`, which downloads the video from the person's own iCloud when it has to. One native request runs at a time and nothing further ahead is asked for. A request that timed out cannot be cancelled and may still be downloading, so no other request starts until it answers (downloads never pile up); meanwhile another video is answered "not now", so the slideshow plays past it instead of waiting, and when the request answers the slideshow asks again (`onIdle`). Until the file is there the slideshow plays past the video like a missing file and never waits; once it is there the slideshow recomputes its next slide (`refreshFiles`). A fetch that fails, finds no file, finds an exported copy in the app's cache (which is then deleted), or takes more than 60 seconds (`VIDEO_PREFETCH_TIMEOUT_MS`) marks the video failed and it is skipped for the rest of that showing. Only file uris are remembered (at most 200), never file contents. A timed-out request cannot be cancelled through `expo-media-library`; its late answer is ignored.
- **Video length rule.** A library video plays when it is at most 120 seconds long (`LIBRARY_MAX_VIDEO_SECONDS`), the same ceiling the slideshow already holds a stored video to (`LEGACY_MAX_VIDEO_SECONDS`), so a video that never reports its end is still moved past in time. Slow-motion, Cinematic and spatial videos are left out (`EXCLUDED_VIDEO_SUBTYPES`), because PhotoKit can return them as compositions, which `expo-media-library` exports as a new copy into the app's cache to play; any file that still comes back from the app's cache is refused and deleted (`isAppCacheCopy`). The 60 second and 100 MB import limits do not apply: nothing is copied. A video of unknown length plays and is moved past at the hold limit. The settings say this under the album list.
- **Motion, transitions, swipes and sound** (#340) work the same for library slides: they are ordinary slides with a different uri.

## Permission

- Only the picker asks. Opening it with access never asked shows iOS's prompt at once (the person tapped "Add albums…" to get there), over a text that says what it is for. The screensaver, the settings screen and the playlist never ask; they only read the state.
- **Full access:** every album is listed, ticked when chosen.
- **Selected Photos:** the stand-in album, "Manage selection" (iOS's sheet, `presentPermissionsPickerAsync`), and "Allow Full Access in Settings". iOS's own automatic alert about selecting more photos is turned off (`PHPhotoLibraryPreventAutomaticLimitedAccessAlert`), since the picker offers Manage selection itself. While this state shows, the picker listens for library changes so the stand-in's count follows a new selection; the screensaver never listens (on a large library that costs more than a read every 10 minutes).
- **Denied or restricted:** a way to Settings, and a note that it may be restricted by Screen Time. The screensaver works as before without the library albums.
- **Info.plist.** One `NSPhotoLibraryUsageDescription`, written by `expo-image-picker` and kept by `expo-media-library` (which is given no text of its own, so the result does not depend on which plugin runs first). Without household sync: "OpenSlate reads the photos you pick, to copy them into its own albums on this device, to put a photo on a recipe, or to read the text of a recipe or a calendar document, and shows the albums you choose from your photo library on its screensaver, reading them on this device only. They stay on this device and are never uploaded." (a build with AI ends it with ", unless a parent chooses to send one to an AI provider.") With household sync (`OPENSLATE_ICLOUD_SYNC=1`) the text keeps phase 5's household sentence for photos copied into OpenSlate's own albums and scopes "never uploaded" to the screensaver albums: "...They stay on this device, unless Household sharing is on: then album photos and recipe photos are also stored in the household's iCloud, its owner's iCloud account. OpenSlate also shows the albums you choose from your photo library on its screensaver; those are read on this device only and never uploaded." No `NSPhotoLibraryAddUsageDescription` (`savePhotosPermission: false`): the app never writes to the library.

## Settings

Settings, Screensaver, with the photo source chosen: "Albums from Photos" comes first, with what it is (new photos show by themselves, chosen per device), the chosen albums with their kind and Remove, a note when the current access means some of them are skipped (Selected Photos: only "Selected photos" plays; denied: none do; the state is read, never asked for, and only when library albums are chosen), "Add albums…" (the picker, `app/settings/screensaver-albums.tsx`, behind the same PIN as the screensaver settings, which is asked again on Save), and the video rule. "Imported albums" follows, unchanged, as the second source.

## iPad 6th generation (2 GB)

Assets are read a page at a time and only a few strings per item are kept. Photos are decoded at screen size, two layers at most, as before. Covers in the picker are decoded at 56 points and not cached, read one album at a time and shown eight at a time. Nothing runs per frame in JavaScript; the motion and fades stay native as in #340.

## Privacy

The chosen albums are read on the device only. Nothing from them is copied into OpenSlate, put in a backup, synced, or sent anywhere by OpenSlate; the only network traffic is iOS downloading the person's own photos from their own iCloud, exactly as the Photos app does. The only thing stored is the list of references, on this device. PRIVACY.md and docs/privacy-policy.md (identical), `apps/mobile/store/data-safety.md` and `apps/mobile/store/app-privacy.md` say so. The App Store answer stays "Data Not Collected".

## Tests

- `lib/screensaver/settings.test.ts`: the default (none), old settings read back unchanged, item-by-item parsing, round trips.
- `lib/photos-library/albums.test.ts`: the picker's album list, matching by id and by title and type, what Save keeps, labels.
- `lib/photos-library/playlist.test.ts` (a fake library, `lib/photos-library/testing/fake-port.ts`, which like PhotoKit reads the whole library for an unknown album id): paging, mixed photos and videos, the video rule, missing albums and assets, an album deleted mid-read, failing albums and pages, the cap and fair shares, the page limit, id-only matching and `matchByTitle`, renamed albums, every access state, and the refresh feed (timer, foreground gap, failures, stop).
- `lib/photos-library/permission.test.ts`: the four states and the copy.
- `lib/photos-library/prefetch.test.ts` and `lib/screensaver/slideshow-prefetch.test.ts`: prefetch one ahead, a failed download skipped, a timeout skipped with no hang, only videos, swipes, and no fetch at all without library entries.
- `components/display/LibraryAlbumPicker.test.tsx`: the prompt only on opening and only once, each state, covers and counts, multi-select and Save.
- `components/display/PhotoSourceSettings.test.tsx`: the section, Add albums, Remove, and not on Android.
- `hooks/useLibraryPlaylist.test.tsx`: no library albums means no library call and the same imported list; with albums, the merge and the foreground read; nothing on Android.
- `components/display/SlideshowLayers.test.tsx` and `lib/screensaver/layers.test.ts`: `ph://` photos, the stalled-download timeout, uri keys.
- `lib/photos-library/config.test.ts`: the final Info.plist and Android permissions after every plugin.

## Device checks (not run in this change; no device was available)

1. Install a build made after this change (it adds a native module, so it needs a native rebuild).
2. Settings, Screensaver, Photos: tap "Add albums…". iOS asks for access once; the text names the screensaver albums.
3. Allow Full Access. Albums appear with covers and counts, including albums inside folders and Favorites. Tick two, Save, and see them listed with Remove.
4. Start the screensaver (or wait for it). Library photos and videos play with the imported albums; motion, transitions, swipes and the mute button behave as before.
5. With iCloud Photos set to Optimize iPad Storage, pick an album with videos not on the device: they appear on a later turn, never freeze the slideshow, and a video that cannot download is skipped. Try it once in airplane mode.
6. Add a photo to a chosen album on another device. It appears after the iPad comes back to the foreground (more than a minute after the last read) or within 10 minutes.
7. Change access to Selected Photos in iOS Settings, open the picker: "Selected photos" shows with its count; Manage selection changes it. Save it and check the screensaver shows those photos.
8. Turn access off: the picker shows Open Settings; the screensaver still runs with the imported albums.
9. With no library albums chosen, confirm iOS never asks for photo access and the screensaver is unchanged.
10. Leave the screensaver on overnight with library albums on an iPad 6th generation and check memory in Xcode's gauges stays flat.

## Deferred

- Shared iCloud albums (needs a native change; see Scope decisions).
- The household album of #344, which will feed its references through `libraryPlaylist`.
- Android.
