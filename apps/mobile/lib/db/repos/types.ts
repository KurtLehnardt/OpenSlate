/**
 * Repository contracts for the local database. Interfaces only -- the
 * implementations land in later tasks, one file per repository in this
 * folder (`members.ts` -> `createMembersRepo(d)`), each over the `Driver` it
 * is given. `createRepos()` (index.ts) wires them together.
 *
 * Conventions every implementation must follow:
 *   - A repository only ever uses the `Driver` passed to its factory. Never
 *     import the client (`getDb`/`getRepos`) here -- inside `repos.tx()` that
 *     driver is the transaction's, and reaching for the app-wide one would
 *     deadlock. ESLint (no-restricted-imports) and a unit test enforce this.
 *   - `create` generates the id (lib/utils generateId) and timestamps unless
 *     given, and returns the stored record.
 *   - `update` takes a patch; it returns the updated record, or null when the
 *     id does not exist. It never needs to set updated_at (the trigger does).
 *   - `remove` resolves true when a row was deleted.
 *   - Multi-statement writes run inside one `d.tx()` on the factory's driver
 *     (a SAVEPOINT when the repo is already inside `repos.tx()`).
 *   - Upserts use INSERT ... ON CONFLICT (...) DO UPDATE, which keeps the
 *     existing row's id and logs a 'U'. The OR-REPLACE conflict resolution is
 *     banned on synced tables (see migrations.ts); a unit test greps for it.
 *   - Many writes of one shape (reorder, bulk insert) use `d.batch()`.
 *   - Prefer one aggregating SQL query over JS loops (JSI calls are costly).
 */
import type {
  EventRecord,
  HouseholdRecord,
  ListItemRecord,
  ListRecord,
  MealRecord,
  MemberRecord,
  NotificationPrefsRecord,
  RecipeRecord,
  RewardRecord,
  RewardRedemptionRecord,
  TaskCompletionRecord,
  TaskRecord,
} from '../rows'

/** Fields callers never supply on create. */
type Generated = 'id' | 'created_at' | 'updated_at'

/** Create input: generated fields optional, everything else as declared. */
export type CreateInput<T> = Omit<T, Generated> & Partial<Pick<T, Extract<keyof T, Generated>>>
export type Patch<T> = Partial<Omit<T, 'id' | 'created_at'>>

export interface CrudRepo<T, C = CreateInput<T>> {
  get(id: string): Promise<T | null>
  create(input: C): Promise<T>
  update(id: string, patch: Patch<T>): Promise<T | null>
  remove(id: string): Promise<boolean>
}

// --- Household & members ----------------------------------------------------

type HouseholdCreate = Pick<HouseholdRecord, 'name'> &
  Partial<Pick<HouseholdRecord, 'id' | 'timezone' | 'sleep_start' | 'sleep_end' | 'settings'>>

export interface HouseholdsRepo {
  /** The single local household, or null before onboarding. */
  get(): Promise<HouseholdRecord | null>
  /** Fails if a household already exists (single-row table). */
  create(input: HouseholdCreate): Promise<HouseholdRecord>
  update(patch: Patch<HouseholdRecord>): Promise<HouseholdRecord | null>
  /** Wipes the household and, by cascade, all of its data. */
  remove(): Promise<boolean>
}

type MemberCreate = Pick<MemberRecord, 'household_id' | 'name' | 'color'> &
  Partial<Pick<MemberRecord, 'id' | 'role' | 'avatar_url' | 'sort_order'>>

export interface MembersRepo extends CrudRepo<MemberRecord, MemberCreate> {
  /** Ordered by sort_order; soft-deleted members excluded unless asked. */
  list(householdId: string, opts?: { includeDeleted?: boolean }): Promise<MemberRecord[]>
  /** Sets deleted_at; history (completions, redemptions) is kept. */
  softDelete(id: string): Promise<boolean>
  reorder(orderedIds: readonly string[]): Promise<void>
}

// --- Calendar ---------------------------------------------------------------

type EventCreate = Pick<EventRecord, 'household_id' | 'title' | 'start_time'> &
  Partial<Omit<EventRecord, 'household_id' | 'title' | 'start_time' | 'created_at' | 'updated_at'>>

