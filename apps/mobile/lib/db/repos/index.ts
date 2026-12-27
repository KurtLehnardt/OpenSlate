/**
 * The repository layer's single entry point.
 *
 * `createRepos(d)` builds every repository over one driver. The object it
 * returns has no raw driver on it; atomic multi-repo work goes through
 * `repos.tx(r => ...)`, which builds a fresh set bound to the transaction's
 * driver, so code inside the callback cannot accidentally use the outer
 * (queue-blocked) one through `r`.
 */
import type { Driver } from '../driver'
import { createHouseholdsRepo } from './households'
import { createMembersRepo } from './members'
import { createEventsRepo } from './events'
import { createTasksRepo } from './tasks'
import { createTaskCompletionsRepo } from './task-completions'
import { createBalancesRepo } from './balances'
import { createListsRepo } from './lists'
import { createListItemsRepo } from './list-items'
import { createListSectionsRepo } from './list-sections'
import { createRecipesRepo } from './recipes'
import { createMealsRepo } from './meals'
import { createMealSeriesRepo } from './meal-series'
import { createPantryRepo } from './pantry'
import { createRewardsRepo } from './rewards'
import { createRedemptionsRepo } from './redemptions'
import { createAlbumsRepo } from './albums'
import { createMediaRepo } from './media'
import { createIcsSubscriptionsRepo } from './ics-subscriptions'
import { createNotificationPrefsRepo } from './notification-prefs'
import type { RepoHooks, RepoSet, Repos } from './types'

export function createRepos(d: Driver, hooks: RepoHooks = {}): Repos {
  return build(d, hooks, null)
}

/** A release a repository asked for inside repos.tx, run after the commit. */
type Release = { hook: 'releaseRewardImage' | 'releaseMediaFile'; value: string }

/**
 * `queue` is null outside a transaction. Inside one (repos.tx) hooks must not
 * run yet: an outer rollback restores rows, so a side effect such as deleting
 * a picture or photo file would lose data the rollback brought back. Releases
 * are queued instead and run after the OUTERMOST transaction commits; a
 * rollback (the whole transaction, or a nested savepoint) drops the ones it
 * covers.
 */
function build(d: Driver, hooks: RepoHooks, queue: Release[] | null): Repos {
  const effective: RepoHooks = queue
    ? {
        releaseRewardImage: (value) => {
          queue.push({ hook: 'releaseRewardImage', value })
        },
        releaseMediaFile: (value) => {
          queue.push({ hook: 'releaseMediaFile', value })
        },
      }
    : hooks
  const set: RepoSet = {
    households: createHouseholdsRepo(d),
    members: createMembersRepo(d),
    events: createEventsRepo(d),
    tasks: createTasksRepo(d),
    taskCompletions: createTaskCompletionsRepo(d),
    balances: createBalancesRepo(d),
    lists: createListsRepo(d),
    listItems: createListItemsRepo(d),
    listSections: createListSectionsRepo(d),
    recipes: createRecipesRepo(d),
    meals: createMealsRepo(d),
    mealSeries: createMealSeriesRepo(d),
    pantry: createPantryRepo(d),
    rewards: createRewardsRepo(d, effective),
    redemptions: createRedemptionsRepo(d),
    albums: createAlbumsRepo(d, effective),
    media: createMediaRepo(d, effective),
    icsSubscriptions: createIcsSubscriptionsRepo(d),
    notificationPrefs: createNotificationPrefsRepo(d),
  }
  return {
    ...set,
    tx: async (fn) => {
      if (queue) {
        // A savepoint inside the outer transaction: keep its releases only if it succeeds.
        const mark = queue.length
        try {
          return await d.tx((t) => fn(build(t, hooks, queue)))
        } catch (err) {
          queue.length = mark
          throw err
        }
      }
      const own: Release[] = []
      const result = await d.tx((t) => fn(build(t, hooks, own)))
      for (const { hook, value } of own) {
        try {
          hooks[hook]?.(value)
        } catch {
          // best effort, as in the repo
        }
      }
      return result
    },
  }
}
