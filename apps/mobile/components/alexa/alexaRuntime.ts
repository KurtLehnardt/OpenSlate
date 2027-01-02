/**
 * The real pieces around the connection to Alexa: expo's fetch, the Keychain, the database and the state of the app. The
 * rules are in lib/alexa and take these as inputs.
 *
 * In a build without a server for Alexa (lib/alexa/server.ts) there is no connection, and nothing here does anything. In one
 * with it, nothing is sent before a parent has typed the code. This is the only file that binds a fetch for it
 * (lib/no-cloud-code.test.ts).
 */
import { fetch as expoFetch } from 'expo/fetch'
import { AppState } from 'react-native'
import { createAlexaClient, type AlexaFetch } from '../../lib/alexa/client'
import { ALEXA_SERVER_URL } from '../../lib/alexa/server'
import { buildAlexaSnapshot, dayNow } from '../../lib/alexa/snapshot'
import { createAlexaSync, SNAPSHOT_TABLES, type AlexaSync } from '../../lib/alexa/sync'
import { readAlexaConnection, removeAlexaConnection, saveAlexaConnection } from '../../lib/alexa/token'
import { currentBackupJob, subscribeBackupJob } from '../../lib/backup/busy'
import { runCommand } from '../../lib/commands/run'
import { ALL_TABLES, subscribe } from '../../lib/db/bus'
import { getDb, getRepos } from '../../lib/db/client'
import { isPadDevice } from '../../lib/is-pad'
import { logWarn } from '../../lib/logger'
import { deviceTimeZone } from '../../lib/wallclock'

const busy = (): boolean => currentBackupJob() !== null
/** The class of the error only: a message can quote a title. */
const failed = (step: string, err: unknown): void => logWarn('alexa', 'failed', { step, error: err instanceof Error ? err.name : typeof err })

function make(url: string): AlexaSync {
  return createAlexaSync({
    client: createAlexaClient({ url, fetchImpl: (to, init) => expoFetch(to, init) as unknown as ReturnType<AlexaFetch> }),
    connection: {
      read: async () => readAlexaConnection(await getDb()),
      save: async (connection) => saveAlexaConnection(await getDb(), connection),
      remove: removeAlexaConnection,
    },
    build: async () => buildAlexaSnapshot(await getRepos(), Date.now()),
    dayNow: (timeZone) => dayNow(timeZone, Date.now()),
    async run({ id, at, command }) {
      const result = await runCommand(
        { version: 1, id, command, createdAt: at, timeZone: deviceTimeZone(), source: 'alexa', locked: null, voiceOnly: true },
        // Alexa has said that it waits for the app, however long that takes. The server keeps nothing older than a month.
        { db: getDb, claim: () => !busy(), isPad: isPadDevice(), allowOld: true }
      )
      return result.queue !== 'keep'
    },
    busy,
    now: Date.now,
    failed,
  })
}

/** null in a build without a server for Alexa. */
export const alexaSync: AlexaSync | null = ALEXA_SERVER_URL ? make(ALEXA_SERVER_URL) : null

/** Starts it with the app and follows the screen, the data and the lock. Returns what ends it. */
export function startAlexa(sync: AlexaSync | null = alexaSync): () => void {
  if (!sync) return () => undefined
  const onState = (state: string): void => {
    if (state === 'active') sync.start()
    // 'inactive' (Control Center, a prompt) is not a leave.
    else if (state === 'background') sync.stop()
  }
  const app = AppState.addEventListener('change', onState)
  onState(AppState.currentState)
  const tables = subscribe((table) => void ((table === ALL_TABLES || SNAPSHOT_TABLES.includes(table)) && sync.changed()))
  const lock = subscribeBackupJob(() => void (busy() || sync.reload().catch((err) => failed('reload', err))))
  return () => {
    app.remove()
    tables()
    lock()
    sync.stop()
  }
}