export interface EventsRepo extends CrudRepo<EventRecord, EventCreate> {
  list(householdId: string): Promise<EventRecord[]>
  /**
   * Single events overlapping [start, end) plus every recurring master (and
   * its overrides) that could produce an occurrence there. Wall-clock bounds
   * 'YYYY-MM-DDTHH:mm:ss'. Expansion happens in the caller.
   */
  listRange(householdId: string, start: string, end: string): Promise<EventRecord[]>
  /** Append an exdate to a recurring master (delete one occurrence). */
  addExdate(masterId: string, occurrenceStart: string): Promise<EventRecord | null>
}

// --- Tasks & stars -----------------------------------------------------------

type TaskCreate = Pick<TaskRecord, 'household_id' | 'title'> &
  Partial<Omit<TaskRecord, 'household_id' | 'title' | 'created_at' | 'updated_at'>>

export interface TasksRepo extends CrudRepo<TaskRecord, TaskCreate> {
  list(householdId: string): Promise<TaskRecord[]>
  /** Tasks with their completions attached, in one query. */
  listWithCompletions(householdId: string): Promise<(TaskRecord & { completions: TaskCompletionRecord[] })[]>
  /**
   * Record a completion, earning the task's star_value (or `stars`).
   * Atomic; returns the completion row.
   */
  complete(taskId: string, memberId: string, opts?: { completedAt?: string; stars?: number }): Promise<TaskCompletionRecord>
  /** Remove a member's most recent completion of the task inside the given window. */
  uncomplete(taskId: string, memberId: string, sinceIso: string): Promise<boolean>
}

type TaskCompletionCreate = Pick<TaskCompletionRecord, 'task_id' | 'member_id'> &
  Partial<Pick<TaskCompletionRecord, 'id' | 'completed_at' | 'stars_earned'>>

export interface TaskCompletionsRepo extends CrudRepo<TaskCompletionRecord, TaskCompletionCreate> {
  listForTask(taskId: string): Promise<TaskCompletionRecord[]>
  listForMember(memberId: string, opts?: { sinceIso?: string }): Promise<TaskCompletionRecord[]>
  /** All completions for the household's tasks (join, one query). */
  listForHousehold(householdId: string, opts?: { sinceIso?: string }): Promise<TaskCompletionRecord[]>
}

/** Matches StarBalance in hooks/queries/useTasksQuery.ts. */
export interface StarBalance {
  memberId: string
  earned: number
  spent: number
  balance: number
}

export interface BalancesRepo {
  /**
   * Earned (task_completions) minus spent (redemptions with status pending or
   * approved), per non-deleted member, computed in one SQL aggregate.
   */
  forHousehold(householdId: string): Promise<StarBalance[]>
  forMember(memberId: string): Promise<StarBalance>
}

// --- Lists -------------------------------------------------------------------

type ListCreate = Pick<ListRecord, 'household_id' | 'name'> & Partial<Pick<ListRecord, 'id' | 'is_default' | 'sort_order'>>

export interface ListsRepo extends CrudRepo<ListRecord, ListCreate> {
  list(householdId: string): Promise<ListRecord[]>
  /** Lists with unchecked/total item counts, one aggregate query. */
  listWithCounts(householdId: string): Promise<(ListRecord & { item_count: number; unchecked_count: number })[]>
  reorder(orderedIds: readonly string[]): Promise<void>
}

type ListItemCreate = Pick<ListItemRecord, 'list_id' | 'text'> &
  Partial<Pick<ListItemRecord, 'id' | 'checked' | 'sort_order'>>

export interface ListItemsRepo extends CrudRepo<ListItemRecord, ListItemCreate> {
  list(listId: string): Promise<ListItemRecord[]>
  toggle(id: string, checked: boolean): Promise<ListItemRecord | null>
  clearChecked(listId: string): Promise<number>
  reorder(listId: string, orderedIds: readonly string[]): Promise<void>
}

// --- Meals & recipes ----------------------------------------------------------

