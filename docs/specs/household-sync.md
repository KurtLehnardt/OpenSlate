# Household sync across devices (iCloud sharing)

Status: draft for review. Refs #244. Related: #186 (photos from family phones), #188 to #190 (EventKit calendars), #191 (gap analysis). No code changes in this document; the build plan in section 17 is split into small pull requests that each keep sync off by default.

## 1. Problem

OpenSlate keeps every household on one device. The wall iPad has the calendar, chores, lists and meals, and the only way to move data to another device is backup and restore (`apps/mobile/lib/db/backup.ts`, `apps/mobile/lib/backup/`). `README.md` lists "No sync between devices yet" as a known limitation.

The concrete need: a second parent, with a different Apple ID, a different Google account and their own iPhone, joins the household of the wall iPad. Both of them see and edit the same calendar, chores, lists and meals, at home and away from home (adding a grocery item at the store is the most common case). The owner of the wall iPad asked whether the second parent "gets an email invite when I add her". An invite flow by link, Messages, email or QR code is wanted.

Skylight solves this with its own hosted service and a free phone app. OpenSlate cannot: the app is local first, `apps/mobile/lib/no-cloud-code.test.ts` fails if cloud code or a hosted backend dependency comes back, and issue #244 rules out any hosted backend that the project runs.

The database was prepared for this. Every synced table has `created_at` and `updated_at`, triggers append to `change_log` on every insert, update and delete, and kv `device_id` was seeded by migration v1 "to identify this device to a future sync engine". The header of `apps/mobile/lib/db/migrations.ts` already describes how a sync engine reads and acknowledges `change_log` and how it applies remote changes without echoing them. Nothing reads the change log yet.

## 2. Goals, constraints and non-goals

