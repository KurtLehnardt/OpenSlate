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
import { createRecipesRepo } from './recipes'
import { createMealsRepo } from './meals'
import { createRewardsRepo } from './rewards'
import { createRedemptionsRepo } from './redemptions'
import { createNotificationPrefsRepo } from './notification-prefs'
import type { RepoSet, Repos } from './types'

export function createRepos(d: Driver): Repos {
  const set: RepoSet = {
    households: createHouseholdsRepo(d),
    members: createMembersRepo(d),
    events: createEventsRepo(d),
    tasks: createTasksRepo(d),
    taskCompletions: createTaskCompletionsRepo(d),
    balances: createBalancesRepo(d),
    lists: createListsRepo(d),
    listItems: createListItemsRepo(d),
    recipes: createRecipesRepo(d),
    meals: createMealsRepo(d),
    rewards: createRewardsRepo(d),
    redemptions: createRedemptionsRepo(d),
    notificationPrefs: createNotificationPrefsRepo(d),
  }
  return {
    ...set,
    tx: (fn) => d.tx((t) => fn(createRepos(t))),
  }
}