type RecipeCreate = Pick<RecipeRecord, 'household_id' | 'title'> &
  Partial<Omit<RecipeRecord, 'household_id' | 'title' | 'created_at' | 'updated_at'>>

export interface RecipesRepo extends CrudRepo<RecipeRecord, RecipeCreate> {
  list(householdId: string): Promise<RecipeRecord[]>
  search(householdId: string, query: string): Promise<RecipeRecord[]>
}

type MealCreate = Pick<MealRecord, 'household_id' | 'date' | 'meal_type' | 'title'> &
  Partial<Pick<MealRecord, 'id' | 'recipe_id'>>

export interface MealsRepo extends CrudRepo<MealRecord, MealCreate> {
  /** Meals with date in [startDate, endDate] ('YYYY-MM-DD', inclusive). */
  listRange(householdId: string, startDate: string, endDate: string): Promise<MealRecord[]>
  /**
   * Upsert the meal into the (household, date, meal_type) slot via
   * INSERT ... ON CONFLICT (household_id, date, meal_type) DO UPDATE. An
   * existing slot keeps its id (input.id is then ignored) and is logged as a
   * 'U'; an empty slot is inserted.
   */
  upsertSlot(input: MealCreate): Promise<MealRecord>
}

// --- Rewards ------------------------------------------------------------------

type RewardCreate = Pick<RewardRecord, 'household_id' | 'title' | 'star_cost'> &
  Partial<Pick<RewardRecord, 'id' | 'description' | 'image_url' | 'is_active'>>

export interface RewardsRepo extends CrudRepo<RewardRecord, RewardCreate> {
  list(householdId: string, opts?: { activeOnly?: boolean }): Promise<RewardRecord[]>
  /**
   * Request a redemption. In one transaction: check the member's balance
   * covers star_cost (pending + approved count as spent), then insert a
   * 'pending' redemption. Resolves `{ ok: false, reason }` instead of
   * throwing when the balance is short or the reward is inactive.
   */
  redeem(
    rewardId: string,
    memberId: string
  ): Promise<{ ok: true; redemption: RewardRedemptionRecord } | { ok: false; reason: 'insufficient_stars' | 'inactive' | 'not_found' }>
}

export interface RedemptionsRepo {
  get(id: string): Promise<RewardRedemptionRecord | null>
  listForHousehold(householdId: string, opts?: { status?: RewardRedemptionRecord['status'] }): Promise<RewardRedemptionRecord[]>
  listForMember(memberId: string): Promise<RewardRedemptionRecord[]>
  approve(id: string, approvedBy: string): Promise<RewardRedemptionRecord | null>
  /** Rejecting returns the reserved stars to the member's balance. */
  reject(id: string, approvedBy: string): Promise<RewardRedemptionRecord | null>
  remove(id: string): Promise<boolean>
}

// --- Device-local --------------------------------------------------------------

export interface NotificationPrefsRepo {
  /** The device's prefs; defaults when never saved. */
  get(): Promise<NotificationPrefsRecord>
  update(patch: Patch<NotificationPrefsRecord>): Promise<NotificationPrefsRecord>
}

/** The individual repositories. */
export interface RepoSet {
  households: HouseholdsRepo
  members: MembersRepo
  events: EventsRepo
  tasks: TasksRepo
  taskCompletions: TaskCompletionsRepo
  balances: BalancesRepo
  lists: ListsRepo
  listItems: ListItemsRepo
  recipes: RecipesRepo
  meals: MealsRepo
  rewards: RewardsRepo
  redemptions: RedemptionsRepo
  notificationPrefs: NotificationPrefsRepo
}

/**
 * Everything a screen or hook can reach. Deliberately has no raw driver: the
 * only way to group writes atomically is `tx`, whose callback receives repos
 * bound to the transaction.
 */
export interface Repos extends RepoSet {
  /**
   * Run `fn` in one transaction (a SAVEPOINT when already inside one). Use
   * only the `r` passed to `fn` inside it: calling the outer repos from there
   * deadlocks (reported by the dev-build watchdog after 2s).
   */
  tx<T>(fn: (r: Repos) => Promise<T>): Promise<T>
}