Goals and constraints (from issue #244 and the owner):

- G1. Opt-in. A default install stays fully local and sends nothing anywhere. No CloudKit call is made until a person turns sync on or opens an invite link.
- G2. No hosted backend that the project runs, and no OpenSlate account.
- G3. Works between people with different Apple IDs.
- G4. Works away from home (mobile data, another Wi-Fi), not only on the home network.
- G5. An invite flow: link, Messages, email or QR code.
- G6. Shares the calendar (OpenSlate's own events), chores and routines, rewards, lists, meals, recipes, pantry, members, photo albums and calendar subscriptions. Photos and pictures follow in a later phase.
- G7. Sync can be turned off again on any device, and turning it off never deletes local data.
- G8. The PIN stays per device.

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

What CloudKit gives the sync engine for free: authentication, transport encryption, a per-zone change feed with server change tokens (including a deletion feed), optimistic concurrency through record change tags (a save with the `ifServerRecordUnchanged` policy fails with `serverRecordChanged` and returns the server's record), binary assets (`CKAsset`) for photos, and per-field encryption (`encryptedValues`).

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
| Deletes | Deletion feed from the server | Must keep tombstones until all peers ack | Must keep tombstones in files |
| Photos | `CKAsset` | Direct transfer | Copy files (doubles storage) |
| Native work on Expo SDK 54 | One Swift module and a config plugin (precedent: `modules/openslate-text-recognition`) | Network.framework module, Bonjour, Local Network permission | Bookmarks and file coordination module |
| App-level cryptography | None (Apple's) | Likely | Likely |
| Owner setup | Developer portal: iCloud capability, container, schema deploy | None | Share a folder, pick it on each device |
| Android later | No | Possible | Possible |
| Data at rest | Owner's iCloud, sensitive field encrypted with `encryptedValues` | Devices only | Plain files at the provider |

### 3.5 Recommendation

**CloudKit with a zone-wide share (option 1).** It is the only option that meets G3, G4 and G5 together without a server the project runs: the household lives in the owner's iCloud, the second parent joins with her own Apple ID through Apple's invite sheet, and changes reach the wall iPad from anywhere. CloudKit also supplies the parts that options 2 and 3 would have to build and secure by hand (serialized writes with change tags, a deletion feed, assets, authentication and encryption), so OpenSlate ships no cryptography of its own.

The costs are accepted and handled: Apple-only (the transport seam keeps a later option-3 transport possible for Android), a paid team and portal steps (section 18), the owner's iCloud quota (photos are opt-out, section 9), and one native module (section 5). Option 2 can be added later as a fast local path for large photo transfers, on top of the same engine.

## 4. Architecture

```
  Wall iPad (owner's Apple ID)            Second parent's iPhone (her Apple ID)
  +----------------------------------+    +----------------------------------+
  | openslate.db                     |    | openslate.db                     |
  |   synced tables -> change_log    |    |   synced tables -> change_log    |
  |   sync_records (device only)     |    |   sync_records (device only)     |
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
- `apps/mobile/lib/sync/codec.ts`: a row to a record and back (section 4.1).
- `apps/mobile/lib/sync/engine.ts`: push, pull, apply and reconcile (section 8). Pure TypeScript over a `Driver` and a `SyncTransport`, so it runs under vitest in node.
- `apps/mobile/lib/sync/merge.ts`: the version stamp, the conflict rule and the natural-key folds.
- `apps/mobile/lib/sync/scheduler.ts`: when a sync cycle runs (section 8.8), and the "sync off means no call" gate.
- `apps/mobile/lib/sync/cloudkit-transport.ts`: the only file that loads the native module, with `requireOptionalNativeModule('OpenSlateHouseholdSync')` (null in Expo Go, on Android and in tests).
- `apps/mobile/lib/sync/testing/fake-cloudkit.ts`: an in-memory CloudKit with the same semantics, for the two-device tests (section 16).
- `apps/mobile/modules/openslate-household-sync/`: the local Expo module in Swift and its config plugin (section 5).
- `apps/mobile/components/sync/syncRuntime.ts`: builds the engine with the CloudKit transport, as `weatherRuntime.ts` and `krogerRuntime.ts` do for their features.
- `apps/mobile/app/settings/sharing.tsx`: Settings, Household sharing (sections 7 and 11).
- Changed: `lib/db/migrations.ts` (v10, v11), `lib/db/kv-keys.ts`, `lib/db/backup.ts` (device-only tables, an exported row validator, the restore guard), `app/onboarding/index.tsx` (Join a household), `lib/no-cloud-code.test.ts`, `app.config.ts`, `scripts/ios-device-install.sh`, `PRIVACY.md`, `apps/mobile/store/data-safety.md`, `README.md`.

### 4.1 CloudKit layout

- Container: `iCloud.com.openslate.app`, set at build time (section 6).
- One custom zone named `household` in the owner's private database. Participants reach it through their shared database (same zone name, the owner's user record as zone owner).
- Record types, fixed for the life of the protocol, so a schema migration in the app never needs a CloudKit schema change:

| Record type | Record name | Fields |
| --- | --- | --- |
| `Row` | `<table>:<row id>`, for example `tasks:6f1c...` | `t` (String, table name), `rid` (String, row id), `schema` (Int64, the app's `SCHEMA_VERSION` that wrote it), `stamp` (String, section 8.3), `data` (String in `encryptedValues`, the row as JSON: the raw SQLite row as backups store it) |
| `File` | `file:<kind>:<file name>`, kind `photo`, `reward` or `recipe` | `kind`, `name` (String), `asset` (Asset), `bytes` (Int64), `stamp` |
| `Meta` | `meta` | `proto` (Int64, sync protocol version, starts at 1), `householdId` (String) |

One `Row` type with the row as JSON, rather than one record type per table with one field per column, is deliberate: migrations add columns often (v2 to v9 all did), CloudKit Production schemas can only grow and must be deployed by hand, and a JSON payload in one encrypted field keeps every column end-to-end encrypted. The cost is that rows cannot be queried on the server, which sync never needs (it reads the zone change feed). A record holds at most 1 MB besides assets; app limits keep rows far below that, and an oversized row fails with a status message instead of blocking the rest.

### 4.2 Native module interface (sketch)

```ts
interface HouseholdSyncModule {
  accountStatus(): Promise<'available' | 'noAccount' | 'restricted' | 'temporarilyUnavailable' | 'unknown'>
  findZones(): Promise<{ private: ZoneRef[]; shared: ZoneRef[] }>
  createZone(): Promise<ZoneRef>
  deleteZone(zone: ZoneRef): Promise<void>
  fetchChanges(zone: ZoneRef, token: string | null, pageSize: number): Promise<{
    records: NativeRecord[]; deleted: string[]; token: string; moreComing: boolean
  }> // throws { code: 'changeTokenExpired' | 'zoneNotFound' | 'userDeletedZone' | ... }
  modify(zone: ZoneRef, saves: NativeSave[], deletes: string[]): Promise<{
    saved: { name: string; systemFields: string }[]
    conflicts: { name: string; server: NativeRecord }[]
    missing: string[]
    failed: { name: string; code: string; retryAfterSeconds?: number }[]
  }>
  downloadAsset(zone: ZoneRef, name: string, destPath: string): Promise<void>
  ensureShare(zone: ZoneRef, title: string): Promise<{ url: string }>
  presentShareSheet(zone: ZoneRef): Promise<{ changed: boolean }>
  participants(zone: ZoneRef): Promise<Participant[]>
  removeParticipant(zone: ZoneRef, participantId: string): Promise<void>
  stopSharing(zone: ZoneRef): Promise<void>
  acceptShareUrl(url: string): Promise<ZoneRef>
  leaveShare(zone: ZoneRef): Promise<void>
  qrCodePng(text: string, size: number): Promise<string> // file:// URI, CoreImage, no network
  // event: onShareAccepted(ZoneRef), sent by the AppDelegate hook (section 5)
}
```

`systemFields` is the record's encoded system fields (`encodeSystemFields`, base64). JavaScript treats it as opaque and stores it in `sync_records`, so the next save carries the right change tag. Saves are sent with `ifServerRecordUnchanged`; the module splits batches when CloudKit answers `limitExceeded` (about 400 items per request) and returns `retryAfterSeconds` for `requestRateLimited`, `zoneBusy` and `serviceUnavailable`.

## 5. Expo native-module feasibility (SDK 54)

The app is on Expo `~54.0.38`, React Native 0.81.5, expo-modules-core 3.0.30. Findings:

- **A local Swift module is proven here.** `modules/openslate-text-recognition` is an autolinked local Expo module (`expo-module.config.json`, a podspec with iOS 15.1, `requireOptionalNativeModule` in `index.ts`, a test that the native files are tracked by git). The new `modules/openslate-household-sync` copies that shape. CloudKit, UIKit and CoreImage are system frameworks (`s.frameworks = 'CloudKit'`), so no third-party pod is added.
- **iOS 15 is enough.** Zone-wide sharing (`CKShare(recordZoneID:)`) and `encryptedValues` need iOS 15; the pods already target 15.1.
- **Entitlements and Info.plist come from a config plugin.** `scripts/ios-device-install.sh` runs `expo prebuild --clean` every time, so hand edits to `ios/` do not survive. The module ships `app.plugin.js`, referenced from `app.config.ts`, which adds the iCloud entitlements and `CKSharingSupported = true` (section 6).
- **The share-accepted callback needs an AppDelegate hook.** When a person taps an invitation link, iOS calls `application(_:userDidAcceptCloudKitShareWith:)` on the app delegate. The generated `AppDelegate.swift` subclasses `ExpoAppDelegate`, and expo-modules-core 3.0.30's `ExpoAppDelegateSubscriberManager` does not forward that method (checked in `node_modules/expo-modules-core/ios/AppDelegates/`). The app has no scene manifest, so the app-delegate method is the one iOS calls. The config plugin therefore adds that method to `AppDelegate.swift` with `withAppDelegate`, handing the metadata to the module, which accepts the share (`CKAcceptSharesOperation`) and sends `onShareAccepted` to JavaScript.
- **A fallback that needs no hook.** The join screen also accepts a pasted invitation link (or one opened from a QR code). The module resolves it with `CKFetchShareMetadataOperation(shareURLs:)` and accepts it. If the AppDelegate hook ever breaks after an Expo upgrade, joining still works.
- **Presentation on iPad.** `UICloudSharingController` is presented from the root view controller as a popover anchored to the Invite button, as the share sheet already is elsewhere.
- **Expo Go, simulator, tests.** In Expo Go and on Android the module is absent and Settings, Household sharing says that sync needs the installed app. CloudKit works in the simulator with an iCloud account signed in, but accepting a share between two Apple IDs must be tested on devices (section 16.5).
- **Expo upgrades.** The AppDelegate insertion is the fragile part. A test reads the plugin's output against a fixture AppDelegate (as `native-patch.test.ts` guards the expo-calendar patch), and the paste-link fallback keeps the feature usable.

Verdict: feasible on SDK 54 with one local module (estimated 500 to 700 lines of Swift) and one config plugin.

## 6. Entitlements, container and build setup

The config plugin adds, only when the build flag is set:

| Key | Value |
| --- | --- |
| `com.apple.developer.icloud-container-identifiers` | `["iCloud.com.openslate.app"]` |
| `com.apple.developer.icloud-services` | `["CloudKit"]` |
| `com.apple.developer.icloud-container-environment` | `Production` (see below) |
| Info.plist `CKSharingSupported` | `true` |

Nothing else: no `CloudDocuments`, no key-value store identifier, no new background mode, no change to `aps-environment`.

- **Build flag.** `OPENSLATE_ICLOUD_SYNC=1` turns the plugin on. Without it the build is exactly as today: no iCloud entitlement, and Settings, Household sharing says this build has no sync. `scripts/ios-device-install.sh` passes the flag through and refuses it together with `FREE_ACCOUNT=1`, because personal teams cannot sign the iCloud capability (the script already removes `aps-environment` for them). Once the owner has finished the portal steps and the device checklist, a later pull request can make the flag default to on for the owner's bundle id.
- **Container per team.** The container belongs to the team in `eas.json` (`KNGB46K68M`) and the bundle id `com.openslate.app`. A fork that builds with another team or `BUNDLE_ID` sets `OPENSLATE_ICLOUD_CONTAINER` to a container of its own; the plugin refuses to add the default container to a different bundle id.
- **Environment.** CloudKit keeps Development and Production data apart. Builds installed by the script are development-signed and would use Development by default, while TestFlight and App Store builds use Production. If the household moved from one to the other, its data would seem to disappear. The plugin therefore pins `com.apple.developer.icloud-container-environment` to `Production` from the first build, and the owner deploys the schema to Production before the first device test (section 18). This must be confirmed on a device in phase 3 (section 19).
- **Schema.** The three record types of section 4.1 are created in the Development environment (by the first development run, or by importing `modules/openslate-household-sync/cloudkit-schema.ckdb` in the CloudKit Console) and then deployed to Production. They never change for protocol version 1.

## 7. Invite and join flow

### 7.1 Does the second parent get an email when she is added?

Not automatically, and not from OpenSlate, which has no server and sends nothing. When the owner taps Invite on the wall iPad, Apple's sharing sheet opens. The owner adds her by the email address or phone number of her Apple ID and sends the invitation through Messages, Mail, AirDrop or Copy Link. That message is sent from the owner's own Messages or Mail account. She then taps the link on her iPhone. (Whether iOS also sends a notice of its own is checked on the device in phase 5; the flow does not depend on it.)

### 7.2 Owner turns sync on (wall iPad)

1. Settings, Household sharing. The screen is an admin area gated by the PIN like Backup & Restore (`lib/pin-guard.ts`). It says, in plain words: the household is stored in this iPad's iCloud account and shared only with the people invited; Apple stores it; OpenSlate has no server and cannot see it; sync is off until turned on; the PIN and device settings stay on each device.
2. Turn on. The app checks `accountStatus`. If no iCloud account is signed in, it explains how to sign in (iPadOS Settings) and stops.
3. If the private database has no `household` zone, the app creates it, writes `Meta`, and uploads every row of `SYNCED_TABLES` as a snapshot (section 8.1, first upload), with progress. If a zone already exists (sync was on before, or another device with the same Apple ID created it), the app asks which copy to keep (section 11.2).
4. kv `sync.enabled` is set to `1`; the scheduler starts.

### 7.3 Owner invites the second parent

1. Household sharing, Invite a parent. The app creates the zone-wide share if there is none (`publicPermission` none, so only invited people can open it; title: the household name) and presents `UICloudSharingController`.
2. The owner adds her by her Apple ID email or phone number, leaves the permission at "Can make changes", and sends the invitation by Messages or Mail, or copies the link.
3. In person, the owner can instead tap Show QR code after adding her. The QR code holds the same share link (generated on the iPad with CoreImage). She scans it with the iPhone Camera app. A QR code alone cannot let anyone in: only people added in step 2 can open the link.

### 7.4 The second parent joins (iPhone)

She needs OpenSlate installed on her iPhone first. The app is not in the App Store yet, so the owner installs it from source on her phone or through TestFlight (section 18). Her phone must be signed in to iCloud with the Apple ID the owner invited.

1. She taps the link in Messages or Mail (or scans the QR code). iOS opens OpenSlate and the AppDelegate hook hands the share to the module, which accepts it. If the hook did not fire, she opens OpenSlate, chooses Join a household (on the welcome screen of a fresh install, or in Settings, Household sharing) and pastes the link.
2. OpenSlate shows: "Join <household name>? The household's calendar, chores, lists and meals replace what is on this iPhone." On a phone that already has a household, it offers Back up first and asks for its PIN if one is set. On a fresh install there is nothing to replace and onboarding is skipped.
3. The app downloads the whole zone and installs it through the restore path: the records become a backup-shaped document, go through `validateBackup` and are written in one transaction like `importBackup`, extended so that the same transaction also clears `change_log`, fills `sync_records` and writes the sync kv keys (section 12.4).
4. "Who are you?": the existing profile picker, plus Add me. She picks or adds her own member (role admin). Her choice is kv `current_member_id`, which stays on her phone.
5. She can set her own PIN in Security. The wall iPad's PIN never reaches her phone (section 10).

### 7.5 Another device with the same Apple ID

A device signed in to the owner's Apple ID (for example the owner's own iPhone) needs no invitation: Turn on finds the existing `household` zone in the private database and offers to join it, with steps 2 to 5 above.

### 7.6 People

Household sharing lists the participants with their name as iCloud reports it and their status (invited, joined). The owner can remove a participant; that phone keeps its local copy and stops syncing (section 11). In v1 only the owner can invite or remove people.

## 8. Sync protocol

### 8.1 Use of change_log (push)

`change_log` is used exactly as the header of `lib/db/migrations.ts` describes, with three refinements:

1. **Collect.** `high = max(seq)`. Read every row with `seq <= high`, collapse by `(table_name, row_id)` keeping the last op. For `I` and `U` read the current row (if it is gone, treat it as `D`); for `D` send a delete of `<table>:<row id>`.
2. **Send.** Build each record with the codec, attach the stored system fields from `sync_records`, and save with `ifServerRecordUnchanged`, in batches.
3. **Acknowledge per row, not per batch.** For each saved or deleted record, delete that row's log entries with `seq <= high` and update `sync_records`. Records that failed keep their entries and are retried in the next cycle. (The header's single `DELETE FROM change_log WHERE seq <= :high` would lose a record that failed in a partly failed batch.)
4. **First upload.** When the owner turns sync on, the engine takes `high`, uploads every row of every synced table in foreign-key order, then deletes the log entries with `seq <= high`. Edits made during the upload have a larger `seq` and are pushed next.

`compactChangeLog()` at startup stays as it is. While sync is off the log keeps recording, bounded by compaction to one entry per row.

### 8.2 Pull and apply

1. Fetch the zone's changes since kv `sync.tokens.zone`, page by page, until `moreComing` is false. All pages are buffered before anything is applied, because a child row can arrive in an earlier page than its parent.
2. If any record has `schema > SCHEMA_VERSION`, or `Meta.proto` is newer than the app knows, nothing is applied and nothing is pushed; the device pauses with "Update OpenSlate on this device to keep syncing" (section 8.7).
3. Older records are upgraded with the backup upgrades (`BACKUP_UPGRADES`, wrapping the row as a one-table backup), then checked with the backup row validator (section 8.6).
4. One transaction, with `PRAGMA defer_foreign_keys = ON`, in foreign-key order: apply each record by the rule in 8.3, apply deletions by 8.4, run the folds in 8.5, then the orphan rule in 8.4. Writes are `INSERT ... ON CONFLICT (id) DO UPDATE` with every column, never `INSERT OR REPLACE`, and carry the remote `updated_at`, so the touch trigger leaves it alone.
5. In the same transaction: delete the `change_log` entries that the plain applies produced (echo removal), but keep those produced by folds and the orphan rule, because those deletions must reach the cloud; save the new change token in kv. Data and token commit together, so a crash repeats the whole pull.
6. After commit: `emit(table)` for every table touched, so the screens and the notification scheduler refresh.

### 8.3 Conflicts: last write wins per row

Each version of a row carries a **stamp**: `<time>|<device_id>`, where time is an ISO-8601 UTC instant with milliseconds. When a device pushes a row it sets `time = max(row.updated_at, previous stamp time + 1 ms)`, where the previous stamp is the one stored in `sync_records` for that row (the version this edit replaced). Stamps compare as strings: time first, then `device_id` (kv `device_id`, a random uuid) as the tie-break. The `+ 1 ms` makes the stamp a per-row hybrid logical clock: an edit always outranks the version it was made on, even when this device's clock is behind the device that wrote that version. No full hybrid logical clock is needed, because CloudKit's change tags already tell a sequential edit from a concurrent one; the stamp only decides between truly concurrent edits.

The rule for a pulled record R of row X:

1. If `sync_records[X]` already holds R's change tag, R is this device's own version coming back. Ignore it.
2. Otherwise, if X has no pending entry in `change_log`, accept R: apply it and store its system fields and stamp.
3. Otherwise both devices changed X concurrently. Compare R's stamp with the stamp the pending local edit would get. If R wins, apply R and drop X's pending entries. If the local edit wins, keep it and store R's system fields, so the next push overwrites R without another conflict.

The same comparison runs when a push gets `serverRecordChanged`: the server's record is R. Both sides use the same pure function, so every device reaches the same winner.

Consequences, accepted for a family: concurrent edits to different fields of the same row keep only one of them (renaming a chore on the phone while ticking it done on the iPad). Rows that are naturally separate never conflict: two people adding items to the same list create separate `list_items` rows.

### 8.4 Deletes and tombstones

- Members are soft-deleted (`members.deleted_at`). That is an update and syncs as one. As a special case, a non-null `deleted_at` is sticky: if the winning version has `deleted_at` null but the losing one had it set, the merged row keeps the losing `deleted_at`. A removed member never comes back because of a concurrent rename.
- Every other table deletes rows. The trigger logs `D` with the row id, the push deletes the record, and CloudKit's change feed reports the deletion to every other device. **No tombstone table is needed**: the server keeps the deletion in the zone's change history.
- **Delete wins** over a concurrent update, in both directions. A pulled deletion of a row with a pending local edit deletes the row and drops the edit. A pulled update of a row with a pending local `D` is skipped and the delete is pushed. A save that comes back as `unknownItem` (the record was deleted meanwhile) is treated as a pulled deletion. (If CloudKit instead re-creates the record, every device still converges on the re-created row; the fake transport models `unknownItem`, and phase 3 checks which one CloudKit does.)
- **Cascades.** A delete that cascades locally (a list and its items) logs `D` for every child on the device that made it, so the children's deletions are pushed too. On a receiving device the same cascade runs while applying, and echo removal drops the resulting log rows. `ON DELETE SET NULL` children are updated locally on both sides and converge when the origin's updates arrive.
- **Orphans.** If a child arrives whose parent is gone (one parent deleted a list while the other added an item to it), the parent's delete wins: after applying, `PRAGMA foreign_key_check` lists the orphans, `CASCADE` children are deleted and `SET NULL` columns are cleared, and those changes are pushed.
- **Expired change token.** If CloudKit answers `changeTokenExpired`, the engine fetches the whole zone and reconciles: a local synced row that is not in the zone and has no pending entry is deleted locally (echo removed); rows with pending entries are kept and pushed.

### 8.5 Natural keys and folds

Some tables have a unique key besides `id`. Two devices can create the same thing with different ids at the same time, and applying the second one would fail on the unique index. Each is folded by a deterministic rule, so every device that sees both versions keeps the same one:

| Table | Unique key | Fold |
| --- | --- | --- |
| `event_members`, `task_members` | `(event_id, member_id)`, `(task_id, member_id)` | Keep the row with the smaller `id`; delete the other and push that delete. (The v4 comment in `migrations.ts` already asks for apply by pair.) |
| `pantry_items` | `(household_id, name_key)` | Recompute `name_key` from `name` with `pantryNameKey`, never trust the remote value, and fold collisions with `foldDuplicates` (`lib/db/pantry-keys.ts`), as restore does. |
| `meals` | `(household_id, date, meal_type)` | Keep the row with the newer stamp (then the smaller `id`); delete the other, which cascades to its linked event. |
| `households` | singleton | Only installed by joining. A remote `households` row with another id pauses sync ("This device belongs to a different household"). |
| `task_completions` | none in the schema | Two people marking the same chore done for the same member on the same household day would pay the stars twice. Keep the row with the smaller `id` when both are `done` for a task that counts one completion per day; confirm the exact rule against `lib/taskDay.ts` in phase 2 (section 19). |

Concurrent reward redemptions can take a balance below zero; parents approve redemptions anyway, so this is accepted.

### 8.6 Remote data is validated like a backup

Records come from other devices, possibly running another version or a buggy build. Every remote row goes through the same checks as a restored backup: column types, the semantic checks and NUL stripping in `lib/db/backup.ts` (exported as a row validator in phase 2), the feed address policy for `ics_subscriptions` (`isStorableFeedUrl`), safe file names for `media.file_name` and `file:` picture values (`isSafeMediaFileName`), and finally the SQLite CHECK constraints. A row that fails is skipped, logged and reported in the sync status; it never aborts the whole pull.

### 8.7 Different app versions on different devices

The app is built from source, so the wall iPad and the phone will often run different builds.

- A record from an older schema is upgraded with `BACKUP_UPGRADES` before it is applied. Every migration already has to add an upgrade step (a unit test checks it), so sync gets this for free.
- A record from a newer schema pauses the older device (8.2, step 2) instead of applying a row it does not fully understand. Pausing also stops it from pushing: otherwise its edit of a row written by the newer build would drop the newer columns. If its push reaches a newer record first, the save conflicts, the pull sees the newer schema and the device pauses.
- Rows in the cloud are not rewritten when a device upgrades. They move to the new schema when someone edits them.
- `Meta.proto` versions the sync protocol itself (record layout, stamp format). A device that does not know the protocol version pauses the same way.

### 8.8 When sync runs

Nothing runs unless kv `sync.enabled` is `1` on this device (G1). When it is:

- A cycle is pull, then push, then a second pull if the push had conflicts.
- At app start and when the app returns to the foreground.
- About 3 seconds after a local write (debounced through the db bus, `lib/db/bus.ts`).
- Every 60 seconds while the app is in the foreground. The wall iPad is always in the foreground, so a grocery item added on the phone away from home appears there within about a minute. While the screensaver or sleep mode is on, every 5 minutes.
- Never while a backup, restore or photo import holds its lock (`lib/backup/busy.ts`, `lib/photo-import-lock.ts`).
- Retries back off exponentially up to 15 minutes, and always wait at least the `retryAfterSeconds` CloudKit returns.

No background task and no silent push in v1. The phone syncs when OpenSlate is opened on it.

### 8.9 Errors and recovery

| Situation | What the device does |
| --- | --- |
| No network | Keeps working locally; edits wait in `change_log`; status shows the last successful sync. |
| iCloud signed out, or another Apple ID signed in (`CKAccountChanged`) | Pauses. The screen explains; turning sync off or signing back in resolves it. Local data is kept. |
| Owner's iCloud storage is full (`quotaExceeded`) | Pushes pause, pulls continue; the status says iCloud storage is full. |
| Share removed, participant removed, or zone deleted in iOS Settings (`zoneNotFound`, `userDeletedZone`, zone gone from the shared database) | Turns sync off on this device with a notice. Local data is kept as this device's own household. |
| Change token expired | Full fetch and reconcile (8.4). |
| Newer schema or protocol | Pauses until the app is updated (8.7). |
| Rate limited, zone busy, service unavailable | Waits `retryAfterSeconds`, then retries. |
| One bad row | Skipped and reported; the rest applies. |

## 9. Photos and other files

Photos (`<documents>/photos/<file_name>`), reward pictures (`reward-images/`) and recipe pictures (`recipe-images/`) are files; their rows hold only a file name (`media.file_name`, `image_url` `file:<name>`). The rows sync as rows. The files sync as `File` records with a `CKAsset`, in phase 6:

- When a row that names a file is pushed and the file exists locally, the file is queued for upload (`sync_files`, section 14.2). When a row arrives whose file is missing here, the file is queued for download. Until it arrives, the screens show the placeholder they already show for a file missing after a restore (`mediaFileUri` resolves null).
- The zone change feed delivers `File` records without their asset (the asset key is left out of the desired keys), and the queue downloads each asset with its own request, so a large library never blocks row sync.
- A downloaded file is written only under a name that passes `isSafeMediaFileName` (or the picture name checks), into the right folder. The module never writes outside the app's documents folder.
- Deleting a row deletes its `File` record when no other row names that file. The existing sweeps (move unnamed files to `photos-trash`, recover named files from it) keep working, because they only look at local rows.
- Settings, Household sharing has "Include photos and videos" (on by default once sync is on, with the iCloud storage note). Off means rows sync and files stay on the device that has them.
- Files count against the owner's iCloud storage, including the ones the second parent adds.

This is what lets a family phone send photos to the wall iPad (row 14 of the gap analysis, #186).

## 10. What stays per device

| Data | Why it does not sync |
| --- | --- |
| PIN, wrong-attempt count, lockout, reset notice (SecureStore `SECURE_KEYS`) | Keychain items written with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. Sync never reads `SECURE_KEYS`. Each device sets its own PIN, or none. Joining wipes the joining device's old PIN, as restore does, because it belonged to the data that was replaced. |
| Kroger client id, secret and tokens; chosen Kroger store | Keychain, this device only; a personal connection. |
| kv `current_member_id` | "Who am I" on this device. |
| kv `theme_mode`, `tasks.collapsedGroups`, `screensaver.settings`, `backup.includePhotos`, `labs.kroger`, `weather.cache` | Device preferences or device state. |
| kv `calendar.device.selected`, `.members`, `.target` | EventKit calendar ids are different on every device. Each person turns on their own iPadOS accounts on their own device. (A calendar subscription in `ics_subscriptions` does sync, so a feed added on either device shows on both.) |
| kv `time_format`, `sleep.settings`, `tasks.timeBlocks`, `weather.settings` | Household-wide in spirit, but kv is not in `change_log`. In v1 they stay per device. Moving the household-wide ones into `households.settings` (a synced JSON column) is a later step (section 19). |
| `notification_prefs`, `ics_feed_cache` | Device-local tables. Each device schedules its own reminders for the synced events and fetches subscribed feeds itself. |
| kv `device_id`, `secure_reset_*`, `last_backup_at`, `file_erase_pending`, `pantry.keyVersion` and the new `sync.*` keys | This device's own state. |

## 11. Turning sync off

### 11.1 Ways to stop

No way of stopping deletes local data. After stopping, the `sync.*` kv keys and `sync_records` (and `sync_files`) are cleared on that device, and `change_log` keeps recording as it does today.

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

- "Use the household in iCloud": this device joins like a new device (7.4, steps 2 to 5). Its local data is replaced, with Back up first offered.
- "Replace iCloud with this device's data" (owner only, confirmation and PIN): the engine overwrites every `Row` in place and deletes the records this device does not have. The share and its participants stay. Every other device receives the result as ordinary changes.

There is no automatic merge of two copies that drifted apart while sync was off; a person chooses.

## 12. Backup, restore and erase

### 12.1 Backup

Unchanged in content. `sync_records` and `sync_files` are device-only tables (added to `DEVICE_ONLY_TABLES`), and the `sync.*` kv keys are not in `BACKUP_KV_KEYS`, so a backup never carries sync state. Sync is not a backup: a deletion syncs to every device. The Backup screen keeps recommending backups, and the stale-backup reminder (`BACKUP_STALE_DAYS`) stays.

### 12.2 Restore while sync is on

A restore is a full local rewrite that logs a `D` for every old row and an `I` for every restored one. With sync on, that would replace the household for everyone, possibly with an old backup. So **restore is refused while sync is on**, with the message "Turn off household sharing on this device first". After restoring, a person who wants the restored data everywhere turns sync on and chooses "Replace iCloud with this device's data" (11.2), which says plainly that it changes the household for everyone. The guard is in `importBackup` itself (a kv check inside its transaction), not only in the screen.

### 12.3 Erase all data

`eraseAll` already clears `change_log` so that a device starting over never pushes "delete the whole household" to a shared copy. It also deletes every kv key but `device_id` and every row of the device-only tables, so the sync state is gone too. A participant's iCloud participation stays until the household is joined again or the owner removes it; erase does not call CloudKit.

### 12.4 Join reuses the restore path

Joining installs the cloud snapshot through `validateBackup` and the import transaction (7.4, step 3). `importBackup` gains an option that runs extra work inside its transaction: clear `change_log` (the rows equal the cloud, so nothing is pending), fill `sync_records` with each record's system fields and stamp, and write the sync kv keys. Everything else restore does still happens: the PIN wipe, `onboarding_complete`, the pantry key recompute, the foreign key check.

### 12.5 Backup format and device_id

The backup format gets no new fields. `schemaVersion` becomes 10, then 11, because every migration bumps it; `BACKUP_UPGRADES[10]` and `[11]` are the identity, since neither step changes a backed-up table. As today, a backup from a newer build is refused by an older one. `device_id` stays out of backups, so a device restored from a backup keeps its own sync identity.

## 13. Keeping no-cloud-code.test.ts meaningful

The test keeps everything it checks today: the removed packages, the removed modules, the Kroger, token server and Open-Meteo allowances. Its header changes from "no cloud backend" to "no cloud backend that the project runs, and one opt-in exception: household sync through the user's own iCloud". A new block, "the household sync allowance (iCloud, opt-in)", follows the Kroger and weather pattern, with mutation tests for each rule:

1. **One native module.** Only `modules/openslate-household-sync/ios/*.swift` may `import CloudKit`. The test scans Swift files under `apps/mobile/modules/*/ios/` (the generated `apps/mobile/ios/` stays skipped). A `CloudKit` import in any other module fails.
2. **CloudKit only.** The sync module's Swift must not use `URLSession`, `NWConnection`, `NSURLConnection` or any `http://` or `https://` address. It may only talk to CloudKit.
3. **One loader.** Only `lib/sync/cloudkit-transport.ts` may name `OpenSlateHouseholdSync`. No other file may require the module, import it dynamically or re-export it, the same checks the token server allowance makes for `krogerBroker`.
4. **No network in the engine.** Nothing under `lib/sync/` may call `fetch`, `globalThis.fetch` or import `expo/fetch`.
5. **One runtime.** Only `components/sync/syncRuntime.ts` builds the engine with the CloudKit transport, and the scheduler checks kv `sync.enabled` before every cycle (a source guard plus the unit test in 16.2: with sync off, the transport is never called).
6. **Exact entitlements.** `app.config.ts` is evaluated with and without `OPENSLATE_ICLOUD_SYNC`. Without it the config has no iCloud entitlement and no `CKSharingSupported`. With it the container list is exactly `iCloud.com.openslate.app` (or the fork's override), the services are exactly `CloudKit`, and there is no `CloudDocuments`, no `com.apple.developer.ubiquity-kvstore-identifier` and no new background mode.
7. **No second sync path.** A short deny-list of third-party sync and backend SDKs (for example `firebase`, `@react-native-firebase/*`, `aws-amplify`, `realm`, `react-native-cloud-store`) joins `REMOVED_PACKAGES`.

The weather and Kroger blocks also get a "does not widen" check that the new allowance does not affect them, as the weather block already does for Kroger.

## 14. Data model changes

### 14.1 Migration v10 `household_sync` (phase 1)

```sql
-- Device-only: no updated_at trigger, not in change_log, not in backups,
-- wiped by eraseAll and when sync is turned off.
CREATE TABLE sync_records (
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  -- CKRecord system fields (change tag), base64, opaque to JS.
  system_fields TEXT NOT NULL,
  -- Stamp of the version this device last saw or pushed: '<ISO ms>|<device_id>'.
  stamp TEXT NOT NULL CHECK (stamp GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z|*'),
  PRIMARY KEY (table_name, row_id)
) WITHOUT ROWID;
```

One new table, no change to any synced table, no trigger regeneration, no back-fill and no `fkOff`. An older build still opens a v10 database and ignores the table. The step follows the house rules: `migrations-v10.test.ts` with a golden `v10-schema.json`, `BACKUP_UPGRADES[10]` as the identity, a `backup-v10-on-v9` test, and `sync_records` added to `DEVICE_ONLY_TABLES`.

### 14.2 Migration v11 `sync_files` (phase 6)

```sql
CREATE TABLE sync_files (
  kind TEXT NOT NULL CHECK (kind IN ('photo', 'reward', 'recipe')),
  name TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('upload', 'download', 'done')),
  system_fields TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  PRIMARY KEY (kind, name)
) WITHOUT ROWID;
```

Device-only in the same way. Kept out of v10 so the file design can still change after phases 1 to 5 have shipped (shipped steps are frozen).

### 14.3 Backup format

No change in content (12.1, 12.5). `BACKUP_UPGRADES[10]` and `[11]` are identities.

### 14.4 New kv keys

All device state: none is added to `BACKUP_KV_KEYS`, and all are cleared when sync is turned off and by Erase all data.

| Key | Value | Default |
| --- | --- | --- |
| `sync.enabled` | `'1'` when this device syncs | absent (off) |
| `sync.zone` | JSON `{ "scope": "private" or "shared", "zoneName": "household", "ownerName": "<CloudKit owner record name>" }` | absent |
| `sync.tokens` | JSON `{ "zone": "<base64 change token>", "db": "<base64 database change token>" }` | absent |
| `sync.status` | JSON `{ "lastSuccessAt", "lastError", "paused": null or "newer_schema", "account_changed", "quota", "household_mismatch" }` | absent |
| `sync.includeFiles` | `'1'` or `'0'` (phase 6) | `'1'` once sync is on |

The existing `device_id` gets its intended use as the stamp's tie-break. No new SecureStore key: CloudKit authenticates through iOS, and change tokens are not secrets.

## 15. Privacy and security

- **Where the data goes.** With sync on, the household's rows and (in phase 6) its files are stored in the owner's iCloud account and on every participant's device. The project runs no server and cannot read them. The row payload is in an `encryptedValues` field, encrypted with keys held in the participants' iCloud Keychains. Assets are encrypted at rest by Apple; with Advanced Data Protection off, Apple holds those keys.
- **Who can see it.** Everyone the owner invited, with full read and write access. Removing a person stops their access to new data; what their phone already has stays on it.
- **Children's data.** Names, chores and photos of children reach iCloud only after an adult turns sync on, behind the PIN, with the explanation of 7.2.
- **device_id.** `PRIVACY.md` says the random device identifier "never leaves the device". With sync on it is stored in each record's stamp in the household's iCloud, visible to its members. The sentence changes to say so; with sync off it stays true.
- **Copy to update with phase 4:** `PRIVACY.md` (the "stays on your device" summary, the "change bookkeeping ... for a future sync feature" line, the Erase paragraph, and the children paragraph), `apps/mobile/store/data-safety.md`, `apps/mobile/store/privacy-policy.md`, the App Store privacy answers (check whether data kept in the user's own iCloud and never accessible to the developer needs a label change), and the README known limitation.
- **Export compliance.** Unchanged. OpenSlate adds no cryptography of its own; CloudKit's encryption is Apple's.
- **Trust in participants.** A participant can write anything into the zone. Validation (8.6) and the CHECK constraints keep bad data from crashing a device or writing outside its folders, but they cannot stop a participant from deleting things. That is the same trust as handing someone the wall iPad, and backups remain the safety net.
- **No public link.** v1 never sets `publicPermission` to read or read-write, so a photographed QR code or a forwarded link is useless to anyone who was not invited (section 19 keeps this open).

## 16. Test strategy

### 16.1 Two simulated devices with a fake CloudKit

All engine tests run under vitest in node, without Xcode. Each simulated device is an in-memory database from `lib/db/testing/node-driver.ts`, migrated to the current schema, with its own `device_id` and an injected clock. The devices share one `FakeCloudKit` (`lib/sync/testing/fake-cloudkit.ts`) and each gets a `SyncTransport` handle on it (the owner through the private scope, a participant through the shared scope after accepting a fake share).

`FakeCloudKit` models the CloudKit behaviour the engine depends on: zones; records with change tags from a counter; a change feed that returns the latest version of each changed record and the deletions since a token, in pages with `moreComing`; `ifServerRecordUnchanged` saves that fail with `serverRecordChanged` and the server record; `unknownItem` for a deleted record; partial failure; `limitExceeded` above a batch size; `requestRateLimited` with `retryAfterSeconds`; `changeTokenExpired` on demand; share acceptance, participant removal and zone deletion; `quotaExceeded`; and a switch that takes the network down. Failures can be injected per call.

### 16.2 Scenario tests

| Scenario | Expected |
| --- | --- |
| Sync off (kv `sync.enabled` absent): app start, foreground, local writes, timers | The transport is never called (spy has zero calls). |
| Phone adds a list item | After one cycle on each device the iPad has the same row; `change_log` is empty on both. |
| Echo | After applying remote rows, a push sends nothing. |
| Concurrent edits to the same row | Both devices end with the version with the higher stamp; equal times break on `device_id`. |
| Concurrent edits to different rows | Both kept. |
| Sequential edits with the second device's clock 10 minutes behind | The later edit wins everywhere (per-row stamp `+ 1 ms`). |
| Delete on one device, edit on the other | The row is gone on both, whichever syncs first. |
| List deleted with items; item added concurrently to that list | All gone on both; no foreign key failure; no echo. |
| Child record in page 1, parent in page 2 | Applied in one transaction without failure. |
| Partial push failure | Failed rows keep their log entries and succeed on the next cycle; saved rows are acknowledged. |
| Natural keys: concurrent dinner for the same day; same member added to an event on both; same pantry item; same chore marked done on both | One row survives on every device, by the rules in 8.5. |
| Change token expired | Full reconcile; remote deletions applied; pending local edits kept and pushed. |
| Record from a newer schema | The older device applies nothing, pushes nothing, and reports `newer_schema`; local data unchanged. |
| Record from an older schema | Upgraded with `BACKUP_UPGRADES` and applied. |
| Invalid remote row (bad CHECK value, unsafe file name, feed address that is not https) | Skipped and reported; other rows applied. |
| Join on a device with data | Local data replaced, PIN wiped, `current_member_id` cleared, `change_log` empty, `sync_records` filled. |
| Restore while sync is on | Refused inside `importBackup`; nothing changed. |
| Erase while sync is on | Nothing pushed; sync state cleared. |
| Participant removed, share stopped, zone deleted | Device turns sync off, keeps its data, reports why. |
| Quota exceeded | Pushes pause, pulls continue. |

### 16.3 Convergence test

A seeded random test runs three devices through a few hundred random operations (create, edit, delete across tables, including natural-key collisions and cascades), random sync interleavings and injected failures. When all devices then sync until quiet, the test exports each database with `exportBackup` (device-only kv removed) and expects the three to be identical. It runs a fixed set of seeds in CI and prints the seed on failure.

### 16.4 Guards

- `lib/no-cloud-code.test.ts` (section 13) with mutation tests.
- `app.config.ts` evaluated with and without the flag (section 6).
- `modules/openslate-household-sync/files.test.ts`: native files on disk and tracked by git, as for text recognition; the podspec names only system frameworks; `swiftc -parse` on the Swift sources when `swiftc` is available.
- The config plugin applied to a fixture `AppDelegate.swift` produces exactly one share-accept method.
- `migrations-v10.test.ts` and `migrations-v11.test.ts` with golden schemas, and backup round trips that leave out the sync tables and keys.

### 16.5 Manual device checklist (two Apple IDs)

Needs a build with `OPENSLATE_ICLOUD_SYNC=1` on the wall iPad (owner's Apple ID) and on an iPhone signed in to a different Apple ID.

1. Fresh install of the flagged build: the app behaves as before; Household sharing shows Off and nothing in iCloud.
2. Turn on with no iCloud account: the screen explains and stops. Sign in, Turn on: the progress finishes; the CloudKit Console shows the zone in Production.
3. Invite by Messages to the second parent's Apple ID phone number. On the iPhone, tap the link: OpenSlate opens and offers to join. Join: the household appears; pick her member.
4. Repeat with the QR code (Camera app) and with Copy Link pasted into Join a household.
5. Add a grocery item on the iPhone on mobile data: it appears on the iPad within about a minute. Add an event on the iPad: it appears on the iPhone when OpenSlate is opened.
6. Edit the same chore title on both within a few seconds while both are offline, then reconnect: both show the same title.
7. Delete a list on the iPad while the iPhone is offline and adds an item to it; reconnect: the list is gone on both.
8. Set a PIN on the iPad only: the iPhone has none, and its own PIN can be set separately.
9. Add a photo on the iPhone (phase 6): it appears in the iPad's album and in the screensaver.
10. Remove the second parent on the iPad: the iPhone shows the notice and keeps its data. Invite again, join again.
11. Turn off on the iPad and choose Use the household in iCloud when turning on again: the data is the same.
12. Try to restore a backup while sync is on: refused with the message.
13. Install a build with an older schema on the iPhone after the iPad has written newer rows: the iPhone pauses with "Update OpenSlate".

## 17. Build plan

Each phase is one pull request that can merge on its own, keeps sync off by default, and leaves the app working without it. The issue's suggested split maps as follows: "tests with two simulated devices", "push of local changes" and "pull and merge" are phase 2; "settings screen" is phase 4; "pairing" is phase 5. Follow-up issues are filed and linked from #244 once this design is accepted.

| Phase | Scope | Acceptance tests |
| --- | --- | --- |
| 1. Schema v10 and sync state | Migration v10 (`sync_records`), the `sync.*` kv keys in `kv-keys.ts`, `DEVICE_ONLY_TABLES`, `BACKUP_UPGRADES[10]`, `eraseAll` clearing. No runtime behaviour. | `migrations-v10.test.ts` with golden `v10-schema.json`; `backup-v10-on-v9.test.ts`; backup export has no sync table or key; erase clears them. |
| 2. Sync engine and fake CloudKit | `lib/sync/` (types, codec, merge, engine, scheduler gate), `FakeCloudKit`, the exported row validator in `backup.ts`, the `importBackup` in-transaction option. Nothing in `app/`, `components/` or `hooks/` imports `lib/sync` yet. | Every scenario in 16.2 except the screen ones; the convergence test (16.3); a guard that no app code imports `lib/sync`. |
| 3. CloudKit module and config plugin (build flag) | `modules/openslate-household-sync` (Swift), `cloudkit-transport.ts`, `app.plugin.js` (entitlements, `CKSharingSupported`, AppDelegate hook), `OPENSLATE_ICLOUD_SYNC` and `OPENSLATE_ICLOUD_CONTAINER` in `app.config.ts` and the install script, the schema file, the no-cloud-code allowance. No screen. | Config test with and without the flag; module files and `swiftc -parse` test; AppDelegate fixture test; no-cloud-code mutations; owner confirms a flagged build signs and reaches CloudKit Production. |
| 4. Household sharing screen (owner and same Apple ID) | `app/settings/sharing.tsx` (turn on, status, sync now, turn off, choose a copy when turning on again), `syncRuntime.ts`, scheduler wiring, first upload, error states, the restore guard, privacy copy, README. | Sync-off spy test through the real runtime; first upload and re-enable choices against the fake; restore refused while on; erase pushes nothing; manual: two devices on the same Apple ID converge. |
| 5. Invite and join across Apple IDs | Zone share, `UICloudSharingController`, QR code, share-accept event, paste-link fallback, join flow with Back up first, Join a household in onboarding, people list, remove, stop sharing, leave. | Join, leave, remove and stop-sharing scenarios against the fake; manual checklist 16.5 items 1 to 8 and 10 to 13 on two Apple IDs. |
| 6. Photos and pictures | Migration v11 (`sync_files`), `File` records, upload and download queue, Include photos and videos, safe-name checks, quota handling. Unblocks #186. | Photo added on device A appears on device B after its file downloads; placeholder until then; delete removes the `File` record; unsafe names refused; quota pause; manual item 9. |

## 18. What needs the owner

Apple Developer portal (team `KNGB46K68M`, bundle id `com.openslate.app`), before phase 3 can be tested on a device:

1. Certificates, Identifiers & Profiles, Identifiers, iCloud Containers: register `iCloud.com.openslate.app`.
2. Identifiers, App IDs, `com.openslate.app`: enable the iCloud capability with CloudKit, then Edit and assign the container `iCloud.com.openslate.app`. The install script's automatic signing (`-allowProvisioningUpdates`) then fetches profiles that include it.
3. CloudKit Console (icloud.developer.apple.com), container `iCloud.com.openslate.app`: create the `Row`, `File` and `Meta` record types in Development (or import the schema file from phase 3), then Deploy Schema Changes to Production.

Devices and accounts, for phases 3 to 6:

4. Install OpenSlate on the second parent's iPhone: connect it to the Mac once with Developer Mode on, so the script registers it to the team, or distribute through TestFlight (external testers need a Beta App Review).
5. Make sure the wall iPad's Apple ID has iCloud storage for the household and, in phase 6, its photos. The second parent's additions count against it too.
6. Run the manual checklist (16.5) on the wall iPad and an iPhone with a different Apple ID, and report the results in each phase's pull request. Simulators cannot cover accepting a share between two Apple IDs.
7. Decide the open questions in section 19 marked "owner".

## 19. Open questions and decisions

To verify on a device (phase 3 or 5):

- That a development-signed build with `com.apple.developer.icloud-container-environment` set to `Production` reads and writes the Production environment. If not, the household starts in Development and must be set up again for a TestFlight or App Store build.
- That `encryptedValues` works for records in a zone-wide share on both sides. If not, `data` becomes a plain field (still encrypted at rest by Apple), and the privacy copy says so.
- Whether saving a record that was deleted meanwhile fails with `unknownItem` or re-creates it (8.4). Both converge; the copy of the user-facing rule depends on it.
- Whether iOS sends any email of its own when a participant is added (7.1). The flow does not rely on it.

Owner decisions:

- Offer "Anyone with the link can join" (a public read-write share) for QR-only pairing without knowing the Apple ID? Recommended: no for v1.
- Should a participant be able to invite others (CloudKit administrator role)? Recommended: no for v1.
- Default of Include photos and videos once sync is on (proposed: on).
- Move the household-wide kv settings (`time_format`, `sleep.settings`, `tasks.timeBlocks`, `weather.settings`) into `households.settings` so they sync? Proposed as a follow-up after phase 5.

For the implementation:

- The exact one-completion-per-day rule for `task_completions` (8.5), checked against `lib/taskDay.ts` and the repeat modes of v9 in phase 2.
- Polling intervals (60 s foreground, 5 min while the screensaver is on) are starting values to tune on the wall iPad.

Deferred, not in this plan:

- Silent push (`CKDatabaseSubscription`) for updates within seconds and while the phone's app is closed. It needs remote notification registration (Apple's push service, still no server of the project's) and a privacy copy change.
- A local-network fast path (option 2) for large photo transfers at home, on top of the same engine.
- An Android or web participant through a different transport (option 3), using the same `SyncTransport` seam.
