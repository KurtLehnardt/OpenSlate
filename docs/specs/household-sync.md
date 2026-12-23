# Household sync across devices (iCloud sharing)

Status: draft for review, revision 3 (after the second design review). Refs #244. Related: #186 (photos from family phones), #188 to #190 (EventKit calendars), #191 (gap analysis). No code changes in this document; the build plan in section 17 is split into small pull requests that each keep sync off by default.

## 1. Problem

OpenSlate keeps every household on one device. The wall iPad has the calendar, chores, lists and meals, and the only way to move data to another device is backup and restore (`apps/mobile/lib/db/backup.ts`, `apps/mobile/lib/backup/`). `README.md` lists "No sync between devices yet" as a known limitation.

The concrete need: a second parent, with a different Apple ID, a different Google account and their own iPhone, joins the household of the wall iPad. Both of them see and edit the same calendar, chores, lists and meals, at home and away from home (adding a grocery item at the store is the most common case). The owner of the wall iPad asked whether the second parent "gets an email invite when I add her". An invite flow by link, Messages, email or QR code is wanted.

Skylight solves this with its own hosted service and a free phone app. OpenSlate cannot: the app is local first, `apps/mobile/lib/no-cloud-code.test.ts` fails if cloud code or a hosted backend dependency comes back, and issue #244 rules out any hosted backend that the project runs.

The database was prepared for this. Every synced table has `created_at` and `updated_at`, triggers append to `change_log` on every insert, update and delete, and kv `device_id` was seeded by migration v1 "to identify this device to a future sync engine". The header of `apps/mobile/lib/db/migrations.ts` already describes how a sync engine reads and acknowledges `change_log` and how it applies remote changes without echoing them. Nothing reads the change log yet.

## 2. Goals, constraints and non-goals

