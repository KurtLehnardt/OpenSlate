/**
 * The app's own external event providers, over its one database. No React, so that the writer of the widgets' file
 * (lib/widgets/load.ts) uses the same ones as the screens (./providers.ts): the subscriptions then keep one parsed copy
 * of each feed, not two.
 */
import { getDb, getRepos } from '../db/client'
import { createExternalProviders } from './create-providers'

export const appProviders = createExternalProviders({ db: () => getDb(), repos: () => getRepos() })
