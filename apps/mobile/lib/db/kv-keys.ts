/**
 * The kv key names. Split from kv.ts so code that only needs a name (repos,
 * pantry-keys) does not import expo-secure-store.
 */
export const KV_KEYS = {
  /** The member using this device (the "who am I" picker). */
  currentMemberId: 'current_member_id',
  /**
   * The member a person tapped on this device (Switch profile, the start-up picker, "Who are you?" after joining;
   * issue #498). current_member_id is also written by the onboarding wizard and restored from a backup, so a shared
   * display counts a member as "yourself" only when this names the current member (lib/household/current-member.ts).
   * Device state: never synced (kv is never in change_log), not in BACKUP_KV_KEYS, cleared by restore, by erase and
   * when the device becomes a shared display.
   */
  tappedMemberId: 'tapped_member_id',
  /** '1' once onboarding has finished. */
  onboardingComplete: 'onboarding_complete',
  /**
   * The chosen color theme: a theme name or 'auto' (theme/themes.ts ThemeMode).
   * Device preference; not in BACKUP_KV_KEYS, so backups do not carry it.
   */
  themeMode: 'theme_mode',
  /** UTC ISO-8601 time of the last successful backup. */
  lastBackupAt: 'last_backup_at',
  /**
   * Seeded by migration v1; identifies this device to the sync engine (lib/sync): the tie-break of
   * every version stamp this device writes. Never in a backup. Do not remove.
   */
  deviceId: 'device_id',
  /**
   * Set while this device's first upload to iCloud has not finished: a JSON array of the `Meta.heartbeatAt` values that
   * upload may have left in iCloud (lib/sync/state.ts isFirstUpload, #432). Not a `sync.*` key, because it has to
   * outlive turning sync off. Device state; not in BACKUP_KV_KEYS.
   */
  firstUpload: 'first_upload',
  /**
   * JSON array of the ids of the pantry items that an unfinished upload of this device saved in iCloud (docs/specs/household-sync.md
   * 11.2 step 2, #432). Not a `sync.*` key, because it has to outlive turning sync off: one that is gone from iCloud when
   * the upload goes on or a merge follows gave its amount to another item. Device state; not in BACKUP_KV_KEYS.
   */
  uploadedPantry: 'uploaded_pantry',
  /**
   * '1' once ensureFreshInstallSecureReset() has cleared SECURE_KEYS for this
   * database. Absent means the database is new (first run, reinstall).
   */
  secureResetDone: 'secure_reset_done',
  /**
   * UNUSED since issue #96 (the cold-start admin check was removed: the app
   * always restores the last used profile). Kept so existing values are
   * harmless and backup import still resets it.
   */
  backgroundedAt: 'backgrounded_at',
  /**
   * '1' while an explicit Keychain wipe is owed: set INSIDE the restore and
   * erase-all transactions (lib/db/backup.ts), so the request survives a
   * crash or a Keychain failure after the commit. While it is set,
   * ensureFreshInstallSecureReset clears SECURE_KEYS even after onboarding,
   * and assertSecureReady refuses PIN writes until the clear is verified.
   */
  secureResetPending: 'secure_reset_pending',
  /**
   * INGREDIENT_KEY_VERSION.storage the pantry name_keys were made with
   * (lib/db/pantry-keys.ts). Device-local; not in BACKUP_KV_KEYS (a restore
   * recomputes the keys and stamps the running version).
   */
  pantryKeyVersion: 'pantry.keyVersion',
  /**
   * The Tasks sections the user collapsed on this device: a JSON array of
   * group keys (lib/tasks-group.ts). Device preference; not in BACKUP_KV_KEYS.
   */
  tasksCollapsedGroups: 'tasks.collapsedGroups',
  /**
   * The screensaver settings: one JSON object (lib/screensaver/settings.ts).
   * Device preference (each wall iPad decides for itself); not in BACKUP_KV_KEYS.
   */
  screensaverSettings: 'screensaver.settings',
  /**
   * Display sleep mode extras: a JSON object with the weekdays, the dim clock and the last bedtime and
   * wake time (lib/screensaver/sleep-window.ts SleepExtras). The times in use are the household's
   * sleep_start / sleep_end columns. In BACKUP_KV_KEYS.
   */
  sleepSettings: 'sleep.settings',
  /**
   * How times are shown: 'auto' | '12h' | '24h' (lib/dates.ts TimeFormatPreference).
   * In BACKUP_KV_KEYS, so a restored iPad keeps the household's choice. Absent means 'auto'.
   */
  timeFormat: 'time_format',
  /**
   * Device calendars (EventKit) shown in the app: a JSON array of calendar ids
   * (lib/external-calendar/device/settings.ts). Absent means none. In BACKUP_KV_KEYS;
   * an id that does not exist on the restoring iPad is ignored when read.
   */
  deviceCalendarSelected: 'calendar.device.selected',
  /**
   * Which household members each device calendar belongs to: a JSON object from
   * calendar id to an array of member ids. Absent means nobody ("Family"). In BACKUP_KV_KEYS.
   */
  deviceCalendarMembers: 'calendar.device.members',
  /**
   * Where a new event is saved by default: 'local' (OpenSlate) or a device calendar id.
   * Absent means 'local'. In BACKUP_KV_KEYS.
   */
  deviceCalendarTarget: 'calendar.device.target',
  /**
   * Where the routine blocks start: JSON { afternoon: 'HH:mm', evening: 'HH:mm' }
   * (lib/time-blocks.ts; morning starts at midnight). In BACKUP_KV_KEYS, so a
   * restored iPad keeps the household's boundaries. Absent means the defaults.
   */
  taskTimeBlocks: 'tasks.timeBlocks',
  /**
   * '1' when Settings > Appearance > Always show countdowns is on (lib/countdown-store.ts, issue #248): countdowns
   * also show on the chore wall display and the screensaver. Absent means off, the default. In BACKUP_KV_KEYS.
   */
  countdownsAlways: 'countdowns.always',
  /**
   * The calendar display settings of this device (issue #254): JSON { weekStart: 0 | 1 | 6 | null, dimPast,
   * shadeWeekends } (lib/calendar-display.ts). Absent means all off and no week start chosen. In BACKUP_KV_KEYS.
   */
  calendarDisplay: 'calendar.display',
  /**
   * Text size and spacing of this device (issue #255): JSON { textSize: 'normal' | 'large' | 'xlarge',
   * spacing: 'compact' | 'roomy' } (lib/text-size.ts). Absent means normal and compact. In BACKUP_KV_KEYS.
   */
  textDisplay: 'display.textSize',
  /**
   * '1' when Settings > Display > Keep the screen on is on (issue #180, lib/wall-display/store.ts): the device does
   * not auto-lock while the app is in front. Absent means off, the default. Device preference, this device only (a
   * wall iPad keeps it, a phone in the same household does not): never synced and not in BACKUP_KV_KEYS.
   */
  keepScreenOn: 'display.keepScreenOn',
  /**
   * The Today screen on this device (docs/specs/today-screen.md 6, lib/today/settings.ts): JSON { show?, start?,
   * goBack? }, booleans. Absent, or a missing field, means "not chosen" and follows the device mode. Device preference,
   * this device only (a wall iPad opens on Today, a parent's phone does not): never synced and not in BACKUP_KV_KEYS.
   */
  todayDevice: 'today.device',
  /**
   * '1' once the notice that this display now opens on Today was answered, and from the start on an install set up with
   * a version that has Today (docs/specs/today-screen.md 5.3). This device only: never synced and not in BACKUP_KV_KEYS.
   */
  todayNotice: 'today.notice',
  /**
   * Which tiles the Today screen shows (lib/today/settings.ts): JSON { dinner?, chores?, groceries?, countdowns? },
   * booleans; a missing field means on. Absent means all on. In BACKUP_KV_KEYS, never synced.
   */
  todayTiles: 'today.tiles',
  /**
   * '0' when Settings > Recipe ideas > Suggest meals is off (lib/recipe-ideas/store.ts). Absent means on, the
   * default. This device's own, never synced. In BACKUP_KV_KEYS.
   */
  ideasEnabled: 'ideas.enabled',
  /** The recipes that are never suggested: a JSON array of recipe ids. This device's own, never synced. In BACKUP_KV_KEYS. */
  ideasNever: 'ideas.never',
  /**
   * "Not tonight": JSON { "<recipe id>": "YYYY-MM-DD" }, the last day on which the recipe is not suggested. This
   * device's own, never synced and not in BACKUP_KV_KEYS.
   */
  ideasDismissed: 'ideas.dismissed',
  /**
   * Settings > Appearance > Celebrations (issue #525, lib/chore-celebration.ts): 'off' | 'small' | 'all'. Absent means
   * 'all'. Device preference, never synced. In BACKUP_KV_KEYS.
   */
  celebrationLevel: 'celebrations.level',
  /**
   * The household day of each member's last large celebration: JSON { "<member id>": "YYYY-MM-DD" }, so that it comes
   * at most once a day, also after a restart. Device state, never synced and not in BACKUP_KV_KEYS.
   */
  celebrationShown: 'celebrations.shown',
  /**
   * Set while Erase all data still owes the deletion of its files (photos,
   * cached backup copies): JSON { at: erase time ISO, attempts }, written
   * INSIDE the erase transaction (lib/db/backup.ts eraseAll) and cleared once
   * the files are gone. Only the LAUNCH sweep acts on it
   * (lib/backup/orphan-files.ts), deleting only files from before `at`; a
   * restore never does. Given up and logged after 3 failed launches. Device
   * state; not in BACKUP_KV_KEYS.
   */
  fileErasePending: 'file_erase_pending',
  /**
   * '1' when Settings > Backup > Include photos is on (issue #207). Absent or
   * anything else means off, the default. Device preference; not in
   * BACKUP_KV_KEYS.
   */
  backupIncludePhotos: 'backup.includePhotos',
  /**
   * Launches that failed to move a killed restore's staged files into place
   * (lib/backup/orphan-files.ts). After ERASE_FILE_ATTEMPTS the staging
   * folder is deleted anyway, so private pictures never stay in Caches.
   * Device state; not in BACKUP_KV_KEYS.
   */
  restoreStagingAttempts: 'backup.stagingAttempts',
  /**
   * '1' when Settings > Labs > Kroger grocery cart is on (lib/grocery/kroger/labs.ts). Absent
   * means off, the default. Device preference; not in BACKUP_KV_KEYS.
   */
  krogerLabs: 'labs.kroger',
  /**
   * The Kroger store the user picked: JSON { locationId, name, chain? } as Kroger returned them (chain is the
   * banner, such as SMITHS), with no address (lib/grocery/kroger/store.ts). The ZIP typed to find it is never saved. Device
   * preference; not in BACKUP_KV_KEYS.
   */
  krogerStore: 'grocery.kroger.store',
  /**
   * '1' when Settings > Labs > AI with your own key is on (lib/ai/settings.ts). Absent means off, the default.
   * Without it lib/ai/guard.ts sends nothing. This device only, like every `ai.*` key: not in BACKUP_KV_KEYS
   * and never synced.
   */
  aiLabs: 'labs.ai',
  /**
   * Settings > Recipe ideas > what writes new recipes: 'apple' for Apple's model on this device, 'provider' for the AI
   * provider with the family's own key, 'auto' for Apple's model while it is there and the provider otherwise
   * (lib/recipe-ideas/source.ts). Absent or anything else means off, the default. Not in BACKUP_KV_KEYS.
   */
  aiSource: 'ai.source',
  /**
   * A parent's consent to send recipe data to an AI provider: JSON { provider, version, at }, where version is the
   * CONSENT_VERSION that was shown (lib/ai/guard.ts), and for an own address also its origin (scheme, host and port).
   * `documents` { version, at } is the consent for documents, which is given on its own. The version is 0 without the other one.
   * Removed by Withdraw consent, by a change of the provider or of that origin, by a restore and by joining another household. Not in BACKUP_KV_KEYS.
   */
  aiConsent: 'ai.consent',
  /** The chosen AI provider: 'anthropic', 'openai' or 'compatible' (an own address). Absent means the default. Not in BACKUP_KV_KEYS. */
  aiProvider: 'ai.provider',
  /**
   * The address of the family's own AI service, such as https://ai.example.org/v1 (lib/ai/address.ts). It has no key in
   * it, and it is checked again each time it is read. Not in BACKUP_KV_KEYS.
   */
  aiAddress: 'ai.address',
  /** How the service at that address has to be asked for JSON: JSON { model, form }. Absent means with the schema. Not in BACKUP_KV_KEYS. */
  aiAnswerForm: 'ai.answerForm',
  /** The chosen model: JSON { provider, id, name, images }. Absent means the default. Not in BACKUP_KV_KEYS. */
  aiModel: 'ai.model',
  /** AI requests and tokens of the current month: JSON { month, requests, inputTokens, outputTokens }. Not in BACKUP_KV_KEYS. */
  aiUsage: 'ai.usage',
  /**
   * '1' while an Anthropic API key may be in the Keychain, so that the settings menu knows it without reading the key
   * (lib/ai/keys.ts). It is set before a key is saved and removed after one is deleted, so it can be there without a
   * key but a key is never there without it. This device only, like the key: not in BACKUP_KV_KEYS and never synced.
   */
  aiKeySavedAnthropic: 'ai.keySaved.anthropic',
  /** The same for the key of OpenAI, and for the key of an own address. */
  aiKeySavedOpenai: 'ai.keySaved.openai',
  aiKeySavedCompatible: 'ai.keySaved.compatible',
  /**
   * Settings > Weather: JSON { enabled, unit, place } where place is { name, lat, lon } with the
   * coordinates rounded to 2 decimals (lib/weather/settings.ts). Absent means off. In BACKUP_KV_KEYS;
   * a restored value is parsed defensively when read.
   */
  weatherSettings: 'weather.settings',
  /**
   * The last forecast: JSON { fetchedAt, lat, lon, unit, days, zone } (lib/weather/cache.ts). Device
   * state, shown when offline; not in BACKUP_KV_KEYS.
   */
  weatherCache: 'weather.cache',
  /**
   * Shared family display (issue #366): 'shared' or 'personal' (lib/device-mode.ts). Asked in
   * onboarding; an existing install gets the default for its kind (iPad shared, iPhone personal)
   * the first time it is read. Device preference, this device only: never synced (kv is never in
   * change_log) and not in BACKUP_KV_KEYS, so a restore keeps this device's answer.
   */
  deviceMode: 'device.mode',
  /**
   * '1' while the one-time notice about the default device mode is owed (an existing install was
   * given the default). Removed when the notice is acknowledged or the mode is chosen. Device state;
   * not in BACKUP_KV_KEYS.
   */
  deviceModeNotice: 'device.modeNotice',
  /**
   * The commands of Siri, widgets and other platforms that this device has applied: JSON ["<command id>", ...],
   * the newest last, at most 1000 (lib/commands/applied.ts). Written in the transaction of the command,
   * so that none is applied twice. Device state: not in BACKUP_KV_KEYS, never synced, kept by a restore.
   */
  commandsApplied: 'commands.applied',
  /**
   * The commands of this kind that write into a calendar of iOS and have been started, in the same form. That write cannot
   * be in our transaction, so one that is here and not in the list above is never repeated by itself
   * (lib/commands/applied.ts). Device state, as above.
   */
  commandsStarted: 'commands.started',
  /**
   * "Say calendar and meals out loud": 'locked' when this device also says them while it is locked, which includes a
   * HomePod that uses it. Absent means only while it is unlocked (lib/commands/settings.ts). Device preference: not in
   * BACKUP_KV_KEYS, never synced, kept by a restore.
   */
  commandsOutLoud: 'commands.outLoud',
  /**
   * Household sync (docs/specs/household-sync.md, section 14.4; lib/sync). Every `sync.*` key is
   * this device's own state: none is in BACKUP_KV_KEYS, and all are cleared when sync is turned
   * off on this device and by Erase all data.
   *
   * '1' when this device syncs; absent means off, the default. Nothing in lib/sync calls the
   * transport unless this is '1' (or a person confirmed joining a household).
   */
  syncEnabled: 'sync.enabled',
  /** A random value, new at every turn-on and join; a cycle stops when it changes (section 8.10). */
  syncEpoch: 'sync.epoch',
  /** JSON { scope: 'private' | 'shared', zoneName, ownerName }: the household zone this device syncs. */
  syncZone: 'sync.zone',
  /** JSON { zone, db }: the zone and database change tokens (opaque strings, not secrets). */
  syncTokens: 'sync.tokens',
  /** JSON sync status for the Household sharing screen (lib/sync/state.ts SyncStatus). */
  syncStatus: 'sync.status',
  /** The resumable upload marker, JSON { mode: 'first' | 'replace', high, table, afterId } (section 8.1 step 6). */
  syncUpload: 'sync.upload',
  /** JSON { "<record name>": { seq, code, build } }: records the push skips until their row or the build changes. */
  syncHeldBack: 'sync.heldBack',
  /**
   * JSON { "<record name>": ["<stamp>", ...] }: stamps of saves sent whose acknowledgement is not
   * recorded yet (section 8.3 rule 4: this device's own unacknowledged save).
   */
  syncInflight: 'sync.inflight',
  /** JSON { name, code, cycles, build }: a deletion CloudKit refused for good in the last cycles (section 8.1 step 3). */
  syncRefusedDeletion: 'sync.refusedDeletion',
  /**
   * JSON { "<events record name>": "<master id>" }: overrides this device holds without their
   * master while their version in the cloud names that master, which is not here (section 8.2
   * step 5). The push sends that master; the row takes it back once it is here.
   */
  syncDetached: 'sync.detached',
  /**
   * JSON { "<events record name>": { "master", "other", "start" } }: overrides whose two concurrent versions
   * named two masters that both held here (section 8.3, a move survives, #408): the master the row took, the
   * other one, and the original start under the other. A deletion of the first that arrives later puts the row
   * under the other instead of taking it along.
   */
  syncOtherMasters: 'sync.otherMasters',
  /**
   * JSON { "<events record name>": "<events record name>" }: the master that each override's version in iCloud names,
   * as this device last saw or saved it (section 8.1 step 3, #405). A split moves an override here, and the log keeps no
   * row data, so only this says which series' deletion would still take it off other devices. '' when the version
   * cannot be read. Absent on a device that synced before this key: its next pull reads the whole zone.
   */
  syncOverrideMasters: 'sync.overrideMasters',
  /**
   * JSON { "<events record name>": ["<events record name>", ...] }: series whose pending save
   * waited for a new series master held back or waiting, because the series ended before that
   * master started (section 8.1 step 3, #317). The series keeps waiting for those masters while
   * they are held back or wait, whatever later edits do to either series' times (#342). A Replace
   * writes it too (section 8.1 step 6, #346).
   */
  syncSeriesWaits: 'sync.seriesWaits',
  /**
   * JSON { "rows": { "<record name>": "" | "<run>" }, "runs": { "<run>": ["<record name>", ...] }, "folds"?:
   * { "<record name>": "<record name>" }, "keys"?: { "<record name>": "<name key>" } }: rows whose waiting deletion
   * only followed from their parent's (section 8.4, #407), so a Replace that brings the parent back brings them back
   * too, or that lost a natural key to another row (section 8.5, #411). See FollowedDeletions in lib/sync/state.ts.
   */
  syncFollowedDeletions: 'sync.followedDeletions',
  /**
   * JSON { "tag": "<Meta's change tag>" | null, "waited": <ms>, "at": <ms>, "total": <ms> } while the household in iCloud is not
   * ready, as the last pull saw it: another device's Replace runs or stopped, and how long this device has waited for a
   * sign of life from it (section 8.1 step 2, #407, #413). '1' in a build before #413. See noteReplacing in
   * lib/sync/state.ts.
   */
  syncReplacing: 'sync.replacing',
  /**
   * JSON { "tag": "<Meta's change tag>", "at": <ms> } while sync is off: another device's unfinished upload as this
   * device first saw it, and its own clock then (section 7.2 step 4, #434). See uploadStopped in lib/sync/state.ts.
   */
  syncUploadSeen: 'sync.uploadSeen',
  /**
   * JSON { "lacked": { "<record name>": "<change tag>" }, "had": { "<record name>": "<change tag>" | "" } } while this
   * device's own Replace runs: the records of the zone it did not have when the person chose it, and those it had, with
   * its pantry items that had been in iCloud by then (section 11.2, #413). See ReplaceZone in lib/sync/state.ts.
   */
  syncReplaceZone: 'sync.replaceZone',
  /**
   * JSON ["<record name>", ...]: rows this device's own Replace could not put in iCloud. A deletion of one, or of a row
   * that goes with it, that another device sends meanwhile does not remove it here (section 8.4, #411). See
   * readReplaceLeft in lib/sync/state.ts.
   */
  syncReplaceLeft: 'sync.replaceLeft',
  /**
   * JSON { "<record name>": <change_log seq> }: the last log entry that this device's own Replace wrote for a row it did
   * not send (refused, or waiting for a refused one), and nobody here had edited since it was chosen. Such an entry is no
   * person's edit when the Replace decides again what stays (section 11.2, #436).
   */
  syncReplaceHeld: 'sync.replaceHeld',
  /**
   * JSON [record name]: new rows that wait for a held-back row (8.1 step 3), as of the last push. Like a held-back row
   * that is not in iCloud, they give their place to a row that is (8.5, #422). See readKeptBack in lib/sync/state.ts.
   */
  syncWaitingRows: 'sync.waitingRows',
  /** The running join's random token (section 12.4); Cancel and Turn off delete it. */
  syncJoin: 'sync.join',
  /** '<app build>|<iOS version>' that last checked the quarantine (section 8.6). */
  syncQuarantineChecked: 'sync.quarantineChecked',
  /**
   * Include photos and videos (section 9, phase 5): '0' keeps this device's files on it (rows still sync, the
   * other devices show "Not shared yet"); '1' or absent shares them. Absent means on once sync is on.
   */
  syncIncludeFiles: 'sync.includeFiles',
  /**
   * The change_log high-water mark at which albums and media joined this device's sync (section 9, phase 5): written
   * by the first upload, a Replace and a join, which cover them, or by the first cycle of a phase 5 build on a device
   * that synced before, which drops every albums and media entry logged before it (they were never part of the sync).
   */
  syncMediaBaseline: 'sync.mediaBaseline',
} as const

export type KvKey = (typeof KV_KEYS)[keyof typeof KV_KEYS]