Goals and constraints (from issue #244 and the owner):

- G1. Opt-in. A default install stays fully local and sends nothing anywhere. No CloudKit call is made until a person turns sync on or confirms joining a household.
- G2. No hosted backend that the project runs, and no OpenSlate account. A device that turns sync on uses the iCloud account it is already signed in to; nothing needs an account while sync is off (section 19 asks the maintainer to confirm this reading of "never require an account").
- G3. Works between people with different Apple IDs.
- G4. Works away from home (mobile data, another Wi-Fi), not only on the home network.
- G5. An invite flow: link, Messages, email or QR code.
- G6. Shares the calendar (OpenSlate's own events), chores and routines, rewards, lists, meals, recipes, pantry, members and calendar subscriptions. Photo albums, photos and pictures follow in a later phase, together with their files (section 9).
- G7. Sync can be turned off again on any device, and turning it off never deletes local data.
- G8. The PIN stays per device. Joining a household or turning sync on again never removes it.

Non-goals (for this design):

- Android and the web app. The app is an iPad app first; the transport seam in section 4 leaves room for another transport later.
- Field-level or character-level merging. Last write wins per row, as issue #244 suggests.
- Syncing device settings (theme, screensaver, notification preferences, the chosen device calendars, the Kroger connection, the "who am I" choice). See section 10.
- Copying EventKit device calendar events. They are not OpenSlate rows (`docs/specs/eventkit-sync.md`); each device shows its own iPadOS accounts.
- Background sync while the app is closed (v1 syncs while the app is open; the wall iPad is always open). Silent push is listed as a later option in section 19.
- More than one household per device. `households` is a singleton table (`singleton ... UNIQUE CHECK (singleton = 1)`).

## 3. Options compared

### 3.1 Option 1: iCloud with CloudKit

CloudKit stores records in the user's own iCloud account. The project runs no server, pays nothing, holds no keys and cannot read the data.

A private database alone does not meet G3: it is visible only to devices signed in to the same Apple ID. CloudKit sharing does. The owner's device keeps the household in a custom record zone of the owner's private database and shares the whole zone with a zone-wide `CKShare` (iOS 15 and later). A participant who accepts the share sees the same zone in their shared database and can read and write it with their own Apple ID. The owner invites people through Apple's sharing interface (`UICloudSharingController`), which sends the invitation by Messages, Mail, AirDrop or a copied link. The share URL can also be shown as a QR code.

What CloudKit gives the sync engine for free: authentication, transport encryption, a per-zone change feed with server change tokens (including a deletion feed), optimistic concurrency through record change tags (a save with the `ifServerRecordUnchanged` policy fails with `serverRecordChanged` and returns the server's record), atomic batches within a zone, binary assets (`CKAsset`) for photos, and per-field encryption (`encryptedValues`).

Costs: Apple devices only. It needs a paid Apple Developer team with the iCloud capability and a container, which free personal teams cannot sign. Everything stored counts against the owner's iCloud storage. It needs one native Swift module, because no Expo package covers CloudKit sharing.

### 3.2 Option 2: peer-to-peer sync on the local network, paired by QR code

Devices find each other with Bonjour on the home network, pair once by scanning a QR code that carries a pairing key, and exchange changes directly.

It meets G2 and G3 (no accounts at all) and copies photos quickly. It fails G4: the phone can only sync when it and the wall iPad are on the same network at the same time, so a grocery item added at the store reaches the iPad only after the parent gets home and opens the app. iOS also suspends an app in the background, so the phone syncs only while OpenSlate is open on it.

It also moves most of the hard work into OpenSlate: peer authentication and transport security (TLS with a pre-shared key, or app-level encryption), a multi-master protocol where every device syncs with every other one (version vectors, tombstones that must be kept until every peer has seen them), a Local Network permission prompt (`NSLocalNetworkUsageDescription`, `NSBonjourServices`), and a native module for Network.framework. Home networks with client isolation or separate bands break discovery. App-level cryptography would reopen the export compliance answer in `app.config.ts` (`usesNonExemptEncryption: false`, "must be revisited if the app ever ships its own cryptography").

### 3.3 Option 3: a user-supplied shared folder

Each device writes its changes as files into a folder that the family already shares (a shared iCloud Drive folder, Google Drive, Dropbox) and reads the other devices' files.

It meets G2 and G3, and it could later serve Android. But the substrate is weak for a database:

- Keeping access to a folder across launches needs security-scoped bookmarks and `NSFileCoordinator`; `expo-document-picker` only copies single files. So it needs a native module too.
- File providers sync on their own schedule. Third-party providers often do not update a folder until the Files app or the provider's app runs, so changes can take minutes or longer. There is no change notification.
- Files can be placeholders that are not downloaded yet, partially written, or duplicated as "conflict copies" by the provider.
- OpenSlate would have to build an append-only log format, compaction, tombstones, partial-file detection and conflict handling, with no server to serialize writes.
- The invite flow happens outside OpenSlate: share the folder in the provider's app, then pick the folder on each device. There is no single "Invite" button.
- The household's data, including children's names, would sit as plain files readable by anyone with folder access. Encrypting it means app-level cryptography (the export compliance question again) and a household key to exchange.

### 3.4 Comparison

| Criterion | 1. CloudKit sharing | 2. LAN peer to peer | 3. Shared folder |
| --- | --- | --- | --- |
| Different Apple IDs (G3) | Yes, zone-wide `CKShare` | Yes, no accounts | Yes, if the provider shares folders |
| Away from home (G4) | Yes | No | Yes, with provider delay |
| Server the project runs (G2) | None | None | None |
| Invite (G5) | Apple share sheet: Messages, Mail, AirDrop, link; QR of the link | QR pairing in person only | Outside the app, two steps |
| Typical delay | Seconds to about a minute (polling, section 8.8) | Instant at home, never away | Minutes, unpredictable |
| Conflicts | Server change tags detect concurrent writes | Must build multi-master merge | Must build, no serialization |
| Deletes | Deletion feed from the server, plus short-lived local tombstones (8.4) | Must keep tombstones until all peers ack | Must keep tombstones in files |
| Photos | `CKAsset` | Direct transfer | Copy files (doubles storage) |
| Native work on Expo SDK 54 | One Swift module and a config plugin (precedent: `modules/openslate-text-recognition`) | Network.framework module, Bonjour, Local Network permission | Bookmarks and file coordination module |
| App-level cryptography | None (Apple's) | Likely | Likely |
| Owner setup | Developer portal: iCloud capability, container, schema deploy | None | Share a folder, pick it on each device |
| Android later | No | Possible | Possible |
| Data at rest | Owner's iCloud, row contents encrypted with `encryptedValues` | Devices only | Plain files at the provider |

### 3.5 Recommendation

**CloudKit with a zone-wide share (option 1).** It is the only option that meets G3, G4 and G5 together without a server the project runs: the household lives in the owner's iCloud, the second parent joins with her own Apple ID through Apple's invite sheet, and changes reach the wall iPad from anywhere. CloudKit also supplies the parts that options 2 and 3 would have to build and secure by hand (serialized writes with change tags, a deletion feed, atomic batches, assets, authentication and encryption), so OpenSlate ships no cryptography of its own.

The costs are accepted and handled: Apple-only (the transport seam keeps a later option-3 transport possible for Android), a paid team and portal steps (section 18), the owner's iCloud quota (photos are opt-out, section 9), and one native module (section 5). Option 2 can be added later as a fast local path for large photo transfers, on top of the same engine.

## 4. Architecture

```
  Wall iPad (owner's Apple ID)            Second parent's iPhone (her Apple ID)
  +----------------------------------+    +----------------------------------+
  | openslate.db                     |    | openslate.db                     |
  |   synced tables -> change_log    |    |   synced tables -> change_log    |
  |   sync_records, sync_quarantine  |    |   sync_records, sync_quarantine  |
  |     (device only)                |    |     (device only)                |
  | lib/sync engine (TypeScript)     |    | lib/sync engine (TypeScript)     |
  |   SyncTransport interface        |    |   SyncTransport interface        |
  |   cloudkit-transport.ts          |    |   cloudkit-transport.ts          |
  |   OpenSlateHouseholdSync (Swift) |    |   OpenSlateHouseholdSync (Swift) |
  +----------------+-----------------+    +----------------+-----------------+
                   | private database                      | shared database
                   v                                       v
  +--------------------------------------------------------------------------+
  | iCloud container iCloud.com.openslate.app, in the owner's iCloud account |
  | zone "household": Row, File and Meta records, shared with a zone CKShare |
  +--------------------------------------------------------------------------+
```

Components (all new unless noted):

- `apps/mobile/lib/sync/types.ts`: `SyncTransport`, `RemoteRecord`, `RecordRef` and the error kinds. The engine only talks to this interface.
- `apps/mobile/lib/sync/codec.ts`: a row to a record and back (section 4.1), the sync shape version and the row upgrades (section 8.7).
- `apps/mobile/lib/sync/apply.ts`: the apply pipeline: validate, resolve conflicts, natural keys and references before writing, quarantine, echo removal (section 8.2).
- `apps/mobile/lib/sync/engine.ts`: push, pull, first upload, reconcile and join (sections 8 and 12.4). Pure TypeScript over a `Driver` and a `SyncTransport`, so it runs under vitest in node.
- `apps/mobile/lib/sync/merge.ts`: the version stamp, the conflict rule, the sticky member merge and the natural-key folds.
- `apps/mobile/lib/sync/scheduler.ts`: when a sync cycle runs (section 8.8), the "sync off means no call" gate, and the sync epoch (section 8.10).
- `apps/mobile/lib/sync/cloudkit-transport.ts`: the only app file that imports the native module's wrapper.
- `apps/mobile/lib/sync/testing/fake-cloudkit.ts`: an in-memory CloudKit with the same semantics, for the two-device tests (section 16).
- `apps/mobile/modules/openslate-household-sync/`: the local Expo module in Swift, its `index.ts` wrapper (the only file that names the native module, with `requireOptionalNativeModule('OpenSlateHouseholdSync')`, null in Expo Go, on Android and in tests, as `modules/openslate-text-recognition/index.ts` does for its module), and its config plugin (section 5).
- `apps/mobile/components/sync/syncRuntime.ts`: builds the engine with the CloudKit transport, as `weatherRuntime.ts` and `krogerRuntime.ts` do for their features.
- `apps/mobile/app/settings/sharing.tsx`: Settings, Household sharing (sections 7 and 11).
- Changed: `lib/db/migrations.ts` (v10, the phase 5 `sync_files` step at the next free version, and the synced-row rule in its header, section 8.7), `lib/db/kv-keys.ts`, `lib/db/backup.ts` (device-only tables, an exported row validator, the restore guard), `lib/backup/busy.ts` (a `join` job, 12.4), `app/onboarding/index.tsx` (Join a household), `lib/no-cloud-code.test.ts`, `app.config.ts`, `scripts/ios-device-install.sh`, `PRIVACY.md`, `apps/mobile/store/data-safety.md`, `README.md`.

### 4.1 CloudKit layout

- Container: `iCloud.com.openslate.app`, set at build time (section 6).
- One custom zone named `household` in the owner's private database. Participants reach it through their shared database (same zone name, the owner's user record as zone owner).
- Record types, fixed for the life of the protocol, so a schema migration in the app never needs a CloudKit schema change:

| Record type | Record name | Fields |
| --- | --- | --- |
| `Row` | `<table>:<row id>`, for example `tasks:6f1c...` | `t` (String, table name), `rid` (String, row id), `shape` (Int64, the sync shape version of the build that wrote it, section 8.7; not `SCHEMA_VERSION`), `stamp` (String, section 8.3), `data` (String in `encryptedValues`, the row as JSON: the raw SQLite row as backups store it) |
| `File` | `file:<kind>:<file name>`, kind `photo`, `reward` or `recipe` | `kind`, `name` (String), `asset` (Asset), `bytes` (Int64), `stamp` |
| `Meta` | `meta` | `proto` (Int64, sync protocol version, starts at 1), `householdId` (String), `ready` (Int64, 1 once the first upload or a Replace has finished, section 8.1), `uploader` (String, the `device_id` of the device running that upload), `heartbeatAt` (String, ISO-8601 UTC, when the uploader last showed it is still uploading) |

The zone also holds the share record (type `cloudkit.share`), which CloudKit reports in the zone change feed like any record. The codec ignores it; it is never decoded as a row or reported as a bad one.

One `Row` type with the row as JSON, rather than one record type per table with one field per column, is deliberate: migrations add columns often (v2 to v9 all did), CloudKit Production schemas can only grow and must be deployed by hand, and a JSON payload in one encrypted field keeps every column's content end-to-end encrypted. The cost is that rows cannot be queried on the server, which sync never needs (it reads the zone change feed). The record name and the `t`, `rid`, `shape` and `stamp` fields are plain fields (section 15). A record holds at most 1 MB besides assets; app limits keep rows far below that. An oversized row is held back with a status message instead of blocking the rest (8.1, step 3), and other devices keep its children in quarantine (section 8.2), never delete them.

### 4.2 Native module interface (sketch)

```ts
interface HouseholdSyncModule {
  accountStatus(): Promise<'available' | 'noAccount' | 'restricted' | 'temporarilyUnavailable' | 'unknown'>
  findZones(): Promise<{ private: ZoneRef[]; shared: ZoneRef[] }>
  // 'probe' is a throwaway zone for the development-only CloudKit check (16.5, item 16).
  createZone(name: 'household' | 'probe'): Promise<ZoneRef>
  deleteZone(zone: ZoneRef): Promise<void>
  // CKFetchDatabaseChangesOperation on the private or shared database (section 8.2, step 1).
  fetchDatabaseChanges(scope: 'private' | 'shared', token: string | null): Promise<{
    changed: ZoneRef[]; deleted: ZoneRef[]; purged: ZoneRef[]; token: string
  }>
  fetchChanges(zone: ZoneRef, token: string | null, pageSize: number): Promise<{
    records: NativeRecord[] // name, type, changeTag, systemFields, fields
    deleted: string[]; token: string; moreComing: boolean
  }> // throws { code: 'changeTokenExpired' | 'zoneNotFound' | 'userDeletedZone' | ... }
  // One atomic batch (isAtomic = true): saved whole or not at all.
  modifyAtomic(zone: ZoneRef, saves: NativeSave[], deletes: string[]): Promise<
    | { ok: true; saved: { name: string; changeTag: string; systemFields: string }[]; deleted: string[] }
    | { ok: false
        // What halves sent before the failing one saved (limitExceeded halving); the engine acknowledges it.
        // A later half that fails as a whole throws instead, and the error carries these two lists.
        saved: { name: string; changeTag: string; systemFields: string }[]; deleted: string[]
        conflicts: { name: string; server: NativeRecord }[] // serverRecordChanged
        gone: string[] // a save answered unknownItem: the record was deleted meanwhile
        failed: { name: string; code: string; retryAfterSeconds?: number }[] }
  >
  // Saves Meta with no system fields, so it fails if a Meta already exists (section 7.2).
  createMeta(zone: ZoneRef, meta: MetaFields): Promise<{ created: true; systemFields: string } | { created: false; server: NativeRecord }>
  fetchMeta(zone: ZoneRef): Promise<NativeRecord | null>
  // ifServerRecordUnchanged: a heartbeat, ready = 1, or a Replace claiming the upload (8.1, step 6; 11.2).
  saveMeta(zone: ZoneRef, meta: MetaFields, systemFields: string): Promise<
    { ok: true; systemFields: string } | { ok: false; server: NativeRecord }
  >
  downloadAsset(zone: ZoneRef, name: string, destPath: string): Promise<void>
  ensureShare(zone: ZoneRef, title: string): Promise<{ url: string; publicPermission: 'none' | 'readOnly' | 'readWrite' }>
  resetPublicPermission(zone: ZoneRef): Promise<void> // sets publicPermission back to none
  presentShareSheet(zone: ZoneRef): Promise<{ changed: boolean }>
  participants(zone: ZoneRef): Promise<Participant[]>
  removeParticipant(zone: ZoneRef, participantId: string): Promise<void>
  stopSharing(zone: ZoneRef): Promise<void>
  // Invitations: held by the module until the person confirms (section 5).
  takePendingInvitation(): Promise<Invitation | null> // set by the AppDelegate hook, survives a cold start
  fetchInvitation(url: string): Promise<Invitation> // paste-link fallback, CKFetchShareMetadataOperation
  acceptInvitation(id: string): Promise<ZoneRef> // CKAcceptSharesOperation, only after the person confirms
  leaveShare(zone: ZoneRef): Promise<void>
  qrCodePng(text: string, size: number): Promise<string> // file:// URI, CoreImage, no network
  // event: onInvitation(Invitation), for a link tapped while the app is running
}
// Invitation: { id, title, ownerName, url }; id names the CKShare.Metadata the module holds.
```

`systemFields` is the record's encoded system fields (`encodeSystemFields`, base64). JavaScript treats it as opaque and stores it in `sync_records`, so the next save carries the right change tag. `changeTag` is the record's `recordChangeTag` as a plain string, stored next to it so that the engine can recognise its own versions without decoding the system fields (8.3, rule 1).

Saves are sent with `ifServerRecordUnchanged` in atomic batches. `isAtomic` is true by default in a custom zone and the module sets it explicitly: when one item fails, CloudKit fails the others with `batchRequestFailed`, and nothing in the batch is saved. The module reports the real failures and the engine resends (8.1). A delete answered `unknownItem` counts as done: the module drops it from the batch and sends the rest again once. The engine sends at most 200 records per batch; if CloudKit still answers `limitExceeded` (about 400 items per request), the module halves the batch in order and sends the halves one after the other, stopping at the first failure. Each half is a request of its own, so a later half can also fail as a whole (no network, `zoneBusy`, an answer that never came) after an earlier one saved: the call then throws that half's error, and the error carries what the earlier halves saved and deleted (`SyncTransportError.partial`), which the engine acknowledges as it would from a failure result (8.1 step 4). Halving never separates records the engine marked as one group (an album and its cover, 8.1 step 2), and keeps the order, so a deletion placed ahead of a save stays ahead of it. A failure result still lists in `saved` and `deleted` what the earlier halves saved, so those acknowledgements are not lost. It returns `retryAfterSeconds` for `requestRateLimited`, `zoneBusy` and `serviceUnavailable`. (Phase 2 runs the halving, the `unknownItem` rules and the mapping of CloudKit's codes to the engine's in `cloudkit-transport.ts`, so vitest covers them; the native call sends one atomic request and reports each item.)

## 5. Expo native-module feasibility (SDK 54)

The app is on Expo `~54.0.38`, React Native 0.81.5, expo-modules-core 3.0.30. Findings:

- **A local Swift module is proven here.** `modules/openslate-text-recognition` is an autolinked local Expo module (`expo-module.config.json`, a podspec with iOS 15.1, `requireOptionalNativeModule` in `index.ts`, a test that the native files are tracked by git). The new `modules/openslate-household-sync` copies that shape. CloudKit, UIKit and CoreImage are system frameworks (`s.frameworks = 'CloudKit'`), so no third-party pod is added.
- **iOS 15 is enough.** Zone-wide sharing (`CKShare(recordZoneID:)`) and `encryptedValues` need iOS 15; the pods already target 15.1.
- **Entitlements and Info.plist come from a config plugin.** `scripts/ios-device-install.sh` runs `expo prebuild --clean` every time, so hand edits to `ios/` do not survive (section 6.1). The module ships `app.plugin.js`, referenced from `app.config.ts`, which adds the iCloud entitlements and `CKSharingSupported = true` (section 6).
- **The invitation callback needs an AppDelegate hook.** When a person taps an invitation link, iOS calls `application(_:userDidAcceptCloudKitShareWith:)` on the app delegate. The generated `AppDelegate.swift` subclasses `ExpoAppDelegate`, and expo-modules-core 3.0.30's `ExpoAppDelegateSubscriberManager` does not forward that method (checked in `node_modules/expo-modules-core/ios/AppDelegates/`; `ExpoAppDelegate.swift` only has `// TODO: - Handling CloudKit Invitations`). The app has no scene manifest, so the app-delegate method is the one iOS calls. The config plugin therefore adds that method to `AppDelegate.swift` with `withAppDelegate`. The method only hands the `CKShare.Metadata` to the module, which keeps it in a static slot. It does not accept the share: the person confirms first (7.4, step 2), and only then does JavaScript call `acceptInvitation`, which runs `CKAcceptSharesOperation`.
- **Cold start.** A tapped link often launches the app. iOS then calls the method before JavaScript runs, and an event sent with no listener is dropped. So the slot, not the event, is the source of truth: the root layout calls `takePendingInvitation()` when it mounts and when the app returns to the foreground, and the `onInvitation` event only wakes a screen that is already open. An invitation the person has not confirmed lives only in memory; if the app is closed before that, tapping the link again brings it back.
- **A fallback that needs no hook.** The join screen also accepts a pasted invitation link (or one opened from a QR code). The module resolves it with `CKFetchShareMetadataOperation(shareURLs:)`, holds it the same way, and accepts it after the person confirms. If the AppDelegate hook ever breaks after an Expo upgrade, joining still works.
- **Presentation on iPad.** `UICloudSharingController` is presented from the root view controller as a popover anchored to the Invite button, as the share sheet already is elsewhere.
- **Expo Go, simulator, tests.** In Expo Go and on Android the module is absent and Settings, Household sharing says that sync needs the installed app. CloudKit works in the simulator with an iCloud account signed in, but accepting a share between two Apple IDs must be tested on devices (section 16.5).
- **Expo upgrades.** The AppDelegate insertion is the fragile part, in three ways, each with a guard:
  - A test reads the plugin's output against a fixture `AppDelegate.swift` (as `native-patch.test.ts` guards the expo-calendar patch).
  - If a later expo-modules-core implements the method in `ExpoAppDelegate`, the inserted method needs `override` and the build breaks, which the fixture test cannot see. A second test reads the installed `expo-modules-core/ios/AppDelegates/*.swift` and fails when they mention `userDidAcceptCloudKitShareWith`, so the upgrade pull request must switch the plugin to an `ExpoAppDelegateSubscriber` (or add `override`) before it merges.
  - Apple's TN3187 says the UIScene life cycle becomes mandatory in a later SDK. Once the app has a scene manifest, iOS calls `windowScene(_:userDidAcceptCloudKitShareWith:)` on the scene delegate instead, and the plugin needs that path. The config test (13, rule 6) fails when the final Info.plist gains `UIApplicationSceneManifest`, so the switch cannot happen silently; the paste-link fallback keeps joining usable meanwhile. The plugin also fails the prebuild itself when the real Info.plist has `UIApplicationSceneManifest` or the AppDelegate configures scenes (`SceneDelegate`, `configurationForConnecting`), because introspection starts from Expo's built-in Info.plist template rather than the generated one.

Verdict: feasible on SDK 54 with one local module (estimated 600 to 800 lines of Swift) and one config plugin.

## 6. Entitlements, container and build setup

The config plugin adds, only when the build flag is set:

| Key | Value |
| --- | --- |
| `com.apple.developer.icloud-container-identifiers` | `["iCloud.com.openslate.app"]` |
| `com.apple.developer.icloud-services` | `["CloudKit"]` |
| `com.apple.developer.icloud-container-environment` | `Production` (see below) |
| Info.plist `CKSharingSupported` | `true` |
| Info.plist `OpenSlateICloudContainer` | the container (phase 2: tells the module which container to open; a build without it has no container and every call answers `notConfigured`) |

Nothing else: no `CloudDocuments`, no key-value store identifier, no new background mode, no change to `aps-environment`.

- **Build flag.** `OPENSLATE_ICLOUD_SYNC=1` turns the plugin on. Without it the generated project claims no iCloud entitlement (section 6.1), and Settings, Household sharing says this build has no sync. `scripts/ios-device-install.sh` passes the flag through and refuses it together with `FREE_ACCOUNT=1`, because personal teams cannot sign the iCloud capability (the script already removes `aps-environment` for them). Once the owner has finished the portal steps and the device checklist, a later pull request can make the flag default to on for the owner's bundle id.
- **Container per team.** The container belongs to the team in `eas.json` (`KNGB46K68M`) and the bundle id `com.openslate.app`. A fork that builds with another team or `BUNDLE_ID` sets `OPENSLATE_ICLOUD_CONTAINER` to a container of its own; the plugin refuses to add the default container to a different bundle id.
- **Environment.** CloudKit keeps Development and Production data apart. Builds installed by the script are development-signed and would use Development by default, while TestFlight and App Store builds use Production. If the household moved from one to the other, its data would seem to disappear. The plugin therefore pins `com.apple.developer.icloud-container-environment` to `Production` from the first build, and the owner deploys the schema to Production before the first device test (section 18). This must be confirmed on a device in phase 3, the first phase that makes a CloudKit call (16.5, item 2; section 19).
- **The environment key is fragile.** `@expo/prebuild-config` applies the `expo-document-picker` plugin automatically (the package is a dependency), and that plugin's entitlements step always removes `com.apple.developer.icloud-container-environment`; with `ios.usesIcloudStorage` set it would also add `CloudDocuments` and the key-value store. The key survives only because the household-sync plugin's entitlements step runs after it. So the entitlements are written only by the household-sync plugin's `withEntitlementsPlist` step, never through a static `ios.entitlements` in `app.config.ts`; `ios.usesIcloudStorage` stays unset; and the config test checks the final entitlements after every plugin has run, not the evaluated `app.config.ts` (13, rule 6). Otherwise a tidy-looking move into static config would silently drop the key, development builds would use Development, and the household would seem to vanish on TestFlight.
- **Schema.** Because every build is pinned to Production, no development run can create the record types (CloudKit creates them on first save only in Development). They come from `modules/openslate-household-sync/cloudkit-schema.ckdb`: the owner imports the file into the Development environment with `xcrun cktool import-schema` (or in the CloudKit Console) and then deploys it to Production in the Console (section 18). The three record types of section 4.1 never change for protocol version 1.

### 6.1 Where the entitlements really come from

`apps/mobile/ios/` is generated and ignored by git (`apps/mobile/.gitignore` has `/ios/`). `scripts/ios-device-install.sh` runs `expo prebuild -p ios --clean` on every install, which rebuilds `ios/OpenSlate/OpenSlate.entitlements` from `app.config.ts` and its plugins. Two sources of truth decide whether a build can use CloudKit, and a build can use it only when both allow it:

| Where | What it decides | Kept in |
| --- | --- | --- |
| The App ID in the Developer portal: the iCloud capability with CloudKit, and the container assigned to it | What a provisioning profile allows | Apple's servers |
| `app.config.ts` and the household-sync config plugin, with the build flag | What the app claims | This repository |

A profile that allows iCloud while the app claims nothing is normal and gives no CloudKit access. Turning on iCloud in Xcode's Signing & Capabilities with automatic signing changes both at once: it registers the container and enables the capability on the App ID (section 18, steps 1 and 2, which persist), and it writes the keys into the generated entitlements file (which the next `expo prebuild --clean` discards). So a local checkout's generated `OpenSlate.entitlements` can list `com.apple.developer.icloud-services` `[CloudKit]` and the container while the repository claims nothing. A file written by Xcode also lacks the Production environment key, so a build made from it would use the Development environment.

The statement "without the flag the build claims no iCloud entitlement" is about what `expo prebuild --clean` generates from the repository. The config test checks that (13, rule 6), and the device checklist checks the installed app with `codesign -d --entitlements - --xml <path to OpenSlate.app>` (16.5, item 1). `scripts/ios-device-install.sh` runs the same check, key by key, before it installs, and stops on empty output.

## 7. Invite and join flow

### 7.1 Does the second parent get an email when she is added?

Not automatically, and not from OpenSlate, which has no server and sends nothing. When the owner taps Invite on the wall iPad, Apple's sharing sheet opens. The owner adds her by the email address or phone number of her Apple ID and sends the invitation through Messages, Mail, AirDrop or Copy Link. That message is sent from the owner's own Messages or Mail account. She then taps the link on her iPhone. (Whether iOS also sends a notice of its own is checked on the device in phase 4; the flow does not depend on it.)

### 7.2 Owner turns sync on (wall iPad)

1. Settings, Household sharing. The screen is an admin area gated by the PIN like Backup & Restore (`lib/pin-guard.ts`). It says, in plain words: the household is stored in the owner's iCloud account and shared only with the people invited; Apple stores it; OpenSlate has no server and cannot see it; sync is off until turned on; the PIN and device settings stay on each device; secret calendar subscription addresses are shared too (section 15).
2. Turn on. The app checks `accountStatus`. If no iCloud account is signed in, it explains how to sign in (the Settings app) and stops.
3. If the private database has no `household` zone, or the zone has no `Meta` (a crash between the two calls), the app creates what is missing: the zone, then `Meta` with `ready` 0, `uploader` this device's `device_id` and `heartbeatAt` now, using a save that fails if a `Meta` already exists. If it fails (another device with the same Apple ID got there first), the app does not upload and goes to step 4. Otherwise, before any row is saved, one transaction sets kv `sync.enabled` to `1`, a new `sync.epoch`, `sync.zone` and the resume marker `sync.upload`. From then on the upload belongs to the scheduler: while the marker exists, every scheduled run resumes the upload instead of running a sync cycle (8.8), so a crash, a reboot or closing the app never strands it. The upload sends every row of the synced tables as a snapshot (8.1, step 6), with progress while the screen is open, and sets `Meta.ready` to 1 at the end.
4. If the zone already has a `Meta` (sync was on before, or another device with the same Apple ID created it):
   - `Meta` is ready: the app asks which copy to keep (section 11.2).
   - `Meta` is not ready and names this device as `uploader` (this device's upload was stopped by Turn off, Erase all data, or a crash before step 3's transaction): the upload starts over through the Replace mechanism (11.2), which reuses what already reached iCloud and deletes what this device no longer has. Nobody else depends on the zone yet, because nobody can join a household that is not ready (12.4).
   - `Meta` is not ready, names another device, and `heartbeatAt` is less than 10 minutes old: "Another device is uploading the household. Try again when it has finished." Nothing changes.
   - `Meta` is not ready and `heartbeatAt` is older: that device's upload stopped (it was turned off, erased or reinstalled, which gives it a new `device_id`). The app offers Replace iCloud with this device's data (11.2, confirmation and PIN) and Delete the household from iCloud (confirmation and PIN), after which Turn on starts afresh. Use the household in iCloud is not offered: the household there is incomplete.
5. Sync is on from step 3's transaction, or from the join or Replace chosen in step 4. The scheduler runs ordinary cycles once the upload's marker is gone.

### 7.3 Owner invites the second parent

1. Household sharing, Invite a parent. The app creates the zone-wide share if there is none (`publicPermission` none; title: the household name) and presents `UICloudSharingController` with `availablePermissions = [.allowPrivate, .allowReadWrite]`, so the sheet does not offer "Anyone with the link". When the sheet closes, and at the start of every sync cycle on the owner's device, the app reads the share's `publicPermission`. If it is not none (changed on another device or by another build), the app sets it back to none and shows a warning.
2. The owner adds her by her Apple ID email or phone number, leaves the permission at "Can make changes", and sends the invitation by Messages or Mail, or copies the link.
3. In person, the owner can instead tap Show QR code after adding her. The QR code holds the same share link (generated on the iPad with CoreImage). She scans it with the iPhone Camera app. A QR code alone cannot let anyone in: the share is never public (step 1), so only people added in step 2 can open the link.

### 7.4 The second parent joins (iPhone)

She needs OpenSlate installed on her iPhone first. The app is not in the App Store yet, so the owner installs it from source on her phone or through TestFlight (section 18). Her phone must be signed in to iCloud with the Apple ID the owner invited.

1. She taps the link in Messages or Mail (or scans the QR code). iOS opens OpenSlate, and the AppDelegate hook hands the invitation to the module, which holds it, even when the tap launched the app (section 5). If the hook did not fire, she opens OpenSlate, chooses Join a household (on the welcome screen of a fresh install, or in Settings, Household sharing) and pastes the link.
2. OpenSlate shows: "Join <household name>, shared by <owner name>? The household's calendar, chores, lists and meals replace what is on this iPhone." The owner's name is the share owner's identity as iCloud reports it (`Invitation.ownerName`), not the title, which whoever sends the invitation chooses; so a household made to look like the wall iPad's still shows who really shares it. On a phone that already has a household, it offers Back up first, asks for its PIN if one is set, and says that this phone's albums and photos go with its old household (until phase 5, the household's photos are not shared). On a fresh install there is nothing to replace and onboarding is skipped.
3. Only after she confirms does the app accept the share. It then checks the household before changing anything: `Meta` has a protocol version this app knows and is ready, no record has a newer sync shape, and the `households` record named by `Meta.householdId` passes validation on this phone (for example, its timezone is one this iOS knows). If a check fails, it stops with a message ("Update OpenSlate" or "Update iOS"), and the phone's data is untouched. Otherwise it fetches the whole zone and installs it through the sync engine (section 12.4), not through backup restore.
4. "Who are you?": the existing profile picker, plus Add me. She picks or adds her own member (role admin). Her choice is kv `current_member_id`, which stays on her phone. A `current_member_id` that names a member of the joined household is kept (re-joining the same household), so the picker is skipped.
5. Her own PIN, if her phone had one, stays: joining never touches the Keychain (section 10). The wall iPad's PIN never reaches her phone.

### 7.5 Another device with the same Apple ID

A device signed in to the owner's Apple ID (for example the owner's own iPhone) needs no invitation: Turn on finds the existing `household` zone in the private database and offers to join it, with steps 2 to 5 above. This uses the same join pipeline (12.4) and lands in phase 3, before invitations.

### 7.6 People

Household sharing lists the participants with their name as iCloud reports it and their status (invited, joined). The owner can remove a participant; that phone keeps its local copy and stops syncing (section 11). In v1 only the owner can invite or remove people.

## 8. Sync protocol

### 8.1 Use of change_log (push)

`change_log` is used as the header of `lib/db/migrations.ts` describes, with these refinements:

1. **Collect.** First, a deletion this device made also deletes the records it holds only in quarantine that reference the deleted row (8.4, cascades). Then `high = max(seq)`. Read every row with `seq <= high` for the tables in the synced set (8.7; until phase 5 that leaves out `albums` and `media`, whose entries wait), and collapse by `(table_name, row_id)` keeping the last op. For `I` and `U` read the current row (if it is gone, treat it as `D`); for `D` send a delete of `<table>:<row id>`.
2. **Order and batch.** Saves go in foreign-key order (`SYNCED_TABLES` order; inside `events`, series masters before their exceptions), then deletes in reverse order (children first). Rows that reference each other (an album and its cover photo, phase 5) go in the same batch. Each record is built with the codec, carries the stored system fields from `sync_records`, and is saved with `ifServerRecordUnchanged`, in atomic batches of at most 200 (4.2): a batch is saved whole or not at all.
   - **Natural keys change hands.** A row can take a natural key (8.5) that a row this device deleted held before: a member removed from an event and added again (a new `event_members` id), a pantry item deleted and added again under the same name. The log does not say which deleted row held the key, so for each table with a natural key, that table's pending deletions (with its children's deletions ahead of them, as for every delete) are sent ahead of the table's first save: in the same atomic batch when they fit, otherwise in the batches just before it, which step 3 keeps in order. Another device therefore never receives a key's new holder without the old holder's deletion. A meal's linked event and an event's member rows never move to another parent, so sending their deletions early cannot cascade away a moved row on another device.
   - **Moves before new keys.** Within a natural-key table, the saves of records already in the cloud (a dinner moved to another day, a pantry item renamed) go ahead of the saves of new rows (a new dinner on that day), masters still ahead of exceptions. Otherwise, across a batch boundary or a halving, another device would receive the new row while it still has the old version of the moved one on that key, and fold the two (8.5).
   - **Swaps and chains go as one group (#292).** The log keeps no row data, so the push cannot tell which save of a record already in the cloud frees the key that another one takes: two dinners that swap days, a chain of moves (every dinner one day later), a rotation. A natural-key table's saves of records already in the cloud that hold a key therefore go first among that table's saves, as one atomic group (the batch item's `group`, as for Replace's movers, 11.2 step 3): no batch boundary and no halving after `limitExceeded` splits it, so another device receives all of them or none, and never two rows on one key. The group can be larger than a batch, and then goes as a batch of its own, but not larger than one CloudKit request (`MAX_GROUP`, 400 records). New rows of the table come after it. Residual, accepted: when more than 400 such saves are pending in one table, or CloudKit refuses the group as one request (`limitExceeded` for each of its records, as for a request over its size limit), they go by id as before, not held back, and a swap or chain among them that a batch boundary splits can still fold a row away on a device that pulls in between. Removing that would need each row's last acknowledged key, a column in `sync_records` (a migration at the next free version); it is not worth a schema change for edits of that size.
   - **Moves before deletions (#286).** An event's exceptions (overrides) do move: a series split ("this and following", `lib/event-series.ts`) moves the overrides after the cut to a new master and deletes the old master when nothing of the series comes before the cut. The log does not say which master an override had, so every pending save of an override, with every pending save of a series master ahead of them (the new master, and the end of an old master that a split keeps, R2-2; masters already in the cloud first, so the old master lands no later than the new one), goes ahead of the `events` deletions that the rule above sends early (ahead of the first save of `meals` or of `events`). The move therefore reaches the cloud in the same batch as the old master's deletion or in an earlier one, whatever the batch boundaries or a halving after `limitExceeded`, and step 3 stops before the deletion when the move fails. These saves and the deletions sent with them go as one atomic group when they fit in one request (`MAX_GROUP`), so another device never receives the move without the deletion, or without the end of the old series that a split keeps, either (#288): it would otherwise see the override under two masters that both generate its slot, while it has an edit of the override under the old one (8.3, a move survives). The same run and group form whenever a split is pending (a pending save of an override already in the cloud names a master that is not in the cloud and has a pending save here), even with no `events` deletion in the push (#314): a split that keeps the old series deletes nothing. The group then holds every pending save of a series master (the old series' end, the new master, an edit of another series) and of an override (the moves, and edits of other series' overrides), followed by the `events` family's deletions not sent yet (`event_members` deletions, when no `meals` save went first and sent them ahead of it), and they go together. Otherwise the old series' end, sent first, could land in one batch or half while CloudKit refuses another series' save for good in a later one; that refusal holds the split's new master and moves back (step 3), and other devices would see the old series end at the cut without the new one until the refused series goes. Too many for one request, or refused as one (`limitExceeded` for each of them), they go one by one in this order; a batch whose only failures are those of the group just dropped does not count as a failed batch, so the rest goes in the same push. Residual, accepted: then (more than `MAX_GROUP` records in the group, or a request CloudKit halves below the group's size) the old series' end can still land ahead of another series' save that CloudKit refuses for good, and other devices lose the occurrences after the cut until that series goes (an edit of it, or the next app update); and a failure of another kind between them (a transient error, a conflict) can leave the old series' end and the new master in the cloud without the move until a later push. Nothing is lost and every device converges then. A move never lands without the end, since the old master goes first. Removing it would need the push to know which series a split ends, which the log does not keep. Without this, a device that pulls between two batches applies the deletion first, its cascade removes the override, and the override's deletion, pushed by that device, wins over the move (8.4). Masters and overrides never hold a natural key (a meal's event never recurs, CHECK `events_meal_single`), so sending them early never sends a key's new holder ahead of the old holder's deletion. A device that receives the move and the deletion in one pull moves the override before it applies the deletion (8.2 step 5), so the cascade keeps the override's member rows too.
3. **Stop at the first failed batch.** If a batch fails, no later batch is sent in this cycle. Because parents are sent before children, children are deleted before parents, and a held-back row (below) keeps back what depends on it, the cloud never holds a child whose parent this device has not saved, nor a child whose parent this device deleted while its own change to the child waits. The failures in the batch are handled per record:
   - `serverRecordChanged`: resolved through the pull pipeline (step 5, 8.3), and the batch is sent again once in the same cycle, unless the resolution paused the device (a newer shape), which abandons the push. When the server's version of an override names another master than this device's row (a series split on another device), the push first pulls, as for `unknownItem` below: the new master and, once sent, the old master's deletion arrive with it, so the move survives this device's edit (8.3, a move survives) and is not decided without the new master. A record the pull decided (this device's version of it, its tombstone or its quarantined version changed) is not resolved again with the older version the conflict returned, which would bring back an older version or a deleted row: the resend conflicts again with the newer one if it must.
   - `unknownItem` on a save: handled as a pulled deletion (8.4). The push first pulls (8.2), so the deletion arrives with whatever else changed since this device's last pull: an override that a series split on another device moved off the deleted master arrives with it and is moved before the deletion's cascade (8.2 step 5, #286). Applied alone, the deletion's cascade would remove the override here, and its deletion, pushed by this device, would win over the move. A deletion the pull does not bring is applied as before, but only to the version this device had: the device notes each record's change tag before the pull, and if the pull brought a newer version (the record was created again meanwhile, by a Replace), that version stands, whether this device applied it or holds it in quarantine (a stricter build: the quarantine entry has another change tag than the one noted). The batches not sent yet are then rebuilt from the log, so children that the deletion's local cascade removed are not pushed.
   - A code that cannot succeed on a retry: `invalidArguments`, `constraintViolation`, `limitExceeded` for a single record, and in phase 5 `assetFileNotFound`. A save that fails with one is held back and the batch is sent again without it. The codec holds back a row before any save when its record would be over the size limit (4.1) or its record name is not a valid CloudKit name (ASCII, at most 255 characters, not starting with `_`; restore accepts any string as an id, `lib/db/backup.ts`). A held-back record keeps its log entry and is listed in kv `sync.heldBack` with the `seq` of that entry, the code and the app build. The push skips it until the row is edited again (a newer entry) or the build changes, and the status reports it ("1 change on this device cannot be shared"). What depends on it waits with it, keeping its log entries but not listed in `sync.heldBack`, and goes once it is sent:
     - If the held-back row is not in the cloud (no live `sync_records` entry), every pending save that references it waits, and so do the saves that reference those (a new list held back keeps its new items back). Otherwise a turn-off and join would drop the row on this device, and its children would wait in quarantine on every device for a parent that never comes.
     - If the held-back row is in the cloud, its version there may still hold a natural key or reference a row this device deleted. The log keeps no row data, so the push cannot tell which, and decides by table. A row that waits for a held-back row counts the same way. To a fixpoint:
       - In a natural-key table (8.5), every save of a row that holds a key waits: the cloud version may still hold the key that save takes (a dinner moved to Tuesday but held back, a new Monday dinner), and another device would fold the two.
       - Through each `ON DELETE SET NULL` reference of its table, the pending deletions of the referenced table wait: the held-back change can be the update that deleting the referenced row made (a redemption whose reward was deleted), or a move to another row, and the cloud version still names the deleted row. A row whose deletion waits stays in the cloud, so the deletions of the tables it references wait too. `CASCADE` references are not followed (a child of a deleted parent is deleted with it, and a meal's event or an event's member rows never move to another parent), except an override's `recurrence_parent_id`: a series split moves the override to a new master and deletes the old master (step 2), so a held-back or waiting override's version in the cloud may still name the deleted master, and the pending `events` deletions wait too.
       - If a deletion of a natural-key table or of its cascade family waits, the table's key-holding saves wait too: those deletions are sent ahead of the table's saves (step 2), so a key's new holder never goes without its old holder's deletion.
       - If the row is a series master, the pending saves of the overrides whose master is not in the cloud, or has a pending save here (sent, held back or waiting), wait: the held-back change may be the end of the series (`UNTIL` or `COUNT`) that a split moved those overrides off, and another device needs that end to tell the move from a concurrent edit of the override (8.3, a move survives) without relying on clocks. A split's new master is not in the cloud before its moves are, so its moves are among these. The overrides of a master in the cloud with nothing pending here go: a split's new master never reaches the cloud ahead of the old series' end, since masters already in the cloud are sent first (step 2), and while that end is held back the new master waits with its moves (below), so the held-back change cannot be the end of a series they are moving off (R2-1). Meanwhile a split waits whole: a new master that a pending override already in the cloud moves to (a split's), and every pending save of a series in the cloud that ends (`UNTIL` or `COUNT`, as the old master a split keeps always does), wait with the moves, since the push cannot tell which of those series the split ends. Sent ahead, the new master would be in the cloud at the next push, and the moves after it would no longer look like moves; the old series' end sent alone would take the moved occurrences off other devices until the rest goes. Unrelated new series, and edits of series that do not end, still go; edits of another series that ends wait while the split waits (F2, accepted). Narrowing those to the series whose rule, without its end, generates a moved override's slot would miss every split that also moves the time or the day (the moved slots shift with it): that old series' end would then go alone, and other devices would lose the occurrences after the cut until the held-back row goes. A delayed edit, counted in `savesWaiting`, is the lesser harm.
       `sync.status` counts the saves (`savesWaiting`) and the deletions (`deletionsWaiting`) that wait. The screen must show both with the held-back message, since one held-back row can keep back many changes (one dinner too large holds back every dinner change), and Turn off must warn that these changes are lost: the join after a turn-off replaces the synced tables and their log entries (11.1, 12.4).
     - A deletion is never held back: a held-back child deletion would let its parent's deletion, sent after it, leave the child in the cloud without its parent, and the push cannot tell a deleted row's parent. A deletion that fails with one of these codes is handled as any other failure: the push stops, and the next cycle sends it again. If the same deletion is refused on 3 cycles that sent it, or again after an app update, the device pauses (`deletion_refused`, with `sync.status.pausedRecord` naming the record; pulls go on), until CloudKit takes it. This protocol expects no such code for a deletion (a record name that is not valid is acknowledged locally without being sent); 16.5 item 17 checks it against CloudKit.
   - Any other failure waits for the next cycle and at least its `retryAfterSeconds`.

   Once a batch's failures are handled, the rest of the push is planned again from the log with `high` moved to the log's end, so what the resolution logged goes in this push, ordered with the rest: a merged override (8.3) ahead of its old master's deletion, the deletion of a child the orphan rule logged with its parent's.
4. **Acknowledge per batch.** When a batch is saved, one transaction deletes each of its rows' log entries with `seq <= high`, updates `sync_records` (change tag, system fields and stamp; a tombstone for a delete), and drops the quarantine entry of each saved record (8.6). The transaction first checks the sync epoch (8.10). Rows of a failed batch keep their entries, except those the failure result lists as saved by an earlier half (4.2), which are acknowledged; the same when a later half failed as a whole and the error carries them. (The header's single `DELETE FROM change_log WHERE seq <= :high` would lose the rows of a batch that failed.)
5. **Resolving a push conflict** re-reads the local row and its pending entries inside the transaction, because the person may have edited the row while the push was in flight. It drops only entries with `seq <= high`; an edit made during the push has a larger `seq` and is pushed next. The server's record goes through the pull pipeline in that transaction, as 8.3 describes: gate, validation and quarantine, natural keys and references, then the write and its bookkeeping.
6. **First upload.** `Meta` exists with `ready` 0 and this device as `uploader` before anything else is saved, and one transaction then writes `sync.enabled`, a new epoch and the resume marker kv `sync.upload` with `high` (7.2, step 3). The engine uploads every row of the synced tables in foreign-key order, moves the marker forward in the acknowledgement transaction of each saved batch, and refreshes `Meta.heartbeatAt` at most once a minute. A row held back during the upload (step 3) gets a new log entry above `high` and is listed in `sync.heldBack`, and a row that references a held-back row not in the cloud (or one waiting for it) waits with it: it gets a new log entry above `high` only, so the ordinary push sends it once the held-back row is sent. In a Replace, a row's record already in the zone counts as in the cloud. A held-back or waiting row whose record stays in the zone gets that record's change tag, system fields and stamp in `sync_records`, so the push later overwrites it without a conflict and applies the rules of step 3 to it; and if its table has a natural key, the rest of that table's key-holding rows wait from then on (kept in the marker, `waitTables`). A Replace sends a natural-key table so that no row sent before the hold takes a key that the held-back row's record still holds (11.2 step 3). While the marker exists, the scheduler runs this upload instead of a cycle (8.8), so it resumes after a crash, a reboot or a closed app. Each run first reads `Meta`. If it no longer names this device as `uploader` (another device replaced the household after this one stopped, 7.2 step 4), or a heartbeat save conflicts for the same reason, the device stops uploading, turns sync off with a notice ("Another device replaced the household in iCloud") and keeps its data. If the zone is gone, 8.9 applies. A batch that was saved but not yet marked comes back as conflicts with this device's own versions, which rule 2 of 8.3 recognises. At the end the engine sets `Meta.ready` to 1, then one transaction deletes the synced tables' log entries with `seq <= high` and removes the marker. A run that finds `Meta` ready and naming this device does only that transaction. Edits made during the upload have a larger `seq` and are pushed next. Turning off, Erase all data or a reinstall during the upload leaves `Meta` not ready; 7.2 step 4 says how the household gets out of that state. A Replace (11.2) runs the same way, with the marker's `mode` set to `replace`.

`compactChangeLog()` at startup stays as it is. While sync is off the log keeps recording, bounded by compaction to one entry per row.

### 8.2 Pull and apply

A pull resolves before it writes. Unique keys and references, which SQLite would reject for the whole statement or the whole transaction, are resolved before any row is upserted, on the buffered records and the local rows left after the batch's deletions; a CHECK is caught per row (step 5). A record that cannot be written yet is held in a device-only quarantine, never skipped for good and never turned into a delete.

1. **Fetch.** First the database changes since `sync.tokens.db` (`fetchDatabaseChanges` on this device's private or shared database), to notice a deleted or purged `household` zone (8.9). Then the zone's changes since `sync.tokens.zone`, page by page, until `moreComing` is false. All pages are buffered before anything is applied, because a child row can arrive in an earlier page than its parent. Records of type `cloudkit.share` are ignored.
2. **Gate.** Nothing is applied and nothing is pushed, and the device pauses, when:
   - `Meta.proto` is newer than the app knows, or any record has a `shape` above this build's `SYNC_SHAPE_VERSION` (8.7): "Update OpenSlate on this device to keep syncing" (`newer_shape`);
   - a `households` record has an id other than this device's `households` row, a changed `Meta` names another `householdId`, or the batch deletes this device's `households` row (after a Replace with another household's data, 11.2, or from a damaged participant): "This device belongs to a different household" (`household_mismatch`). A deletion of the `households` row would cascade to every table, so it is never applied; the person chooses Use the household in iCloud or turns sync off.
3. **Decode and validate.** Each `Row` is upgraded to this build's shape with the row upgrades (8.7) and checked with the row validator (8.6). A record that fails goes to quarantine as `invalid`.
4. **Resolve before writing**, inside the apply transaction, which first checks the sync epoch (8.10):
   1. The conflict rule (8.3) and delete wins (8.4) decide whether each record is applied, ignored or merged (the sticky member merge, 8.4). A pending deletion that this device derived from a deleted parent does not count as a local deletion here (#321): the deletion of a record it holds only in quarantine (no row here and no live `sync_records` entry, so no person here ever had it) whose quarantined version references, through `ON DELETE CASCADE`, a row known to be deleted here (the orphan rule's overrides below, and the quarantine cascade of 8.4, #291). A newer version of such a record goes through the steps below as if nothing were pending, and step 6 keeps the deletion only while the record still goes with a deleted parent.
   2. Natural keys (8.5), after this batch's deletions: the deletions decided in 4.1 are written first (step 5), so the lookup sees the local rows as they are after them, and a row this batch deletes, or that a deletion removes by cascade, never holds a key. Each record that will be written is then looked up by its natural key among those rows and the other records of the batch. The table's rule picks the winner. A losing incoming record is not written, a losing local row is deleted, and either way the loser's delete is logged so that it reaches the cloud.
   3. References: for every foreign key (`PRAGMA foreign_key_list`) of every record that will be written, the parent must exist after the batch. If the parent is known to be deleted (it has a tombstone, this batch deletes it, or it is an incoming record that lost its natural key in 4.2 and is never written, as a losing meal is for its linked event), the orphan rule applies (8.4); an override that this device does not have is also held in quarantine until its deletion is sent (8.4, #321). A tombstone does not count when a version of that row waits in quarantine here (8.6): the row was created again (a Replace brings back a row its device has, 11.2), and this device cannot apply that version yet, so the child waits for it as for an unknown parent. Any such version counts, whatever its stamp: applying or acknowledging a deletion drops the record's quarantine entry, so an entry next to a tombstone came after the deletion, and a stamp only compares clocks (the version before the deletion may carry a later one). If the parent is unknown, the record goes to quarantine as `parent_unknown`. This repeats until nothing changes, because a parent held in quarantine makes its children unknown too.
5. **Write**, in the same transaction, with `PRAGMA defer_foreign_keys = ON` and in foreign-key order: deletions first, before the natural-key lookup of step 4.2 (local `ON DELETE` actions run as usual), then upserts.
   - **A move goes before a deletion's cascade (#286).** An override whose version in this batch (or a newer version waiting in quarantine, 8.5, read with the row upgrades of its shape, 8.7) names another master than the local row does, while this batch deletes the local row's master, first takes that version's master: an override a series split moved to its new master (8.1 step 2). It takes the new master when this device has it or the batch writes it, and no master otherwise. The deletion's cascade then removes neither the override nor its member rows, and the upsert writes the rest of its version. An override's master (`recurrence_parent_id`) is the only reference treated so, because it is the only `CASCADE` reference that moves; a meal's event, an event's member rows and a list's items never move, so a version that names another parent there is written by the usual steps (a natural-key collision is a fold, 8.5). The adjustment runs in a savepoint, and a row SQLite refuses it for goes with the cascade as before, so a damaged or hostile record cannot stop a pull. The version that moves the row can also be one that loses to a pending local edit here (8.3 rule 4, #288): the local edit wins on every other column, keeps its log entry, and its push carries the new master (and the original start a split moves with it, `original_start`). If the version is not written in the end (it waits in quarantine, 8.6), the row keeps the adjusted master until it is, and the adjustment itself is not pushed: the transaction's log entries for the row are dropped, while a pending local edit's entries stay and are pushed with the adjusted master.
     - **No master here (#289).** When the new master is not here (it waits in quarantine, or the batch deletes it too), the row gets none, so the override shows as a single event meanwhile, and kv `sync.detached` keeps the master its version names. The push sends that master in place of none, so an edit the person makes to the row meanwhile does not detach the override on every device. Every apply settles the entries. First, any version of the row the batch saw: a written one (with a master or none) ends the entry, and a newer one held in quarantine sets it to the master that version names (none ends it), so a second split elsewhere is followed. Then a row whose master is here again takes it back, which is not pushed (the cloud's version names it already), whether or not the row's own version still waits in quarantine; a row whose master is known to be deleted goes with it by the orphan rule (8.4), and its deletion is pushed; an entry goes once its row is gone or has a master again. For the rule above, such a row counts as under the master its entry names. Writes are `INSERT ... ON CONFLICT (id) DO UPDATE` with every column, never `INSERT OR REPLACE`, and carry the remote `updated_at`, so the touch trigger leaves it alone. Each upsert runs in its own savepoint: a CHECK failure undoes only that row, which goes to quarantine as `invalid`, and the records not yet written are resolved again (step 4.3). `PRAGMA foreign_key_check` must then be empty. If it is not, the transaction rolls back and the pull runs once more with the offending records quarantined from the start; a second failure is a bug, reported as a sync error, and nothing is half applied.
6. **Bookkeeping**, in the same transaction:
   - Echo removal by identity: delete the log entries this transaction wrote for rows that were written or deleted exactly as received. A recomputed derived column (`pantry_items.name_key`) does not count as a difference, so two devices on different pantry key versions never push a row back and forth. Every other entry the transaction wrote stays and is pushed: folds, sticky merges, the orphan rule, and local cascades to rows the batch did not delete.
   - `sync_records`: the change tag, system fields and stamp of every applied record; a tombstone for every deletion.
   - A derived deletion (step 4.1) is dropped when the batch writes a version of its record, or holds one in quarantine for another reason (a stricter build, a parent not here yet) that references no row known to be deleted here; one the orphan rule holds again keeps it. A series split elsewhere that moved the override to a master that holds therefore survives this device's deletion, and so do the override's member rows, whose versions waited here with it.
   - Quarantine: an entry is dropped when this device applies any version of the record or its deletion (a version that is held too replaces the entry), as 8.6 says. `parent_unknown` entries whose parent now exists, or is now known to be deleted, go through steps 3 to 6 again, with the stamp check of 8.6.
   - The new change tokens. Data, bookkeeping and tokens commit together, so a crash repeats the whole pull.
7. **After commit:** `emit(table)` for every table touched, so the screens and the notification scheduler refresh.

### 8.3 Conflicts: last write wins per row

Each version of a row carries a **stamp**: `<time>|<device_id>`, where time is an ISO-8601 UTC instant with milliseconds. When a device pushes a row it sets `time = max(row.updated_at, previous stamp time + 1 ms)`, where the previous stamp is the one stored in `sync_records` for that row (the version this edit replaced). Stamps compare as strings: time first, then `device_id` (kv `device_id`, a random uuid) as the tie-break. The `+ 1 ms` makes the stamp a per-row hybrid logical clock: an edit always outranks the version it was made on, even when this device's clock is behind the device that wrote that version. No full hybrid logical clock is needed, because CloudKit's change tags already tell a sequential edit from a concurrent one; the stamp only decides between truly concurrent edits.

The rule for a pulled record R of row X:

1. If `sync_records[X].change_tag` equals R's change tag, R is this device's own version coming back. Ignore it.
2. If R's stamp equals the stamp this device gives X's current local row (same time, this device's `device_id`), and R's row equals X's current local row column by column, R is this device's own save whose acknowledgement was lost (a crash between save and acknowledgement, or an interrupted first upload). Store R's change tag and system fields and drop X's pending entries; the row is already right. The stamp alone does not identify the version: `sync_records` keeps the stamp of the last acknowledged version, so on a device whose clock is behind, an edit made after the unacknowledged save gets the same stamp (that stamp + 1 ms). Such an R falls to rule 4, which keeps the local edit, and the edit is then pushed.
3. Otherwise, if X has no pending entry in `change_log`, accept R: apply it and store its change tag, system fields and stamp.
4. Otherwise both devices changed X concurrently. Compare R's stamp with the stamp the pending local edit would get. If R wins, apply R and drop X's pending entries. If the local edit wins, keep it and store R's system fields, so the next push overwrites R without another conflict. In both cases the sticky member rule (8.4) can change the result, and the merged row is then pushed. One exception: if R's stamp is one this device recorded as sent for X and never saw acknowledged, and R's row is not X's current local row, R is an earlier save of this device whose acknowledgement was lost, and X was edited here after it. The local edit wins whatever the stamps say: after the clock steps back, the edit's stamp can be older than R's, and comparing would revert the person's last edit to the version before it. The push records the stamps of a batch's saves in kv `sync.inflight` before it sends the batch and forgets them when it acknowledges them, and when the request certainly saved them not: the records a failed atomic batch answered for, and every save of a call CloudKit refused whole or that never left the device (no network), except what an earlier half of a halved call saved, which the error carries and the push acknowledges (4.2). A request that saved nothing forgets only the stamps it carried, by record and stamp: an earlier send of the same record whose answer never came may be in the cloud, and keeps its stamp. After an answer that never came (`responseLost`: CloudKit's `networkFailure` or `serverResponseLost`, or a native call that timed out) the stamps stay: the request may have been applied. The device id in the stamp is not enough: a phone restored from an iOS backup of another has the same `device_id` and stale pending entries, and must not roll back the edits that device made after the backup.

**A move survives a concurrent edit (#288).** An override's master (`recurrence_parent_id`, with the `original_start` a split moves with it) merges like the sticky member removal (8.4). When two versions of an override name different masters, the merged row takes every other column from the version the rules above pick, and the master from:
- the version whose master holds (here, or written by the batch, and not deleted by it) when the other's master is known to be deleted (a tombstone, a pending local deletion, or this batch deletes it). This holds for any version that is written, rule 3 included: a version saved without the split (a local edit that won before its device saw the deletion, a Replace's save) does not take the override down with a master that a split deleted, on any device that has the moved row. On the replacing device itself the row is under the old master (a Replace overwrites, 11.2 step 3), so if another device deletes that master while the Replace runs, the deletion's cascade removes the row there and its deletion is pushed (delete wins, 8.4): accepted, as a Replace's choice to discard what changed elsewhere;
- otherwise, for two concurrent versions (rule 4) whose masters both hold, the version whose master still generates its slot (its `original_start`, `isSeriesOccurrence` in `lib/recurrence.ts`). A series split that keeps the old series ("this and following", `lib/event-series.ts`) ends it (`UNTIL` or `COUNT`) before the moved slots, so the version that still names it no longer fits it; this reads only the rule, so it does not depend on any device's clock. When both or neither fit, the master created last wins (a split creates the new one), then the larger id. A split that deletes the old series (one that starts at or before it, backward or at the same start) falls under the first case once the deletion is here, and the push sends the moves with that deletion as one group (8.1 step 2); `created_at` decides only while that deletion waits behind a held-back row, or when the group does not fit in one request, and is right as long as the devices' clocks are closer than the time between the series' creation and the split.

A winning R that takes the local master gets a new stamp (`max(now, R's time + 1 ms)`), and the merged row is pushed; a winning local edit that takes R's master keeps its log entry and is pushed with it. Every device that sees both versions computes the same master, so the move of a split survives a concurrent edit of the override made without it, which would otherwise put the override back under the old series (ended before its slot, or deleted, which takes the override and its member rows with it). When R cannot be applied here (8.6), the local version is kept and pushed over R instead, as for the sticky member removal, and a master that is not here is not compared (the push pulls first on such a conflict, 8.1 step 3).

A push that gets `serverRecordChanged` resolves the server's record R as a pull would, not with the comparison alone. Inside the resolution transaction (which checks the epoch, 8.10), R goes through 8.2 steps 2 to 6:

- Gate (step 2): if R has a newer shape (or is a `households` record of another household), the device pauses as for a pulled record and abandons the push: nothing more is sent in this cycle, nothing in R's batch is acknowledged, and the pending entries stay. A resend would otherwise drop R's newer columns (8.7). The next pull receives R again and keeps the pause.
- Validation and parents (steps 3 and 4.3): an R that fails validation here, or whose parent is unknown here, goes to quarantine. Rules 2 to 4 still decide on R's stamp, which is a plain field. If R wins, X's pending entries with `seq <= high` are dropped and nothing is written: the row stays as it is here until a version arrives that this device can apply, or the quarantine recheck applies R (8.6). `sync_records` keeps the version this device had, so that recheck sees R as newer. If the local edit wins, R's system fields are stored and the local row is sent again, overwriting R; acknowledging that save drops the quarantine entry. The sticky member rule (8.4) still holds for an R that cannot be applied: when R wins but the local version of a member is removed and R is not, the removal is kept and pushed over R, as if the local edit had won (dropping it would let the recheck bring the member back); when the local version wins and R is removed, R's `deleted_at` is written into the local row, which is pushed.
- Otherwise rules 1 to 4, the natural keys (step 4.2) and the references (4.3) are resolved, and the result is written with its bookkeeping (steps 5 and 6), exactly as in a pull. The batch is then sent again without the records whose entries were dropped.

Without this, an R that this device cannot write would fail with the same CHECK, foreign-key or unique error in every cycle and, because the push stops at the first failed batch, block every later batch. Both sides use the same pure functions, so every device reaches the same winner.

Consequences, accepted for a family: concurrent edits to different fields of the same row keep only one of them (renaming a chore on the phone while ticking it done on the iPad). Rows that are naturally separate never conflict: two people adding items to the same list create separate `list_items` rows.

### 8.4 Deletes, tombstones and orphans

- **Missing is not deleted.** The engine never infers a delete from a row it has not seen. When this device pushes or applies a deletion, it keeps the row's `sync_records` entry as a tombstone (`deleted = 1`, with the time). Tombstones are how a device knows that a parent was deleted, as opposed to not yet arrived. They are dropped after 180 days by the startup compaction and, because the wall iPad rarely restarts, also after a successful cycle at most once a day. CloudKit's change feed still reports every deletion to every device; the tombstone keeps that knowledge on the device after the feed has moved on.
- **Members** are soft-deleted (`members.deleted_at`). That is an update and syncs as one. In a conflict (8.3, rule 4) a non-null `deleted_at` is sticky, and the merge is a fold that is pushed: when the two concurrent versions of a member disagree on `deleted_at`, the merged row is the winning version with the non-null `deleted_at` (the winner's if both are set). A sequential edit that clears `deleted_at` is not a conflict and applies as usual.
  - R wins and the local version was removed: the device writes R with the local `deleted_at`, gives it a new stamp (`max(now, R's time + 1 ms)`) and keeps its log entry, so the merged row is pushed.
  - The local version wins and R was removed: the device also writes R's `deleted_at` into its local row, which is pushed with the local edit.
  - Every device that sees both versions computes the same merged row, so a removed member never comes back because of a concurrent rename, on any device or in the cloud.
- **Every other table deletes rows.** The trigger logs `D` with the row id, the push deletes the record, and CloudKit's change feed reports the deletion to every other device.
- **Delete wins** over a concurrent update, in both directions. A pulled deletion of a row with a pending local edit deletes the row and drops the edit. A pulled update of a row with a pending local `D` is skipped and the delete is pushed. So is one of a row that has a pending save but no longer exists here (deleted after the push collected its entries, 8.1 step 5): the later `D` is pushed. A save that comes back as `unknownItem` (the record was deleted meanwhile) is treated as a pulled deletion. (If CloudKit instead re-creates the record, every device still converges on the re-created row; the fake transport models `unknownItem`, and phase 3 checks which one CloudKit does with the development-only CloudKit check, 16.5 item 16.)
- **Cascades.** A delete that cascades locally (a list and its items) logs `D` for every child on the device that made it, and the children's deletions are pushed first (8.1). Within one table a cascade logs the children first (an override before its master), and the push sends a table's deletions in log order. A record this device holds only in quarantine has no local row for the cascade to remove (#291): when the push starts, a quarantined record that references a row this device deletes through `ON DELETE CASCADE` (as this build reads the record) gets its deletion logged too, transitively, and the parent's deletion is logged again after it, so the children still go first. On a receiving device the same cascade runs while applying, except through an override that the same batch moves to another master (8.2 step 5). Echo removal drops the entries for children whose deletion the batch carried and keeps the entries for children the origin did not know about (an item added on the receiving device), so those deletions are pushed too. `ON DELETE SET NULL` children are updated locally on both sides and converge when the origin's updates arrive.
- **Orphans, only when the parent is known to be deleted.** If a record arrives whose parent has a tombstone or is deleted in the same batch (one parent deleted a list while the other added an item to it), the parent's delete wins: a `CASCADE` child is not written and its delete is logged, and a `SET NULL` column is cleared and the change logged; both are pushed. A parent that is only missing (not arrived yet, held in quarantine, or in a batch that failed on another device) never deletes anything: its children wait in quarantine (8.2) until the parent or its deletion arrives. A parent missing from a full fetch of the zone (a join, 12.4, or the reconcile after an expired token, below) is known to be deleted (#291): the push never puts a child in the cloud before its parent (8.1 step 3), so the child's own deletion went missing (the device that deleted the parent held the child only in quarantine before the cascade rule above, the devices that had the child turned sync off before pushing its deletion, or a push stopped between a parent's deletion and its child's). The orphan rule applies there, and the child's deletion is pushed, so such a record clears itself, whatever left it.
  - **An override that may still move (#321).** An override that arrives under a master known to be deleted here, when this device does not have the override, is not written and its deletion is logged as above, and its version is also held in quarantine (`parent_unknown`) until that deletion is sent; so are the member rows that arrive under such an override. Overrides are the only `CASCADE` children that move (8.2 step 5), and the deletion can wait for a long time: behind the master's own deletion that CloudKit refuses for good (a Replace's, #290, or a person's), or behind another refused deletion. If a series split on another device meanwhile moves the override to a master that holds (the new master), the pull brings that version, which is written, and the deletion is dropped (8.2 steps 4.1 and 6); the member rows held with it apply under it. Without this, the deletion, sent after the move, would remove the moved override and its member rows on every device. The override's deletion was derived from its master's, not decided by a person here (no person here had it), so a move made before it is sent wins, as on a device that receives the move and the master's deletion in one pull (8.2 step 5). Not during a join, which holds nothing back this way (12.4). Accepted: a device that does have the override (its row, or a live `sync_records` entry) and deletes its master still deletes the override with it, delete wins.
- **Expired change token.** If CloudKit answers `changeTokenExpired`, the engine fetches the whole zone and reconciles. Records in the zone go through the normal pull (8.2). A local row of a synced table that is not in the zone:
  - with a live `sync_records` entry was in the cloud and has been deleted elsewhere. It is deleted locally and any pending edit is dropped (delete wins), as for a pulled deletion.
  - with no `sync_records` entry never reached the cloud (a pending insert, or a row no log entry describes). It is kept and pushed. One exception: a row whose save may have reached the cloud without this device recording the acknowledgement (its stamp still in `sync.inflight`, 8.3 rule 4) may have been deleted there since, and the full fetch carries no deletions; if a record of the zone holds its natural key (another device deleted that dinner and planned another on its day), it loses the key and is deleted, so it never folds that record away. A pantry item folds as always (8.5): the merge keeps what it held.
  - A record in the zone whose row has a tombstone here and no pending `D` was re-created after this device deleted it, and is applied.
  - The gate of 8.2 step 2 applies: if the zone has no record for this device's `households` row, nothing is deleted and the device pauses with `household_mismatch`.
  - Quarantine entries whose record is not in the zone are dropped (the feed that would have reported the deletion has expired).
  - A record whose parent is not in the zone is an orphan (above): not written, and its deletion is pushed.

### 8.5 Natural keys and folds

Some tables have a unique key besides `id`. Two devices can create the same thing with different ids at the same time. SQLite checks a unique key at every statement and cannot defer it, so these collisions are resolved before writing (8.2, step 4.2), never by letting an insert fail: the engine looks the incoming record up by its natural key, among the local rows that remain after the batch's deletions, picks the winner by the table's rule, and writes only the winner. The loser's delete is logged and pushed (for an incoming loser that was never written, the engine logs a `D` for its id itself). Every device that sees both versions keeps the same one.

The rules read only what never changes once a row exists: its `id` and `created_at`. A version stamp is not stable enough: a stamp moves with every edit, and a device's pending edit gives its own row a newer stamp than another device sees for it, so two devices would decide the same collision on different versions, each delete the row the other kept, and the slot would end up empty everywhere.

Holders, and keys that move within one batch:

- A local row with an incoming version in the batch is represented by that version, which may move it to another key. So is a local row whose newer version waits in quarantine (its stamp above the one in `sync_records`): it holds no key here, so it is never deleted for a collision on a key it may already have left.
- Writing in id order, an incoming row can reach a key that a local row of the same batch has not left yet (a dinner moved to Tuesday and a new Monday dinner, or a pantry item renamed and a new item with its old name). A UNIQUE failure in step 5 therefore means "not yet", never `invalid`: the row waits on that key and is tried again as soon as a write of the batch moves the row in its way off it (so a chain of moves, every dinner one day later, is written in one pass over the table, not one row per pass), and otherwise after the rest of its table, until nothing changes. Then the local rows still in the way that the batch moves too (a swap, or a longer cycle) are parked off their keys (a nullable key column set to NULL, another set to a value made from the row's own id; a reference parked that way is checked at commit, because foreign keys are deferred), and the rest is tried again. If a parked row's own write still fails, the table's writes are undone (one savepoint per table) and run again with that row left where it is.
- A row that still collides is held in quarantine as `parent_unknown` ("waiting for another row to give up its key"), checked again on every pull, until the row in its way moves or goes.

A key can also change hands on one device: a member removed from an event and added again gets a new `event_members` row, and so does a pantry item deleted and added again. That is not a collision. The push sends the old holder's deletion ahead of the new holder (8.1, step 2), and the receiver applies deletions before it looks keys up, so the new row survives everywhere. Without both, the smaller id or the oldest row could win against a row that is about to be deleted, and the item would be gone on every device.

| Table | Unique key | Fold |
| --- | --- | --- |
| `event_members`, `task_members` | `(event_id, member_id)`, `(task_id, member_id)` | Keep the row with the smaller `id`; delete the other. (The v4 comment in `migrations.ts` already asks for apply by pair.) |
| `pantry_items` | `(household_id, name_key)` | Recompute `name_key` from `name` with `pantryNameKey`, never trust the remote value (a recomputed key is not a change, 8.2 step 6), and fold collisions with `foldDuplicates` (`lib/db/pantry-keys.ts`), as restore does: the oldest row survives with the merged fields and the latest `updated_at` of the group, the others are deleted. The survivor is written exactly so (the touch trigger is kept from replacing an unchanged `updated_at`), so two devices that fold the same rows write the same row. |
| `meals` | `(household_id, date, meal_type)` | Keep the row created last (`created_at` descending, then the smaller `id`); delete the other, which cascades to its linked event. |
| `events` | `meal_id`, partial unique index `events_meal` | Two devices add the calendar event for the same synced meal (the events repository upserts it by `meal_id`, `lib/db/repos/events.ts`). Keep the row created last (`created_at` descending, then the smaller `id`); delete the other with its `event_members` rows. |
| `media` (phase 5) | `file_name`, ignoring case (`media_file_name`) | File names come from a fresh id (`mediaFileName` in `lib/media.ts`), so a collision means a damaged or hostile record. Neither row is deleted: the incoming record goes to quarantine as `invalid` and is reported ("A photo could not be added: its file name is already used"). |
| `households` | singleton | Only installed by joining, which applies only the record named by `Meta.householdId` (12.4). A remote `households` record with another id, or a deletion of this device's row, pauses sync before anything is applied (8.2, step 2: "This device belongs to a different household"). |
| `task_completions` | none in the schema | Two people marking the same chore done for the same member on the same household day would pay the stars twice. The app records one row per task, member and household day, done or skipped (`onceSinceIso`, `lib/db/repos/task-completions.ts`). No SQLite key is involved, so this fold runs after writing, on rows with the same `task_id` and `member_id` whose `completed_at` fall on the same day in `households.timezone`: keep a `done` row over a skip, then the smaller `id`; delete the others. Rows whose task was deleted (`task_id` NULL) are not folded. |

Concurrent reward redemptions can take a balance below zero; parents approve redemptions anyway, so this is accepted.

### 8.6 Remote data is validated like a backup, one row at a time

Records come from other devices, possibly running another version or a buggy build. Every remote row goes through the same per-row checks as a restored backup: column types, the semantic checks and NUL stripping in `lib/db/backup.ts` (exported as a row validator in phase 1), an id check that sync turns on (the row's `id` equals the record name's row id and makes a valid record name, 8.1 step 3; restore keeps accepting any string id, so an old backup still restores), the feed address policy for `ics_subscriptions` (`isStorableFeedUrl`), safe file names for `media.file_name` and `file:` picture values (`isSafeMediaFileName`), and finally the SQLite CHECK constraints (caught per row by a savepoint, 8.2 step 5). The whole-backup rules of `validateBackup` (row limits, one shape per table, the join-row back-fill) do not apply to sync.

A row that fails is held in quarantine and reported in the sync status. It never aborts the pull, is never deleted, and never makes its children orphans. Quarantine is device-only: its records are not applied and not pushed.

A newer build, or a newer iOS, may accept what an older one rejects: a validator relaxed without a migration (a longer caption, a wider reminder range), or a timezone the older iOS did not know. So when the app build or the iOS version changes (kv `sync.quarantineChecked` holds the pair that last checked), every `invalid` entry is checked again through 8.2 steps 3 to 6. Every recheck, this one or a `parent_unknown` entry's when its parent arrives, applies an entry only if its stamp is greater than the stamp in `sync_records` for that row (or the row has no entry there, or a tombstone: an entry next to a tombstone came after the deletion, 8.2 step 4.3). Otherwise this device has since applied or pushed a newer version, the entry is stale, and it is dropped; applying it would revert the row to an older version that this device would then push. An entry is also dropped when this device applies any version of the record or its deletion, when it acknowledges its own save or deletion of the record (8.1, step 4; an override the orphan rule holds until its deletion is sent, 8.4), and by the reconcile after an expired token when the record is no longer in the zone (8.4).

A `households` update that fails is held the same way and the old row stays; for a join, a `households` record that fails stops the join before anything changes (7.4, step 3).

### 8.7 Different app versions on different devices

The app is built from source, so the wall iPad and the phone will often run different builds.

- **Sync shape, not schema version.** Each record carries `shape`, the build's `SYNC_SHAPE_VERSION`, not `SCHEMA_VERSION`. The shape changes only when the synced data changes: a synced table gains, loses or changes a column or a CHECK, or a table joins the synced set (schema v11, the meal planner's dishes, members and repeating meals, made shape 2, docs/specs/meal-planner-depth.md 7.1; `albums` and `media` in phase 5 take the next free shape, shape 3 if nothing else lands first). Device-only migrations (v10, the phase 5 `sync_files` step and any later one like them) bump `SCHEMA_VERSION` but not the shape, so they never pause other devices. A golden test pins the synced tables' columns for each shape and fails when a migration changes them without a bump.
- **Row upgrades.** A record from an older shape is upgraded with `SYNC_ROW_UPGRADES[shape]`, a function of one row, `(table, row) => row`. `BACKUP_UPGRADES` cannot be reused as they are: they work on a whole backup and can be cross-table (the v4 step back-fills join rows with random ids). No record is older than shape 1, so the v1 to v9 backup steps never apply to sync.
- **House rule for migrations**, added to the header of `lib/db/migrations.ts` in phase 1. The header says migrations never write `change_log` because "every device runs the same steps". With sync that holds only when every device computes the same result from the same row. So from v10 on, a migration that changes a synced table must be row-local and deterministic: the new value of a row is a function of that row only, and that same function is its `SYNC_ROW_UPGRADES` step and is applied to every row of the table in its `BACKUP_UPGRADES` step. A migration never back-fills synced rows with random ids. Rows that must exist are created with an id derived from their source row, or by the repository at the next write (as `lib/db/repos/assignees.ts` reconciles the legacy member columns).
- A record from a newer shape pauses the older device (8.2, step 2) instead of applying a row it does not fully understand. Pausing also stops it from pushing: otherwise its edit of a row written by the newer build would drop the newer columns. If its push reaches a newer record first (one written between this device's pull and its push), the save conflicts, the conflict resolution runs the same gate (8.3), and the device pauses and abandons the push before it resends anything.
- Rows in the cloud are not rewritten when a device upgrades. They move to the new shape when someone edits them.
- `Meta.proto` versions the sync protocol itself (record layout, stamp format). A device that does not know the protocol version pauses the same way.

### 8.8 When sync runs

Nothing runs unless kv `sync.enabled` is `1` on this device (G1). When it is:

- A cycle is pull, then push, then a second pull if the push had conflicts.
- While the upload marker `sync.upload` exists (a first upload or a Replace, 8.1 step 6), a scheduled run resumes the upload instead of running a cycle. Ordinary cycles start once it has finished.
- At app start and when the app returns to the foreground.
- About 3 seconds after a local write (debounced through the db bus, `lib/db/bus.ts`).
- Every 60 seconds while the app is in the foreground. The wall iPad is always in the foreground, so a grocery item added on the phone away from home appears there within about a minute. While the screensaver or sleep mode is on, every 5 minutes.
- Never while a backup, restore, erase, join or photo import holds its lock (`lib/backup/busy.ts`, `lib/photo-import-lock.ts`). A cycle already running when one of them starts is stopped by the sync epoch (8.10).
- Retries back off exponentially up to 15 minutes, and always wait at least the `retryAfterSeconds` CloudKit returns. An answer that never came (`responseLost`) is retried exactly as no network (`networkUnavailable`) is (8.9): the phase 3 runtime (#279) must not pause, show an error of its own or retry it differently. The engine tells the two apart only for `sync.inflight` (8.3, rule 4).

No background task and no silent push in v1. The phone syncs when OpenSlate is opened on it.

### 8.9 Errors and recovery

| Situation | What the device does |
| --- | --- |
| No network | Keeps working locally; edits wait in `change_log`; status shows the last successful sync. |
| No answer to a request (`responseLost`: CloudKit's `networkFailure` or `serverResponseLost`, or a native call that timed out) | As no network: retried with backoff, no pause, no error of its own (the phase 3 runtime, #279, handles both alike). The request may have been applied, so its saves' stamps stay in `sync.inflight` (8.3, rule 4), and the next push takes a save that landed as this device's own (rule 2 or 4). |
| iCloud signed out, another Apple ID signed in (`CKAccountChanged`), or `notAuthenticated` | Pauses. The screen explains; turning sync off or signing back in resolves it. Local data is kept. |
| Owner's iCloud storage is full (`quotaExceeded`) | Pushes pause, pulls continue; the status says iCloud storage is full. |
| Share removed, participant removed, or zone deleted in iOS Settings (`zoneNotFound`, `userDeletedZone`, the zone reported deleted or purged by the database change feed, or gone from the shared database) | Turns sync off on this device with a notice. Local data is kept as this device's own household. |
| `permissionFailure` | Pushes pause. The next database fetch decides: if the zone is gone, the row above applies; otherwise the status says this device can no longer make changes and asks the owner to check the invitation. |
| `participantMayNeedVerification` | Pauses. The screen asks the person to open the invitation link again, which lets iOS verify them. |
| Change token expired | Full fetch and reconcile (8.4). |
| Newer sync shape or protocol | Pauses until the app is updated (8.7). |
| A `households` record of another household, or a deletion of this device's `households` row | Pauses with nothing applied; the person chooses Use the household in iCloud or turns sync off (8.2, step 2). |
| A save CloudKit refuses for good (`invalidArguments` and the other codes of 8.1, step 3), or a row too large or with an id that is not a valid record name | Held back with a status message, together with what depends on it (8.1, step 3); the rest pushes. Tried again after the row's next edit or an app update. A deletion refused that way is not held back: it waits for the next cycle, and the device pauses ("A deletion cannot be shared", naming the record) after 3 cycles or an app update. |
| The first upload or a Replace stopped on another device (`Meta` not ready, heartbeat older than 10 minutes) | Turn on offers Replace iCloud with this device's data and Delete the household from iCloud (7.2, step 4). |
| Another device took over this device's upload | Stops uploading, turns sync off with a notice, keeps its data (8.1, step 6). |
| Rate limited, zone busy, service unavailable | Waits `retryAfterSeconds`, then retries. |
| One bad row | Held in quarantine and reported; the rest applies. Checked again after an app or iOS update (8.6). |
| A child whose parent has not arrived | Held in quarantine until the parent or its deletion arrives (8.4). |

### 8.10 Sync epoch

A cycle can take seconds, and Erase all data, Turn off and Join can commit while one of its fetches or saves is in flight. (Restore is refused while sync is on, 12.2, so it cannot race a cycle.) The busy lock (`lib/backup/busy.ts`) only stops a new job from starting. So the engine keeps kv `sync.epoch`, a random value written whenever sync is turned on or a household is joined; erase and turn-off delete it together with `sync.enabled`. A cycle reads the epoch when it starts, and every transaction the cycle runs (apply, acknowledge, conflict resolution, quarantine retry, upload marker) first checks that `sync.enabled` is still `1` and the epoch is unchanged, and rolls back otherwise. The first upload and a Replace set both before their first save (7.2 step 3, 11.2), so their own marker writes pass this check. The results of native calls still in flight are then dropped. A cycle also reads the epoch before each native call and each batch it sends, and stops when it has changed, so it sends nothing more after a turn-off or an erase. A cycle can therefore never write rows, tokens or `sync_records` into a database that was erased, turned off or replaced meanwhile. A join, which runs outside a cycle, is guarded by the busy lock and its own token instead (12.4). When a cycle turns sync off by itself (8.9), the epoch is checked inside the turn-off transaction, so a join or turn-on that committed meanwhile is never turned off.

## 9. Photos and other files

Photos (`<documents>/photos/<file_name>`), reward pictures (`reward-images/`) and recipe pictures (`recipe-images/`) are files; their rows hold only a file name (`media.file_name`, `image_url` `file:<name>`).

**Albums and photos sync only from phase 5, rows and files together.** Syncing `media` rows without their files would show every photo as a placeholder on the other devices, and a parent who deleted those "broken" tiles would delete the wall iPad's photos (the launch sweep then moves the files to `photos-trash`). So in phases 1 to 4, `albums` and `media` are outside the synced set: their rows are neither pushed nor applied, their log entries wait, and re-joining the same household keeps them (12.4). Reward and recipe rows do sync before that. Until phase 5, a `file:` picture whose file is on another device shows a labelled placeholder ("Picture on another device"), and Change photo or Remove photo on it asks first, so nobody removes the wall iPad's picture by mistake (phase 3). Phase 5 adds `albums` and `media` to the synced set (the next free sync shape, shape 3 if nothing else lands first), and the files sync as `File` records with a `CKAsset`:

- On each device that already syncs, phase 5 first uploads every `albums` and `media` row once, like the first upload (8.1).
- When a row that names a file is pushed and the file exists locally, the file is queued for upload (`sync_files`, section 14.2). When a row arrives whose file is missing here, the file is queued for download.
- Until a file arrives, its tile shows a labelled placeholder ("Downloading", or "Not shared yet" when its device has not uploaded it), not the plain placeholder used after a restore. Deleting a photo whose file is not on this device asks first: "This photo is not on this iPhone yet. Delete it on every device?"
- Files larger than `MAX_SYNC_FILE_BYTES` (proposed 100 MB; videos are capped at 100 MB, `MAX_VIDEO_BYTES` in `lib/media-limits.ts`, so in practice nothing is too large; the rule stays for older stored files) are not uploaded. Their `sync_files` state is `too_large`, and other devices show "Too large to share" (owner decision, section 19).
- The zone change feed delivers `File` records without their asset (the asset key is left out of the desired keys), and the queue downloads each asset with its own request, so a large library never blocks row sync.
- A downloaded file is written only under a name that passes `isSafeMediaFileName` (or the picture name checks), into the right folder. The module never writes outside the app's documents folder.
- Deleting a row deletes its `File` record when no other row names that file. The existing sweeps (move unnamed files to `photos-trash`, recover named files from it) keep working, because they only look at local rows.
- Settings, Household sharing has "Include photos and videos" (on by default once sync is on, with the iCloud storage note). Off means rows sync and this device's files stay on it; the other devices show "Not shared yet".
- Files count against the owner's iCloud storage, including the ones the second parent adds.
- **Copy that becomes false in phase 5** and is changed in the same pull request: the photo permission string in `apps/mobile/app.config.ts` ("They stay on this device and are never uploaded"), and in `PRIVACY.md` the recipe photo paragraph ("It makes no network request and is never uploaded"), the Photos and albums paragraph ("They are never uploaded anywhere") and the photo picker paragraph under Permissions ("They are never uploaded").

This is what lets a family phone send photos to the wall iPad (row 14 of the gap analysis, #186).

## 10. What stays per device

| Data | Why it does not sync |
| --- | --- |
| PIN, wrong-attempt count, lockout, reset notice (SecureStore `SECURE_KEYS`) | Keychain items written with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. Sync never reads or writes `SECURE_KEYS`. Each device sets its own PIN, or none. Joining a household and turning sync on again keep the device's PIN, so a wall iPad that re-joins stays locked for children. Only restore and erase wipe it, as today. |
| Kroger client id, secret and tokens; chosen Kroger store | Keychain, this device only; a personal connection. Joining keeps it. |
| kv `current_member_id` | "Who am I" on this device. |
| kv `theme_mode`, `tasks.collapsedGroups`, `screensaver.settings`, `backup.includePhotos`, `labs.kroger`, `weather.cache` | Device preferences or device state. |
| kv `calendar.device.selected`, `.members`, `.target` | EventKit calendar ids are different on every device. Each person turns on their own iPadOS accounts on their own device. (A calendar subscription in `ics_subscriptions` does sync, so a feed added on either device shows on both.) |
| kv `time_format`, `sleep.settings`, `tasks.timeBlocks`, `weather.settings` | Household-wide in spirit, but kv is not in `change_log`. In v1 they stay per device. Moving the household-wide ones into `households.settings` (a synced JSON column) is a later step (section 19). |
| `notification_prefs`, `ics_feed_cache` | Device-local tables. Each device schedules its own reminders for the synced events and fetches subscribed feeds itself. |
| kv `device_id`, `secure_reset_*`, `last_backup_at`, `file_erase_pending`, `pantry.keyVersion` and the new `sync.*` keys | This device's own state. |

## 11. Turning sync off

### 11.1 Ways to stop

No way of stopping deletes local data. After stopping, the `sync.*` kv keys, `sync_records`, `sync_quarantine` (and `sync_files`) are cleared on that device, the sync epoch stops any cycle in flight (8.10), and `change_log` keeps recording as it does today. Before turning off, the screen says how many local changes have not reached iCloud yet ("12 changes on this device have not been sent"); they stay on this device either way. If this device is still uploading the household (a first upload or a Replace), the screen says so: turning off stops the upload, and the household in iCloud stays incomplete until this device turns sync on again (the upload starts over) or the household is deleted from iCloud (7.2, step 4).

| Who | Action | This device | iCloud | Other devices |
| --- | --- | --- | --- | --- |
| Any device | Turn off sync on this device | Keeps its data, stops syncing | Unchanged | Keep syncing with each other |
| Participant | Leave household | Keeps its data as its own household, or erases it if chosen | Participation removed | Unaffected |
| Owner | Remove a participant | Unchanged | That person loses access | That device turns sync off with a notice and keeps its data |
| Owner | Stop sharing with everyone | Keeps syncing alone (with its same-Apple-ID devices) | Share deleted, zone kept | Participants turn sync off with a notice and keep their data |
| Owner | Delete the household from iCloud | Keeps its data, sync off | Zone and share deleted (confirmation and PIN) | All turn sync off with a notice and keep their data |
| Any device | Erase all data | Erased, back to onboarding | Unchanged; erase never pushes deletes | Unaffected |
| Outside the app | iCloud sign-out, or Delete Data in iOS Settings, Apple Account, iCloud | Pauses or turns off with a notice (8.9) | As done by iOS | As above |

The stop actions on the wall iPad are admin actions behind the PIN, so a child at the wall cannot stop sharing or invite someone.

### 11.2 Turning it back on

If the zone still exists, Turn on asks which copy to keep:

- "Use the household in iCloud": this device joins like a new device (7.4, steps 2 to 5, through the join pipeline of 12.4). Its local data in the synced tables is replaced. Before that, the screen says how many local changes have not reached iCloud and will be lost (the synced tables' pending entries in `change_log`), and offers Back up first. Its PIN stays.
- "Replace iCloud with this device's data" (owner only, confirmation and PIN). The cloud must end up equal to this device, not merged with it. `sync_records` was cleared at turn-off and saves use `ifServerRecordUnchanged`, so plain saves would all conflict and the conflict rule would keep the cloud's newer rows. Replace is therefore an upload that overwrites, resumable like the first upload (marker `mode` `replace`, 8.1 step 6):
  1. If `Meta.proto` is newer than this build knows, or the zone holds a `Row` record of a newer sync shape (a newer build's columns or tables, which this build would overwrite with older rows or delete), Replace is refused ("Update OpenSlate first") before anything changes. Otherwise the device saves `Meta` with `ready` 0, itself as `uploader`, `heartbeatAt` now and its own household id, using the system fields of the `Meta` it read. Of two devices that replace at once only one succeeds; the other gets a conflict and goes back to the choice. Then the transaction of 7.2 step 3 sets `sync.enabled`, a new epoch, `sync.zone` and the marker.
  2. It fetches the whole zone from a nil token, which gives every record's system fields and stamp, and keeps that fetch's token as `sync.tokens.zone`. A resumed Replace fetches again, but keeps the first run's token: the rows an earlier run saved are not saved again, so the pull after the Replace must still bring what other devices changed in them between the runs (a deletion, above all, which this device would otherwise never learn of). Its own saves come back in that pull and are recognised by their change tags (8.3 rule 1). If a record of a newer shape has arrived since step 1, the upload pauses (`newer_shape`) without saving or deleting anything, until this device is updated; a save that conflicts with a newer-shape record pauses the same way. The pause records the app build (`sync.status.pausedBuild`), and while it holds, a scheduled run on that build calls nothing: no zone fetch every minute and no heartbeat. After 10 minutes without a heartbeat, another of the owner's devices sees the upload as stopped and can replace it (7.2, step 4); an app update on this device runs the upload again. Because nothing is fetched, this device does not notice meanwhile that another device took the upload over or that the zone was deleted: it learns that at the first run after the update (8.1 step 6, 8.9), and until then shows "Update OpenSlate".
  3. It saves every local row of the synced tables, in foreign-key order and atomic batches, with the fetched system fields and a stamp of `max(now, R's time + 1 ms)`, where R is the record in the zone (`now` when there is none). The conflict rule and the sticky member merge do not run, because the point is to overwrite. A save that still conflicts (another device wrote meanwhile) takes the server's system fields and stamp and is sent again.
     - **Natural keys (#285).** Other devices keep syncing during a Replace. A row saved while another record in the zone still holds its natural key (8.5) would be folded with that record on a device that pulls in between, and one of the two deleted everywhere: a dinner this device planned for Monday, while the zone's Monday dinner is one this device does not have (step 4 would delete it only at the end), or one it moved to Tuesday (its save not sent yet, or held back). The fetched zone says which record holds which key (for `pantry_items`, the key computed from the name, as a receiving device computes it), so a natural-key table is sent in three parts, each in foreign-key order with the tables before it already sent:
       1. The records of the table and of its cascade family (8.1 step 2) that this device does not have are deleted first, children first, with tombstones. One exception waits for step 4: an `events` record that a record in the zone of a row this device has names as its master. That row is an override whose old version may still name it, and its save may yet be held back.
       2. Then the table's movers, the rows whose record in the zone holds another key than the row here. A mover whose old key another mover takes is saved no later than that one (a chain of dinners each moved one day is sent from its end), and movers that take each other's keys (a swap) are saved in one atomic batch, which a halving after `limitExceeded` never splits (the batch item's `group`). Such a batch can be larger than 200 records; a cycle of moves larger than one CloudKit request (400 records) cannot go in one, so its rows wait as a held-back row's do (below), and the ordinary push sends them later. The ordinary push also sends a table's key-holding saves of records in the cloud as one group when they fit in one request (8.1 step 2, #292), so movers that wait for a held-back row still go together. A cycle larger than one request does not fit there either: the ordinary push sends it by id, without atomicity, and a device that pulls between its batches can fold one of its rows away (accepted: a rotation of more than 400 dinners or pantry items).
       3. Then the rest of the table, by id.

       The upload's heartbeat runs between the batches of part 1, as between the saves, so a long run of deletions does not look like a stopped upload (7.2 step 4). After part 1 no record of a row this device lacks holds a key; after part 2 no record of a row it has holds a key the row has given up, except one that is held back or waits. Such a row (8.1 steps 3 and 6) makes the rest of the table's key-holding rows wait, and every row that takes another record's key comes after it: a mover that takes its key after it in part 2, a new row in part 3. Within a run, each part is done once per table; a resumed Replace fetches the zone again (step 2), so a mover saved before the stop is no longer one, and the movers part is not undone by the resume.
  4. It deletes every `Row` record of the synced set (8.7) that the zone has and this device does not (those of the natural-key families went in step 3), children first, and keeps tombstones for them. A record of any other table (`albums` and `media` before phase 5, or a newer build's table) is never deleted: this build cannot tell whether this device would have it.
     - **A deletion CloudKit refuses for good (#290)**, here or in part 1 of step 3, does not stop the upload (it would at that batch on every run, `Meta.ready` would stay 0, and the heartbeat would keep the other devices from taking over). It gets a log entry `D` for the ordinary push, and so do the deletions this Replace would make of the records it references (those this device does not have), which must not go before it; the rest of the batch is sent again without them. While the record stays in the zone it may hold a natural key, so if it belongs to a natural-key table or that table's cascade family, the table's key-holding rows wait (kept in the marker, `waitTables`). The Replace then finishes. The ordinary push sends that deletion ahead of the table's saves (8.1 step 2), applies its refused-deletion rules (8.1 step 3: the push stops there, and the device pauses with `deletion_refused` naming the record after 3 cycles), and the waiting rows go once CloudKit takes it.
     - **What a held-back row still references (#285).** A row held back or left waiting during the Replace keeps its record in the zone, and that version may reference a record this step would delete: a redemption whose reward was deleted here (`ON DELETE SET NULL`), an override whose old master was deleted by a series split. Deleting it would leave the zone with a reference to a deleted row: a device that joins would hold the held-back row in quarantine until its change is sent, and for good if this device turns sync off first. So the deletions that 8.1 step 3 keeps waiting for a held-back row in the cloud are not sent here: those of the tables such rows reference through `ON DELETE SET NULL` or as an override's master, and of the tables those reference in turn. Each gets a log entry `D` above `high` instead, so the ordinary push sends it, children first, once nothing keeps it waiting (8.1 step 3); `sync.status.deletionsWaiting` counts it, and Turn off warns that it is lost. The rows that count are those with a log entry above `high` whose record stays in the zone (a live `sync_records` entry): the held-back and waiting rows (8.1 step 6), and, to be safe, a row the person edited during the Replace. If this device turns sync off before such a deletion is sent, the record stays in the household, and every device keeps the row, this one after it joins again.
  5. It sets `Meta.ready` to 1 last, then deletes the synced tables' log entries with `seq <= high` and removes the marker, as the first upload does.

  The share and its participants stay. Every other device receives the result as ordinary changes; an edit another device makes during the Replace is an ordinary later edit. If this device's household has another id than the previous `Meta.householdId` (it was restored from another household's backup), the other devices pause at once with "This device belongs to a different household" (8.2, step 2) until they choose Use the household in iCloud. The same mechanism restarts this device's own stopped upload and takes over another device's stalled one (7.2, step 4).

There is no automatic merge of two copies that drifted apart while sync was off; a person chooses.

## 12. Backup, restore and erase

### 12.1 Backup

Unchanged in content. `sync_records`, `sync_quarantine` and `sync_files` are device-only tables (added to `DEVICE_ONLY_TABLES`), and the `sync.*` kv keys are not in `BACKUP_KV_KEYS`, so a backup never carries sync state. Sync is not a backup: a deletion syncs to every device. The Backup screen keeps recommending backups, and the stale-backup reminder (`BACKUP_STALE_DAYS`) stays.

### 12.2 Restore while sync is on

A restore is a full local rewrite that logs a `D` for every old row and an `I` for every restored one. With sync on, that would replace the household for everyone, possibly with an old backup. So **restore is refused while sync is on**, with the message "Turn off household sharing on this device first". After restoring, a person who wants the restored data everywhere turns sync on and chooses "Replace iCloud with this device's data" (11.2), which says plainly that it changes the household for everyone. The guard is in `importBackup` itself (a kv check inside its transaction), not only in the screen.

### 12.3 Erase all data

`eraseAll` already clears `change_log` so that a device starting over never pushes "delete the whole household" to a shared copy. It also deletes every kv key but `device_id` (so `sync.enabled` and `sync.epoch` go, and a cycle in flight writes nothing, 8.10) and every row of the device-only tables, so the sync state is gone too. A participant's iCloud participation stays until the household is joined again or the owner removes it; erase does not call CloudKit.

### 12.4 Join goes through the sync engine, not restore

Restore is all or nothing by design. `validateBackup` rejects the whole file for one bad row (or two photos naming the same file, or a row limit), and `importBackup` rolls back for one broken reference. That is right for a file a person chose, and wrong for a zone that other devices keep writing: one record from another build, one household timezone this iOS does not know, or one transient orphan would make every join fail, for good, because nothing removes the bad record from the zone. `validateBackup` also back-fills join rows with random ids (`withLegacyMembersJoined`), which would give the joining device rows no other device has. So joining (7.4, 7.5, and Use the household in iCloud in 11.2) uses the engine.

The join holds the busy lock (`lib/backup/busy.ts`, a new job `join`) from the pre-flight to the commit, so backup, restore and Erase all data cannot start meanwhile (they say "Please wait"), and no sync cycle starts (8.8). When it starts it also writes a random join token, kv `sync.join`. Cancel and Turn off delete it (Turn off clears every `sync.*` key), and the join's transaction checks it first and writes nothing if it has changed. Without both, an erase or a turn-off tapped during the zone fetch would be undone by the join's commit, which sets `onboarding_complete` and `sync.enabled`.

1. Pre-flight (7.4, step 3): `Meta` is known and ready, no record has a newer shape, and the `households` record named by `Meta.householdId` passes validation here. Otherwise the join stops and nothing local changes.
2. Fetch the whole zone from a nil token, buffered as for any pull.
3. One transaction, which checks the join token and then writes a new sync epoch:
   - Delete every row of the tables in the synced set, in reverse foreign-key order, except the `households` row when the zone's household has the same id (re-joining the same household). Tables outside the synced set (`albums` and `media` until phase 5) therefore keep their rows when the household is the same, and go with the old household (by cascade) when it is not; the join screen says so (7.4, step 2).
   - Delete the synced tables' entries in `change_log` (they describe the replaced data, and 11.2 warned about them), and clear `sync_records` and `sync_quarantine`.
   - Apply every record through the pull pipeline (8.2, steps 3 to 6) as if the synced tables were empty. Only the `households` record named by `Meta.householdId` is applied; any other `households` record goes to quarantine as `invalid`. Invalid records go to quarantine and are reported, and so do children waiting for a parent held there; the join still completes. A child whose parent is not in the zone at all is an orphan (8.4, #291): it is not written, and its deletion is pushed by the first cycle. Natural-key collisions inside the zone are folded, and the log entries those folds write stay and are pushed. The legacy member columns are left to the repositories' read rule (`lib/db/repos/assignees.ts`); no join row is invented.
   - Set kv `onboarding_complete`, `pantry.keyVersion` (keys were recomputed on apply), the `sync.*` keys and both tokens, and delete `sync.join`. Keep `current_member_id` only if it names a member of the joined household.
4. `SECURE_KEYS` are not touched: the PIN and the Kroger connection belong to the device, not to the replaced data (section 10).
5. After commit: `emitAll()`; the notification scheduler reschedules from the new rows. The busy lock is released whether the join committed, stopped or failed.

Phase 1 builds the join pipeline against the fake; phase 3 uses it for Use the household in iCloud and for a device on the same Apple ID (7.5); phase 4 puts the invitation in front of it.

### 12.5 Backup format and device_id

The backup format gets no new fields. `schemaVersion` becomes 10, then the number of each later migration (11 is the meal planner's, docs/specs/meal-planner-depth.md 6.4; phase 5's `sync_files` step takes the next free version), because every migration bumps it; `BACKUP_UPGRADES[10]` and the entry of the `sync_files` step are the identity, since neither step changes a backed-up table. As today, a backup from a newer build is refused by an older one. `device_id` stays out of backups, so a device restored from a backup keeps its own sync identity.

## 13. Keeping no-cloud-code.test.ts meaningful

The test keeps everything it checks today: the removed packages, the removed modules, the Kroger, token server and Open-Meteo allowances. Its header changes from "no cloud backend" to "no cloud backend that the project runs, and one opt-in exception: household sync through the user's own iCloud". A new block, "the household sync allowance (iCloud, opt-in)", follows the Kroger and weather pattern, with mutation tests for each rule:

1. **One native module.** Only `modules/openslate-household-sync/ios/*.swift` may `import CloudKit`. The test scans Swift files under `apps/mobile/modules/*/ios/` (the generated `apps/mobile/ios/` stays skipped). A `CloudKit` import in any other module fails.
2. **CloudKit only, private sharing only, no push.** The sync module's Swift must not use `URLSession`, `NWConnection`, `NSURLConnection` or any `http://` or `https://` address. It must not name `publicCloudDatabase` or `.allowPublic`, or set `publicPermission` to anything but `.none`. It must not name `CKDatabaseSubscription`, `CKRecordZoneSubscription`, `CKQuerySubscription` or `registerForRemoteNotifications`.
3. **One loader.** Only `modules/openslate-household-sync/index.ts` may name `OpenSlateHouseholdSync` (the module's own wrapper, as `modules/openslate-text-recognition/index.ts` names its module), and only `lib/sync/cloudkit-transport.ts` may import that wrapper. No other file may require the native module, import the wrapper dynamically or re-export it, the same checks the token server allowance makes for `krogerBroker`.
4. **No network in the engine.** Nothing under `lib/sync/` may call `fetch`, `globalThis.fetch` or import `expo/fetch`.
5. **One runtime.** Only `components/sync/syncRuntime.ts` builds the engine with the CloudKit transport, and the scheduler checks kv `sync.enabled` before every cycle (a source guard plus the unit test in 16.2: with sync off, the transport is never called).
6. **Exact entitlements, after every plugin.** The test runs the config through every plugin in introspection mode (`expo config --type introspect`, or `getPrebuildConfigAsync` with `compileModsAsync` in introspect mode), with and without `OPENSLATE_ICLOUD_SYNC`, and checks the final entitlements and Info.plist, not the evaluated `app.config.ts`, because the automatically applied `expo-document-picker` plugin rewrites the iCloud keys (section 6). Without the flag: no iCloud key and no `CKSharingSupported`. With it: the container list is exactly `iCloud.com.openslate.app` (or the fork's override), the services are exactly `CloudKit`, the environment is exactly `Production`, and there is no `CloudDocuments`, no `com.apple.developer.ubiquity-container-identifiers`, no `com.apple.developer.ubiquity-kvstore-identifier` and no new background mode. Either way, `ios.usesIcloudStorage` is unset and the Info.plist has no `UIApplicationSceneManifest` (section 5).
7. **No second sync path.** A short deny-list of third-party sync and backend SDKs (for example `firebase`, `@react-native-firebase/*`, `aws-amplify`, `realm`, `react-native-cloud-store`) joins `REMOVED_PACKAGES`.

The weather and Kroger blocks also get a "does not widen" check that the new allowance does not affect them, as the weather block already does for Kroger.

## 14. Data model changes

### 14.1 Migration v10 `household_sync` (phase 1, with the engine)

v10 lands in the same pull request as the engine. A shipped step is frozen, and only the engine shows which columns the step needs (the change tag for rule 1 of 8.3, tombstones, quarantine), so the table is not shipped ahead of it.

```sql
-- Device-only: no updated_at trigger, not in change_log, not in backups,
-- wiped by eraseAll and when sync is turned off.
CREATE TABLE sync_records (
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  -- CKRecord recordChangeTag, compared in JS (8.3, rule 1).
  change_tag TEXT,
  -- CKRecord system fields, base64, opaque to JS; sent with the next save.
  system_fields TEXT,
  -- Stamp of the version this device last saw or pushed: '<ISO ms>|<device_id>'.
  stamp TEXT NOT NULL CHECK (stamp GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z|*'),
  -- Tombstone: 1 once this device pushed or applied the row's deletion (8.4).
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  deleted_at TEXT,
  CHECK ((deleted = 0 AND change_tag IS NOT NULL AND system_fields IS NOT NULL AND deleted_at IS NULL)
      OR (deleted = 1 AND deleted_at IS NOT NULL)),
  PRIMARY KEY (table_name, row_id)
) WITHOUT ROWID;
CREATE INDEX sync_records_tombstones ON sync_records (deleted_at) WHERE deleted = 1;

-- Device-only: remote records this device cannot apply yet (8.2). Never
-- applied or pushed as they are; checked again when their parent arrives
-- or after an app update (8.6).
CREATE TABLE sync_quarantine (
  record_name TEXT PRIMARY KEY, -- '<table>:<row id>'
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('invalid', 'parent_unknown')),
  detail TEXT, -- short reason for the status screen, never row content
  shape INTEGER NOT NULL,
  stamp TEXT NOT NULL,
  change_tag TEXT NOT NULL,
  system_fields TEXT NOT NULL,
  data TEXT NOT NULL, -- the record's row JSON as received
  first_seen_at TEXT NOT NULL
) WITHOUT ROWID;
```

Two new tables, no change to any synced table, no trigger regeneration, no back-fill and no `fkOff`. An older build still opens a v10 database and ignores the tables. The step follows the house rules: `migrations-v10.test.ts` with a golden `v10-schema.json`, `BACKUP_UPGRADES[10]` as the identity, a `backup-v10-on-v9` test, and both tables added to `DEVICE_ONLY_TABLES`. The same pull request adds the synced-row rule to the header of `migrations.ts` (8.7).

### 14.2 Migration `sync_files` at the next free version (phase 5)

```sql
CREATE TABLE sync_files (
  kind TEXT NOT NULL CHECK (kind IN ('photo', 'reward', 'recipe')),
  name TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('upload', 'download', 'done', 'too_large')),
  system_fields TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  PRIMARY KEY (kind, name)
) WITHOUT ROWID;
```

Device-only in the same way. Kept out of v10 so the file design can still change after phases 1 to 4 have shipped (shipped steps are frozen).

### 14.3 Backup format

No change in content (12.1, 12.5). `BACKUP_UPGRADES[10]` and the entry of the `sync_files` step (at the next free version) are identities.

### 14.4 New kv keys

All device state: none is added to `BACKUP_KV_KEYS`, and all are cleared when sync is turned off and by Erase all data.

| Key | Value | Default |
| --- | --- | --- |
| `sync.enabled` | `'1'` when this device syncs | absent (off) |
| `sync.epoch` | A random value, new at every turn-on and join (8.10) | absent |
| `sync.zone` | JSON `{ "scope": "private" or "shared", "zoneName": "household", "ownerName": "<CloudKit owner record name>" }` | absent |
| `sync.tokens` | JSON `{ "zone": "<base64 zone change token>", "db": "<base64 database change token>" }` (8.2, step 1) | absent |
| `sync.status` | JSON `{ "lastSuccessAt", "lastError", "paused": null or "newer_shape", "account_changed", "quota", "household_mismatch", "needs_verification", "permission", "deletion_refused", "pausedBuild": the app build that recorded the pause, "pausedRecord": the record a `deletion_refused` pause is about, "quarantined": <count>, "heldBack": <count>, "savesWaiting": <count>, "deletionsWaiting": <count> }` | absent |
| `sync.upload` | Upload resume marker, JSON `{ "mode": "first" or "replace", "high": <seq>, "table": "<table>", "afterId": "<row id>", "waitTables": [<natural-key tables whose key-holding rows wait>] }` (8.1, step 6; 11.2). While it exists the scheduler resumes the upload instead of running cycles. | absent |
| `sync.heldBack` | JSON `{ "<record name>": { "seq": <seq>, "code": "<code>", "build": "<app build>" } }`, records the push skips until their row changes or the build changes (8.1, step 3) | absent |
| `sync.inflight` | JSON `{ "<record name>": ["<stamp>", ...] }`: stamps of saves sent whose acknowledgement is not recorded yet, at most 4 per record, written before each batch and cleared when it is acknowledged, when the request certainly saved it not (a failed batch's answer, a call refused whole or never sent; only the stamps that request carried), or when nothing is pending for the record (8.3, rule 4) | absent |
| `sync.refusedDeletion` | JSON `{ "name", "code", "cycles", "build" }`: a deletion CloudKit refused for good, with the cycles that sent it and were refused; 3 such cycles, or a refusal on another build, pause the device (8.1, step 3) | absent |
| `sync.detached` | JSON `{ "<events record name>": "<master id>" }`: overrides this device holds without their master while their version names that master, which is not here; the push sends it, and the row takes it back once it is here (8.2, step 5) | absent |
| `sync.join` | The running join's random token (12.4) | absent |
| `sync.quarantineChecked` | The app build and iOS version that last checked the quarantine, `<app build>\|<iOS version>` (8.6) | absent |
| `sync.includeFiles` | `'1'` or `'0'` (phase 5) | `'1'` once sync is on |

The existing `device_id` gets its intended use as the stamp's tie-break. No new SecureStore key: CloudKit authenticates through iOS, and change tokens are not secrets.

## 15. Privacy and security

- **Where the data goes.** With sync on, the household's rows and (in phase 5) its files are stored in the owner's iCloud account and on every participant's device. The project runs no server and cannot read them. The row payload is in an `encryptedValues` field, encrypted with keys held in the participants' iCloud Keychains. Assets are encrypted at rest by Apple; with Advanced Data Protection off, Apple holds those keys.
- **Plain fields.** The record names and the `Row` fields `t`, `rid`, `shape` and `stamp` (which table, which row id, when a row was edited and by which `device_id`), the `File` fields `kind`, `name` and `bytes`, and the `Meta` fields (including the uploading device's `device_id` and its heartbeat time) are not in `encryptedValues`. Apple encrypts them at rest with keys it holds, as it does for assets. They show how much and when the household edits, not what.
- **The developer team.** The project's team can see the container's usage metadata in the CloudKit Console (request counts, errors, record types, storage). It cannot read the records in the owner's private database or in a share.
- **Who can see it.** Everyone the owner invited, with full read and write access. Removing a person stops their access to new data; what their phone already has stays on it.
- **Calendar subscription addresses.** `ics_subscriptions` syncs, so a secret calendar address (for example Google Calendar's "secret address in iCal format") added on one device reaches every participant's device. The Household sharing screen says so (7.2), and the calendar subscriptions paragraph of `PRIVACY.md` is updated.
- **Children's data.** Names, chores and photos of children reach iCloud only after an adult turns sync on, behind the PIN, with the explanation of 7.2.
- **device_id.** `PRIVACY.md` says the random device identifier "is never sent anywhere". With sync on it is stored in each record's stamp in the household's iCloud, visible to its members. The sentence changes to say so; with sync off it stays true.
- **Copy to update with phase 3:** `PRIVACY.md` (the "stays on your device" summary, the device identifier sentence, the "change bookkeeping ... for a future sync feature" line, the calendar subscriptions paragraph, the Erase paragraph, and the children paragraph), `apps/mobile/store/data-safety.md`, `apps/mobile/store/privacy-policy.md`, the App Store privacy answers (check whether data kept in the user's own iCloud and never accessible to the developer needs a label change), and the README known limitation. The photo statements change in phase 5 (section 9).
- **Export compliance.** Unchanged. OpenSlate adds no cryptography of its own; CloudKit's encryption is Apple's.
- **Trust in participants.** A participant can write anything into the zone. Validation (8.6) and the CHECK constraints keep bad data from crashing a device or writing outside its folders, but they cannot stop a participant from deleting things. That is the same trust as handing someone the wall iPad, and backups remain the safety net.
- **No public share.** The share is created with `publicPermission` none, the sharing sheet offers only private, read-write participation, the owner's device resets any other value and warns (7.3), and no-cloud-code rule 2 forbids public permissions and the public database in the source. A QR code on the wall, a photographed QR code or a forwarded link is useless to anyone who was not invited.
- **The PIN survives joining.** Joining and turning sync on again never touch the Keychain (section 10), so re-enabling sync on the wall iPad never removes the child lock.

## 16. Test strategy

### 16.1 Two simulated devices with a fake CloudKit

All engine tests run under vitest in node, without Xcode. Each simulated device is an in-memory database from `lib/db/testing/node-driver.ts`, migrated to the current schema, with its own `device_id` and an injected clock. The devices share one `FakeCloudKit` (`lib/sync/testing/fake-cloudkit.ts`) and each gets a `SyncTransport` handle on it (the owner through the private scope, a participant through the shared scope after accepting a fake share).

`FakeCloudKit` models the CloudKit behaviour the engine depends on: zones; records with change tags from a counter; a change feed that returns the latest version of each changed record and the deletions since a token (including records created and deleted between two fetches), in pages with `moreComing`, with the share record in it; a database change feed that reports deleted and purged zones; `ifServerRecordUnchanged` saves that fail with `serverRecordChanged` and the server record; atomic batches, where one failing item fails the batch and the others answer `batchRequestFailed`; per-record refusals such as `invalidArguments`; a create-only save for `Meta` and conditional `Meta` saves with change tags; `unknownItem` for a deleted record; `limitExceeded` above a batch size; `requestRateLimited` with `retryAfterSeconds`; `changeTokenExpired` on demand; share acceptance, participant removal and zone deletion; `quotaExceeded`, `permissionFailure` and `participantMayNeedVerification`; and a switch that takes the network down. Failures can be injected per call. The device harness can also crash a device between a native call and the transaction that records its result.

### 16.2 Scenario tests

| Scenario | Expected |
| --- | --- |
| Sync off (kv `sync.enabled` absent): app start, foreground, local writes, timers | The transport is never called (spy has zero calls). |
| Phone adds a list item | After one cycle on each device the iPad has the same row; `change_log` is empty on both. |
| Echo | After applying remote rows, a push sends nothing. A pantry row whose `name_key` this device recomputes differently is not pushed back. |
| Concurrent edits to the same row | Both devices end with the version with the higher stamp; equal times break on `device_id`. |
| Concurrent edits to different rows | Both kept. |
| Sequential edits with the second device's clock 10 minutes behind | The later edit wins everywhere (per-row stamp `+ 1 ms`). |
| Crash between a save and its acknowledgement (equal stamps) | The next cycle recognises its own versions (8.3, rule 2): no data change, no extra conflict, `change_log` empty. |
| An edit made while a push is in flight, and the push conflicts | The edit survives and is pushed next (8.1, step 5). |
| Delete on one device, edit on the other | The row is gone on both, whichever syncs first. |
| List deleted with items; item added concurrently to that list | All gone on both; no foreign key failure; no echo; the added item's record is deleted in the cloud too. |
| A parent the receiver rejects (stricter validator on the receiver), with children | Parent and children are quarantined on the receiver, not deleted, and nothing is pushed; the sender keeps them. After the receiver is "updated" (validator relaxed), all are applied. |
| A parent's batch fails while its child's batch would succeed | The push stops at the parent's batch; the child never reaches the cloud alone; the next cycle sends both. |
| A child arrives without its parent | Quarantined; applied when the parent arrives; removed only when the parent's deletion arrives. |
| Child record in page 1, parent in page 2 | Applied in one transaction without failure. |
| Atomic batch with one conflicting record | The conflict is resolved and the batch sent again; nothing in it is acknowledged before it is saved. |
| Batch halved after `limitExceeded`, and the second half fails, or fails as a whole (`zoneBusy`, `responseLost`) | The first half is acknowledged from the failure result, or from the error; only the second half is sent again. Its stamps leave `sync.inflight` after `zoneBusy` and stay after `responseLost`; a request that saved nothing never forgets an earlier send's stamp. |
| A save answered `unknownItem` whose local cascade removes rows queued for later batches | The later batches are rebuilt; the removed children are not pushed. |
| A row CloudKit refuses for good (`invalidArguments`), and a restored row whose id is not a valid record name (non-ASCII, longer than the limit) | Held back with a status message and listed in `sync.heldBack`; the later batches still push in the same cycle; the row is tried again after its next edit or an app update. Its new children wait with it (in the push and in the first upload), and a held-back update that clears a reference keeps the referenced row's deletion back; after a turn-off and join no child waits in quarantine on any device. A deletion refused for good is not held back: the push stops before the parent's deletion and sends both in the next cycle; refused on 3 cycles, the device pauses naming it. A held-back row in the cloud keeps back the key-holding saves of its natural-key table (a dinner moved off a day and a new dinner on that day) without breaking the hand-off of a deleted dinner's slot. A device restored from a backup of another does not roll back that device's later edits. |
| Push conflict with a record this device rejects (stricter validator here, or a parent unknown here), the record's stamp newer | The record is quarantined, the local edit's entries are dropped and nothing is written; later batches push in the same cycle, with no retry loop. After the validator is relaxed, the record applies. |
| The same, the local edit's stamp newer | The local row overwrites the record in the cloud; the quarantine entry is dropped when the save is acknowledged. |
| A record of a newer shape lands between this device's pull and its push, on a row this device edited | The push conflicts; the device pauses with `newer_shape` and resends nothing; the cloud keeps the newer columns; the local edit stays pending until the app is updated. |
| Natural keys: concurrent dinner for the same day; same member added to an event on both; same pantry item; same chore marked done on both | One row survives on every device, by the rules in 8.5. No pull aborts on a unique key. The losing incoming meal's linked event is dropped by the orphan rule, not quarantined. |
| On an offline device, a member removed from an event and added again, and a pantry item deleted and added again under the same name; then sync, once with everything in one batch and once with more than 200 records so the deletions and saves fall in different batches | The member stays on the event and the item stays in the pantry on every device; only the old rows are deleted. |
| Concurrent linked events for the same synced meal | One event survives on every device; the other is deleted with its member rows. |
| Two media rows with the same file name, different case (phase 5) | The incoming row is quarantined and reported; neither row is deleted. |
| Member removed on one device, renamed concurrently on the other: removal has the newer stamp, then the rename has the newer stamp | In both cases the member is removed on every device and in the cloud, with the winning name. |
| Change token expired | Full reconcile; remote deletions applied. |
| Expired token, with a pending local edit on a row deleted elsewhere | The row is deleted locally and the edit dropped; nothing is pushed back. |
| Expired token, with a local row that never reached the cloud | Kept and pushed. |
| Record from a newer sync shape | The older device applies nothing, pushes nothing, and reports `newer_shape`; local data unchanged. |
| A device-only migration on one device (`SCHEMA_VERSION` up, shape unchanged) | The other devices keep syncing. |
| Record from an older shape | Upgraded with `SYNC_ROW_UPGRADES` and applied. |
| Invalid remote row (bad CHECK value, unsafe file name, feed address that is not https) | Quarantined and reported; other rows applied. |
| A quarantined record, then a local edit of the same row that wins in the cloud, then an app update that would accept the record | The recheck drops the entry (its stamp is not newer than `sync_records`); the row keeps the local edit on every device. |
| A record quarantined for a timezone this iOS does not know, then an iOS update | Checked again (the recheck key includes the iOS version) and applied. |
| Expired token, with quarantine entries for records no longer in the zone | The entries are dropped. |
| A pulled batch deletes this device's `households` row, or carries a `households` record with another id; an expired token whose zone has no record for this device's `households` row | Nothing applied, nothing pushed, paused with `household_mismatch`; local data unchanged. |
| The share record in the zone change feed | Ignored, not reported. |
| Join on a device with data | Synced tables replaced; PIN and Kroger Keychain items kept; `current_member_id` cleared; only fold entries in `change_log`; `sync_records` filled. |
| Join with one invalid row and one orphan in the zone | The join completes; the invalid row is quarantined and reported; the orphan (its parent is not in the zone) is not written and its deletion is pushed; everything else is applied. |
| Expired token, with a child in the zone whose parent is not | Not written; its deletion is pushed (#291). |
| Expired token after a save whose acknowledgement was lost, the record since deleted elsewhere and its natural key given to a new row | The new row keeps the key everywhere; the unacknowledged row is deleted. |
| Expired token after a push that never left the device (no network), with another device's row on the same natural key | The keys fold as without the full fetch: the dinner created last keeps the day, pantry items merge. |
| A series split pushed one record per batch (backward, at the series' start, or forward), the receiver editing the override and syncing between the batches, whichever version wins | The moves and the old master's deletion go as one group; the override stays under the new master with its member row on every device (#288). |
| A push conflict on an override pulled first, the pull bringing a newer version of it or its deletion | The device keeps the newer version, or the deletion; nothing older comes back, after an app update either (#288). |
| A record a device deleted is created again (a Replace) under a stamp older than the device's tombstone, in a version that device refuses, with a child | The child waits for it, and both apply after the update (the entry is not taken as stale). |
| A device that holds an override and its member row only in quarantine deletes the series, while the device that has them is off | The push deletes them with the series, children first; nothing stays in the zone, and a device joining later quarantines nothing (#291). |
| Join where the `households` record fails here (unknown timezone) | Refused before any local change. |
| Re-join the same household (Use the household in iCloud) | `albums` and `media` rows kept (phases 1 to 4); PIN kept; `current_member_id` kept. |
| A zone with a second `households` record besides the one `Meta.householdId` names | The join applies only the named one; the other is quarantined and reported. |
| Erase all data or restore started during a join; Cancel or Turn off during the join's zone fetch | Erase and restore are refused with "Please wait" until the join ends (busy lock); after a cancel or turn-off the join's transaction sees the changed token and writes nothing. |
| Two devices on the same Apple ID turn sync on at once | One `Meta`, one household. The second device is told that another device is uploading, and once `Meta` is ready it is asked which copy to keep. |
| First upload killed part way (crash or reboot), then the app is opened again | The scheduler resumes from the marker without a tap; no duplicate conflicts; `Meta.ready` set only at the end. |
| Turn off during the first upload, then Turn on again on the same device | The upload starts over through Replace; the zone ends with exactly this device's rows and `Meta.ready` 1. |
| Erase all data during the first upload, then Turn on | The upload starts over through Replace; the zone ends with the new household only, and the erased household's records are deleted. |
| The uploading device stops (`Meta` not ready, heartbeat older than 10 minutes); another device on the same Apple ID turns on | Offered Replace and Delete. After Replace the zone is ready; when the first device runs again it stops, turns sync off with a notice and keeps its data. With a fresh heartbeat: "still uploading", and nothing changes. |
| Two devices choose Replace at once | One claims `Meta`; the other gets the conflict and is asked again. |
| Replace iCloud with this device's data after restoring an older backup, while the cloud has newer edits of the same rows | Every record in the cloud equals this device's row (no last-write-wins merge, no sticky merge); records this device does not have are deleted; the other devices converge on it. |
| Replace while another device syncs between its batches: a dinner here on a day whose dinner in the zone this device does not have, a dinner moved to another day with a new dinner in its old slot (the movers sent in other batches than the new dinner, a chain of moves, a swap), and a moved dinner whose save is held back | No device folds a dinner away: the zone's dinner that this device lacks is deleted before the new one is saved, a moved dinner reaches the cloud no later than the dinner taking its day, a swap goes in one atomic batch, and the dinner taking a held-back dinner's day waits with it. Every device ends with this device's dinners. |
| A Replace that stops part way and runs again, while another device deletes and edits rows the first run already saved | The replacing device receives the deletion and the edit after the Replace (the first run's token stays); every device ends the same. |
| Replace with a held-back row whose record in the zone references a row this device does not have (a redemption whose reward was deleted here, an override whose old master a series split deleted) | The referenced record is not deleted by the Replace; its deletion waits in the log and goes after the held-back row is sent. A device that joins meanwhile quarantines nothing. |
| A series split ("this and following") that deletes the old master, with a member on a moved override: in one batch; across batches with another device syncing in between; halved after `limitExceeded` with the second half failing | The override and its member row survive on every device, under the new master; the old master is gone. |
| The same, while another device renames the old master: its save comes back `unknownItem` | That device pulls before it applies the deletion, so the move arrives with it; the override survives everywhere. |
| The same, on a receiver that holds the moved override's new version in quarantine (stricter validator), or that does not have the new master | The override and its member row are not deleted by the cascade and nothing is pushed for them; once the version applies, the override is under the new master. |
| A series split while another device edits the moved override: the editor's edit wins on stamps (on the receiver, on the splitter, or in a push conflict between the editor's pull and push); and a split that keeps the old series, which is deleted later | The override keeps the edit, is under the new master on every device, keeps its member row, and survives the old series' deletion (#288). |
| A split that keeps the old series, with another event deleted in the same push, one record per batch, the splitter's clock an hour behind, another device editing the override and syncing after the first batch | The old series' end goes in the group with the move; the override is under the new master everywhere, with the edit (R2-2). |
| A series master held back (too large, or refused for good) while overrides are edited: of another series, of its own, and a split of it pushed several times before the update, with another device editing the moved override; a split of another series meanwhile (also one that moves the time); an edit of another series that ends, with and without that split | The other series' override goes; its own waits with it; the split waits whole (new master, move and the old series' end), so the edit does not take the override back once it goes; a split of another series waits whole too, so no device sees the old series end without the new one while the other series was held back before the push (R2-1); the ended series' edit goes without a split, and waits with it otherwise (F2). |
| A split that keeps the old series, with an edit of another series in the same push that CloudKit refuses for good: one record per batch; halved after `limitExceeded` with the old series' end in the first half (#314) | The old series' end, the other series, the new master and the move go as one group (within `MAX_GROUP` and one request), so the refusal stops all of them: no device sees the old series end without the new one. Once the other series goes, the split goes whole. Over `MAX_GROUP`, or halved below the group's size, the end can still land first (8.1 step 2, residual); every device converges once the other series goes. Halved below the group's size with a new series, or another series' override, refused for good: dropping the group does not count as a failed batch, so the split goes in the same push. |
| A split whose old master's end CloudKit refuses for good, while its moves do not go as one group (one record per batch, or halved to single records), in the push that sends them or the next one; another device edits the moved override | The old master goes first, so the new master is still pending when the end is refused, and the move waits with it; once the end goes, the override is under the new master everywhere, with the edit (F1). |
| A receiver that holds the new master in quarantine edits the moved override | The push sends the override under the new master, not detached; once the master applies there the row is under it again, nothing pushed for that; if the master is deleted elsewhere without the override, the override goes with it (#289). |
| An override (with a member) arrives under a master that this device deletes while CloudKit refuses that deletion for good (a Replace's deferred deletion), or whose deletion is already in the cloud while CloudKit refuses the override's; another device then splits the series, deleting the old master or keeping it | The receiver holds the override and its member in quarantine with their deletions; the split's version of the override is written there, the deletions are dropped, and the override and its member survive under the new master on every device (#321). |
| A save answered `unknownItem` whose record was created again before the pull, the new version held in quarantine here | The stale deletion is not applied; the version applies after the update (#287 round 2). |
| A Replace whose deletion of a record this device lacks CloudKit refuses for good | The Replace finishes; the deletion waits in the log, the table's key-holding rows with it; the push pauses on it with `deletion_refused` after 3 cycles; once CloudKit takes it, everything goes and nothing is folded (#290). |
| Two dinners swap days, a chain of dinners each one day later, and a swap that a Replace left to the push; one record per batch, another device syncing between batches | The moves go as one group and nothing is folded; a group CloudKit cannot take in one request goes again without the group, not held back (#292). |
| A Replace brings back a list that a device deleted, under a name that device's stricter validator refuses, with an item | The device holds the list in quarantine and the item waits for it (its tombstone does not make the item an orphan); nothing is deleted; after the update both apply. |
| Erase during an in-flight pull; turn-off during an in-flight push; join during an in-flight pull | Nothing is written after the change, and no native call or batch is started after it (sync epoch, 8.10). |
| `albums` and `media` in phases 1 to 4 | Their rows are neither pushed nor applied; their log entries stay. |
| Restore while sync is on | Refused inside `importBackup`; nothing changed. |
| Erase while sync is on | Nothing pushed; sync state cleared. |
| Participant removed, share stopped, zone deleted (also when reported by the database change feed) | Device turns sync off, keeps its data, reports why. |
| `participantMayNeedVerification` | Pauses and asks for the invitation link again. |
| Quota exceeded | Pushes pause, pulls continue. |

### 16.3 Convergence test

A seeded random test runs three devices through a few hundred random operations (create, edit, delete across tables, including natural-key collisions, natural keys that move or change hands, member removals and cascades), random sync interleavings, injected failures (failed batches and fetches, crashes before acknowledgement, expired change tokens, saves of records deleted or changed meanwhile, records CloudKit refuses for good, parents and children, saves and deletions alike, once or until the app update, deletions refused cycle after cycle, rows too large to send until the person shortens them (series masters among them, while the overrides of other series are edited and split), sync turned off mid-run, often while rows are held back, and the household joined again, or replaced from an owner device whose data drifted while it was off, with rows held back during the Replace), series splits ("this and following": forward, at a cut after the series' start, and backward, the occurrence moved before it, the original starts shifted with it, as `lib/event-series.ts` makes them) with members on the moved overrides, across batch boundaries and halvings, with the moved overrides edited concurrently elsewhere, dinners moved along chains and rotations through a free day, Replaces with deletions CloudKit refuses for good, and one device with a stricter validator, on list names, on rows of the natural-key tables and on half the masters splits make, that is later "updated". When all devices then sync until quiet, the test exports each database with `exportBackup` (device-only kv removed) and expects the three to be identical, with empty quarantines and the cloud equal to them record by record, content included. It also checks that nothing was lost: every row ever created still exists, unless a person deleted it (or a row it cascades from, as a person last placed it), a join replaced it before it reached iCloud, a Replace deleted it (its record was in the zone when the Replace fetched it, and the replacing device did not have it), or it lost a natural-key collision or fold to a row that is itself accounted for. A Replace's saves count as the sync's own writes: they outrank edits other devices made without having pulled them. Two rows that each lost to the other fail this, and so does a collision between two rows both last written (changed or deleted) on one device, unless another device changed one of them without having that write: that device never had them on one key, so the sync lost the row. A parent deletion accounts for a row only when that deletion is accounted for itself, and never for a row the person who deleted the parent had moved away from it first (a split's override; a Replace's version of the row aside); a row deleted with its parent stops being accounted for so once a join or a Replace brings it back. Every override must end under the last master a person gave it (or one a concurrent move, a Replace, or a join that dropped an unsent move gave it). It runs a fixed set of seeds in CI and prints the seed on failure; more seeds run locally through `SYNC_FUZZ_SEEDS` and `SYNC_FUZZ_OPS`.

### 16.4 Guards

- `lib/no-cloud-code.test.ts` (section 13) with mutation tests, including the public-share and push rules.
- The introspected config with and without the flag (13, rule 6): entitlements, the Production environment, no `usesIcloudStorage`, no scene manifest.
- `modules/openslate-household-sync/files.test.ts`: native files on disk and tracked by git, as for text recognition; the podspec names only system frameworks; `swiftc -parse` on the Swift sources when `swiftc` is available.
- The config plugin applied to a fixture `AppDelegate.swift` produces exactly one invitation method, which stores the invitation and does not accept it.
- The installed `expo-modules-core` AppDelegate sources do not mention `userDidAcceptCloudKitShareWith` (section 5).
- The sync shape golden test (8.7).
- `migrations-v10.test.ts` and the `sync_files` step's migration test (at the next free version) with golden schemas, and backup round trips that leave out the sync tables and keys.

### 16.5 Manual device checklist (two Apple IDs)

Needs a build with `OPENSLATE_ICLOUD_SYNC=1` on the wall iPad (owner's Apple ID) and on an iPhone signed in to a different Apple ID.

1. Entitlements (phase 2): `codesign -d --entitlements - --xml <path to OpenSlate.app>` shows exactly the entitlements of section 6 for the flagged build: the container list is only the container, the services are only `CloudKit`, the environment is `Production`, and there is no `ubiquity` key (development signing may add `com.apple.developer.icloud-container-development-container-identifiers`, which is expected). For an unflagged build it shows no iCloud key. Empty output is a failure, not a pass. Fresh install of the flagged build (phase 3, which adds the screen): the app behaves as before; Household sharing shows Off and nothing is in iCloud.
2. Turn on with no iCloud account: the screen explains and stops. Sign in, Turn on: the progress finishes; the CloudKit Console shows the zone in Production.
3. Invite by Messages to the second parent's Apple ID phone number; the sheet offers no "Anyone with the link" option. On the iPhone, tap the link: OpenSlate opens and offers to join, naming the household and the owner as iCloud reports the owner. Join: the household appears; pick her member.
4. Repeat with the QR code (Camera app) and with Copy Link pasted into Join a household.
5. Close OpenSlate on the iPhone completely, then tap the invitation link: the app starts and shows the join question.
6. Add a grocery item on the iPhone on mobile data: it appears on the iPad within about a minute. Add an event on the iPad: it appears on the iPhone when OpenSlate is opened.
7. Edit the same chore title on both within a few seconds while both are offline, then reconnect: both show the same title.
8. Delete a list on the iPad while the iPhone is offline and adds an item to it; reconnect: the list is gone on both.
9. Set a PIN on the iPad only: the iPhone has none, and its own PIN can be set separately. Turn sync off and on again on the iPad with Use the household in iCloud: its PIN is still set.
10. Add a photo on the iPhone (phase 5): it appears in the iPad's album and in the screensaver.
11. Remove the second parent on the iPad: the iPhone shows the notice and keeps its data. Invite again, join again.
12. Make a change on the iPad while offline, then turn off: the screen shows the pending change. Turn on again and choose Use the household in iCloud: the count is shown again, and the data is the same as on the other devices.
13. Try to restore a backup while sync is on: refused with the message.
14. Install an older build on the iPhone after the iPad has written records with a newer sync shape: the iPhone pauses with "Update OpenSlate".
15. Turn on sync on a second device signed in to the owner's Apple ID: it offers to join the existing household; both converge.
16. CloudKit check (phase 3). Development builds only, Household sharing, behind the PIN: in a throwaway zone `probe` the app saves a record, deletes it, saves it again with the old system fields, deletes a missing record in an atomic batch, and fetches the zone's changes since before the first save. It shows whether the save answered `unknownItem` or re-created the record, whether the delete answered `unknownItem`, and whether the feed reported the deletion (8.4; section 19), then deletes the zone. Record the answers in the phase 3 pull request.
17. CloudKit check (phase 3), with item 16's probe zone: a deletion in an atomic batch never answers `invalidArguments`, `constraintViolation` or `limitExceeded` for its record. The push does not hold a deletion back, and pauses on one refused on 3 cycles (8.1, step 3). If CloudKit can refuse a deletion for good, record which code and when, and revisit 8.1 step 3 before sync can be turned on.

## 17. Build plan

Each phase is one pull request that can merge on its own, keeps sync off by default, and leaves the app working without it. The first draft's schema-only phase is merged into the engine phase, so migration v10 is frozen only once the engine that uses it is complete. The issue's suggested split maps as follows: "tests with two simulated devices", "push of local changes" and "pull and merge" are phase 1; "settings screen" is phase 3; "pairing" is phase 4. Follow-up issues are filed and linked from #244 once this design is accepted.

| Phase | Scope | Acceptance tests |
| --- | --- | --- |
| 1. Sync engine, schema v10 and fake CloudKit | Migration v10 (`sync_records` with change tags and tombstones, `sync_quarantine`), the `sync.*` kv keys in `kv-keys.ts`, `DEVICE_ONLY_TABLES`, `BACKUP_UPGRADES[10]`, `eraseAll` clearing, the synced-row rule in the `migrations.ts` header. `lib/sync/` (types, codec with sync shape 1, row upgrades and record-name checks, merge, the apply pipeline with quarantine and its stamp-checked recheck, the engine with push (held-back records, natural-key deletions ahead of saves, push conflicts through the pull pipeline), pull, the resumable first upload with `Meta` uploader and heartbeat, Replace, reconcile and join, the scheduler gate and the sync epoch), `FakeCloudKit`, the exported row validator in `backup.ts`, the restore guard in `importBackup` (dormant until a device can turn sync on), and the `join` job in `lib/backup/busy.ts`. `albums` and `media` stay outside the synced set. Nothing in `app/`, `components/` or `hooks/` imports `lib/sync` yet. | `migrations-v10.test.ts` with golden `v10-schema.json`; `backup-v10-on-v9.test.ts`; backup export has no sync table or key; erase clears them; the sync shape golden test; every scenario in 16.2 except the screen and phase 5 ones; the convergence test (16.3); a guard that no app code imports `lib/sync`. |
| 2. CloudKit module and config plugin (build flag) | `modules/openslate-household-sync` (Swift and its `index.ts`), `cloudkit-transport.ts`, `app.plugin.js` (entitlements, `CKSharingSupported`, the AppDelegate hook with the invitation slot), `OPENSLATE_ICLOUD_SYNC` and `OPENSLATE_ICLOUD_CONTAINER` in `app.config.ts` and the install script, the `.ckdb` schema file, the no-cloud-code allowance. No screen, so this phase makes no CloudKit call; the device checks that need one (the Production environment, `unknownItem`) are in phase 3. | Introspected config test with and without the flag; module files and `swiftc -parse` test; AppDelegate fixture test; the expo-modules-core and scene manifest guards; no-cloud-code mutations, including the public-share and push rules; owner: a flagged build signs, installs and launches, and the entitlements check of 16.5 item 1 passes. |
| 3. Household sharing screen (owner and same Apple ID) | `app/settings/sharing.tsx` (turn on with the conditional `Meta` and the resumable first upload, the stopped-upload choices of 7.2 step 4 (start over, Replace, Delete), status with the quarantine and held-back counts, sync now, turn off with the pending count and the unfinished-upload warning, choose a copy when turning on again), `syncRuntime.ts`, scheduler and epoch wiring, the join pipeline for Use the household in iCloud and for same-Apple-ID devices, error states, the restore refusal message on the Backup screen, the development-only CloudKit check (16.5, item 16), labelled placeholders for pictures on another device (9), privacy copy for rows (15), README. | Sync-off spy test through the real runtime; first upload, resume, stopped-upload and re-enable choices against the fake; the Backup screen shows the restore refusal while on; erase pushes nothing; manual: 16.5 item 1 (fresh install) and items 2, 12, 13, 15 and 16 (the CloudKit Console shows the zone in Production; a second device on the same Apple ID joins and both converge; the CloudKit check's answers are recorded). |
| 4. Invite and join across Apple IDs | Zone share with private-only permissions and the public-permission reset, `UICloudSharingController`, QR code, the invitation slot and event, confirm (household and owner name) then accept, paste-link fallback, join flow with Back up first, Join a household in onboarding, people list, remove, stop sharing, leave. | Join (including an invalid row and an orphan in the zone), leave, remove and stop-sharing scenarios against the fake; manual: 16.5 items 3 to 9 and 11 on two Apple IDs. |
| 5. Photos, pictures and albums | Migration `sync_files` at the next free version; `albums` and `media` join the synced set (the next free sync shape, shape 3 if nothing else lands first), with a one-time upload of their rows; `File` records, the upload and download queue with the size cap; Include photos and videos; labelled placeholders and the delete question; safe-name checks; quota handling; the photo privacy copy (9). Unblocks #186. | Photo added on device A appears on device B after its file downloads; labelled placeholder until then; deleting a photo that is not on the device asks first; delete removes the `File` record; unsafe names refused; a file over the cap stays local and shows "Too large to share"; a phase 4 build pauses on the new sync shape; quota pause; manual: 16.5 items 10 and 14. |

## 18. What needs the owner

Apple Developer portal (team `KNGB46K68M`, bundle id `com.openslate.app`), before phase 2 can be tested on a device:

1. Certificates, Identifiers & Profiles, Identifiers, iCloud Containers: register `iCloud.com.openslate.app`.
2. Identifiers, App IDs, `com.openslate.app`: enable the iCloud capability with CloudKit, then Edit and assign the container `iCloud.com.openslate.app`. The install script's automatic signing (`-allowProvisioningUpdates`) then fetches profiles that include it. Turning on iCloud with CloudKit and this container in Xcode's Signing & Capabilities with automatic signing also does steps 1 and 2; check in the portal that the App ID shows iCloud with CloudKit and the container assigned. The keys Xcode writes into the generated `ios/` folder do not count: the next `expo prebuild --clean` discards them (section 6.1).
3. CloudKit Console (icloud.developer.apple.com), container `iCloud.com.openslate.app`: import `cloudkit-schema.ckdb` (from phase 2) into Development, either in the Console or with `xcrun cktool import-schema` after storing a management token with `xcrun cktool save-token` (the token stays in the Mac's Keychain and is never committed), then Deploy Schema Changes to Production. A build cannot create the record types itself, because it is pinned to Production (section 6).

Devices and accounts, for phases 2 to 5:

4. Install OpenSlate on the second parent's iPhone: connect it to the Mac once with Developer Mode on, so the script registers it to the team, or distribute through TestFlight (external testers need a Beta App Review).
5. Make sure the wall iPad's Apple ID has iCloud storage for the household and, in phase 5, its photos. The second parent's additions count against it too.
6. Run the manual checklist (16.5) on the wall iPad and an iPhone with a different Apple ID, and report the results in each phase's pull request. Simulators cannot cover accepting a share between two Apple IDs.
7. Decide the open questions in section 19 marked "owner".

## 19. Open questions and decisions

To verify on a device (phases 3 and 4; phase 2 makes no CloudKit call, and the CloudKit check of 16.5 item 16 answers the third and fourth questions):

- That a development-signed build with `com.apple.developer.icloud-container-environment` set to `Production` reads and writes the Production environment. If not, the household starts in Development and must be set up again for a TestFlight or App Store build.
- That `encryptedValues` works for records in a zone-wide share on both sides. If not, `data` becomes a plain field (still encrypted at rest by Apple), and the privacy copy says so.
- Whether saving a record that was deleted meanwhile fails with `unknownItem` or re-creates it (8.4), and whether a delete of a missing record inside an atomic batch answers `unknownItem` (4.2). Both converge; the copy of the user-facing rule depends on it.
- That the zone change feed reports the deletion of a record created and deleted between two fetches of a device (8.4). If not, such a record's children wait in quarantine on that device.
- That `availablePermissions` without `.allowPublic` hides "Anyone with the link" on iPadOS and iOS (7.3).
- That a link tapped while OpenSlate is not running reaches `takePendingInvitation` (section 5).
- Whether iOS sends any email of its own when a participant is added (7.1). The flow does not rely on it.

Owner decisions:

- Issue #244 asks that sync "never require an account". This design reads that as "no OpenSlate account": nothing needs an account while sync is off, and a device that turns sync on uses the iCloud account it is already signed in to. Please confirm this reading.
- Should a participant be able to invite others (CloudKit administrator role)? Recommended: no for v1.
- Default of Include photos and videos once sync is on (proposed: on).
- `MAX_SYNC_FILE_BYTES` (proposed: 100 MB; larger videos stay on the device that has them).
- Move the household-wide kv settings (`time_format`, `sleep.settings`, `tasks.timeBlocks`, `weather.settings`) into `households.settings` so they sync? Proposed as a follow-up after phase 4.

Decided in this revision: no public share ("Anyone with the link"), enforced in code and by source rules (7.3, 13, 15).

For the implementation:

- The exact one-completion-per-day rule for `task_completions` (8.5), checked against `lib/taskDay.ts` and the repeat modes of v9 in phase 1.
- Polling intervals (60 s foreground, 5 min while the screensaver is on), the tombstone retention (180 days) and the upload heartbeat (refreshed at most once a minute, stale after 10 minutes) are starting values to tune.

Deferred, not in this plan:

- Silent push (`CKDatabaseSubscription`) for updates within seconds and while the phone's app is closed. It needs remote notification registration (Apple's push service, still no server of the project's), a change to no-cloud-code rule 2, and a privacy copy change.
- A local-network fast path (option 2) for large photo transfers at home, on top of the same engine.
- An Android or web participant through a different transport (option 3), using the same `SyncTransport` seam.
