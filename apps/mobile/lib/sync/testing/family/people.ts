/**
 * The people of the simulated household (issue #416). A person acts only through what the app's screens call: the
 * repositories, and the helpers behind the screens (splitting a series, completing a chore, planning meals, ...).
 * Every action is written in the household's diary and in the record of what each person entered (./record.ts).
 *
 * Where a screen does something in a hook or component with no function of its own, the method here makes the same
 * calls with the same arguments and names the file.
 */
import { PLANNER_VERSION, type MealPlan } from '@skylite/shared'
import { listPatch, newListRecord } from '../../../../hooks/mutations/listInput'
import { buildTaskPatch, type TaskFormFields } from '../../../../hooks/mutations/taskPatch'
import { householdTodayKey } from '../../../dates'
import { KV_KEYS, kvGet, kvSet } from '../../../db/kv'
import type { RewardRecord, ListType, MealType, TaskCompletionRecord } from '../../../db/rows'
import type { Repos, TaskWithMembers } from '../../../db/repos/types'
import { storedDeviceMode } from '../../../device-mode-store'
import type { DeviceMode } from '../../../device-mode'
import { createEvent, deleteEvent, updateEvent, type EditMode, type EventFields } from '../../../event-series'
import { setCurrentMemberId } from '../../../household/current-member'
import { editMember, removeMember, type MemberRole } from '../../../household/edit-member'
import { stepItem, stepSection } from '../../../list-steps'
import { organizeList, organizePrompt, previewOrganize } from '../../../list-organize'
import type { Direction } from '../../../list-sections'
import { completeTaskFor, memberDueToday, skipTaskFor } from '../../../mark-done-for'
import { runDishChange, type MealDishChange } from '../../../meal-dish-change'
import { applyMealPlan } from '../../../meal-plan/apply'
import { runSeriesAction, type MealSeriesAction } from '../../../meal-series-action'
import { completeOnboarding, type DraftMember } from '../../../onboarding/setup'
import { draftFromItem, planAddLine, planEdit, type EditDraft } from '../../../pantry-view'
import { pantryNameKey } from '../../../pantry-key'
import { runPhotoImport } from '../../../photo-import-run'
import { setPin } from '../../../pin'
import { householdDayWindow } from '../../../taskDay'
import { generateId } from '../../../utils'
import { AppClosed, type FamilyDevice } from './household'
import type { FamilyRecord } from './record'

/** Lets the db bus deliver what an action announced (it flushes on the next macrotask). */
const flushed = () => new Promise<void>((done) => setTimeout(done, 0))

export class Person {
  constructor(
    readonly name: string,
    readonly device: FamilyDevice,
    readonly record: FamilyRecord
  ) {}

  /** One action: the diary line, the action itself, and what it did to the rows on this device. Null when the app refused it or was closed. */
  async act<T>(what: string, fn: (repos: Repos) => Promise<T>): Promise<T | null> {
    const d = this.device
    d.house.pass(1_000)
    const before = d.rows()
    let result: T | null = null
    let ending = ''
    try {
      result = await d.call(async () => {
        const r = await fn(d.repos)
        await flushed()
        return r
      })
    } catch (err) {
      ending = err instanceof AppClosed ? ' (the app closed)' : ` (refused: ${err instanceof Error ? err.message : String(err)})`
    }
    const done = this.record.acted(d, what, before, d.rows())
    const count = (n: number, word: string) => (n > 0 ? [`${word} ${n}`] : [])
    const rows = [...count(done.entered.length, 'entered'), ...count(done.changed.length, 'changed'), ...count(done.deleted.length, 'deleted')]
    d.house.note(`${this.name} on ${d.name}${d.online ? '' : ', offline'}: ${what}${ending}${rows.length > 0 ? ` [${rows.join(', ')}]` : ending ? '' : ' [nothing changed]'}`)
    return result
  }

  private async household(repos: Repos) {
    const h = await repos.households.get()
    if (!h) throw new Error('no household on this device')
    return h
  }

  private me(): Promise<string | null> {
    return kvGet(this.device.db, KV_KEYS.currentMemberId)
  }

  // --- first run, members ----------------------------------------------------------------

  onboard(householdName: string, members: DraftMember[], opts: { mode: DeviceMode; pin?: string; timezone?: string }) {
    return this.act(`sets up "${householdName}"`, async (repos) => {
      const saved = await completeOnboarding(repos, this.device.db, { householdName, timezone: opts.timezone ?? 'America/New_York', members }, opts.mode)
      if (opts.pin) await setPin(opts.pin)
      return saved
    })
  }

  /** "Who are you?" after a join: pick a profile (components/sync/HouseholdJoinHost.tsx chooseMember). */
  chooseMe(memberId: string) {
    return this.act('says who they are', () => setCurrentMemberId(this.device.db, memberId))
  }

  /** "Add me" (components/sync/HouseholdJoinHost.tsx addMe). */
  addMe(name: string, color: string) {
    return this.act(`adds themselves as ${name}`, async (repos) => {
      const created = await repos.members.create({ household_id: (await this.household(repos)).id, name, color, role: 'admin' })
      await setCurrentMemberId(this.device.db, created.id)
      return created
    })
  }

  addMember(name: string, color: string, role: MemberRole) {
    return this.act(`adds member ${name}`, async (repos) => repos.members.create({ household_id: (await this.household(repos)).id, name, color, role }))
  }

  editMember(id: string, change: { name?: string; color?: string; role?: MemberRole }) {
    return this.act(`edits a member: ${JSON.stringify(change)}`, async (repos) => {
      const m = await repos.members.get(id)
      if (!m) throw new Error('no such member')
      return editMember(repos, { id, name: m.name, color: m.color, role: m.role, ...change }, { actorId: await this.me(), hasAdminAccess: async () => true })
    })
  }

  removeMember(id: string) {
    return this.act('removes a member', (repos) => removeMember(repos, id))
  }

  renameHousehold(name: string) {
    return this.act(`renames the household to "${name}"`, (repos) => repos.households.update({ name }))
  }

  patchSettings(patch: Record<string, string | number | boolean>) {
    return this.act(`changes the household's settings ${JSON.stringify(patch)}`, (repos) => repos.households.patchSettings(patch))
  }

  // --- calendar -----------------------------------------------------------------------------

  addEvent(fields: EventFields & { title: string; start_time: string }) {
    return this.act(`adds event "${fields.title}" ${fields.start_time}${fields.recurrence_rule ? ` ${fields.recurrence_rule}` : ''}`, async (repos) =>
      createEvent(repos, (await this.household(repos)).id, fields)
    )
  }

  editEvent(id: string, fields: EventFields, editMode?: EditMode) {
    return this.act(`edits event ${id.slice(0, 8)}${id.includes('~') ? id.slice(id.indexOf('~')) : ''}${editMode ? ` (${editMode})` : ''}: ${JSON.stringify(fields)}`, (repos) =>
      updateEvent(repos, { id, editMode, fields })
    )
  }

  deleteEvent(id: string, editMode?: EditMode) {
    return this.act(`deletes event ${id.slice(0, 8)}${id.includes('~') ? id.slice(id.indexOf('~')) : ''}${editMode ? ` (${editMode})` : ''}`, (repos) =>
      deleteEvent(repos, { id, editMode })
    )
  }

  // --- chores and stars -------------------------------------------------------------------

  /** app/task/new.tsx: the task form's create. */
  addChore(title: string, opts: { stars?: number; memberIds?: string[]; recurrence?: string | null } = {}) {
    return this.act(`adds chore "${title}"`, async (repos) =>
      repos.tasks.create({
        household_id: (await this.household(repos)).id,
        title,
        star_value: opts.stars ?? 1,
        memberIds: opts.memberIds ?? [],
        recurrence: opts.recurrence ?? null,
      })
    )
  }

  editChore(id: string, fields: TaskFormFields) {
    return this.act(`edits chore ${id.slice(0, 8)}: ${JSON.stringify(fields)}`, (repos) => repos.tasks.update(id, buildTaskPatch(fields)))
  }

  deleteChore(id: string) {
    return this.act(`deletes chore ${id.slice(0, 8)}`, (repos) => repos.tasks.remove(id))
  }

  /** hooks/mutations/useTaskMutations.ts useCompleteRunner, which binds these functions inside the hook. The PIN is entered when it is asked for. */
  private async runner(repos: Repos, taskId: string) {
    const h = await this.household(repos)
    const task = (await repos.tasks.get(taskId)) as TaskWithMembers | null
    if (!task) throw new Error('no such chore')
    const active = (await repos.members.list(h.id)).map((m) => m.id)
    return {
      task,
      deps: {
        actorId: await this.me(),
        actorIsStored: true,
        activeMemberIds: active,
        dayStartIso: householdDayWindow(h.timezone).startIso,
        requireAdmin: async () => true,
        alreadyDone: async (id: string, member: string, sinceIso: string) =>
          (await repos.taskCompletions.listForMember(member, { sinceIso })).some((c) => c.task_id === id),
        dueFor: (id: string, member: string) => memberDueToday(repos, id, member, active, { today: householdTodayKey(h.timezone), tz: h.timezone }),
      },
    }
  }

  completeChore(taskId: string, memberId: string): Promise<TaskCompletionRecord | null> {
    return this.act(`marks chore ${taskId.slice(0, 8)} done for ${memberId.slice(0, 8)}`, async (repos) => {
      const { task, deps } = await this.runner(repos, taskId)
      return completeTaskFor<TaskCompletionRecord>(task, memberId, {
        ...deps,
        deviceMode: await storedDeviceMode(this.device.db),
        complete: (id, member, opts) => repos.tasks.complete(id, member, opts),
      })
    })
  }

  skipChore(taskId: string, memberId: string): Promise<TaskCompletionRecord | null> {
    return this.act(`skips chore ${taskId.slice(0, 8)} for ${memberId.slice(0, 8)}`, async (repos) => {
      const { task, deps } = await this.runner(repos, taskId)
      return skipTaskFor<TaskCompletionRecord>(task, memberId, { ...deps, skip: (id, member, opts) => repos.tasks.skip(id, member, opts) })
    })
  }

  undoCompletion(completionId: string) {
    return this.act(`undoes completion ${completionId.slice(0, 8)}`, (repos) => repos.tasks.undoCompletion(completionId))
  }

  /** components/rewards/RewardForm.tsx saveReward. */
  addReward(title: string, starCost: number): Promise<RewardRecord | null> {
    return this.act(`adds reward "${title}" for ${starCost}`, async (repos) =>
      repos.rewards.create({ household_id: (await this.household(repos)).id, title, description: null, star_cost: starCost, image_url: null })
    )
  }

  editReward(id: string, patch: { title?: string; star_cost?: number; is_active?: boolean }) {
    return this.act(`edits reward ${id.slice(0, 8)}: ${JSON.stringify(patch)}`, (repos) => repos.rewards.update(id, patch))
  }

  deleteReward(id: string) {
    return this.act(`deletes reward ${id.slice(0, 8)}`, (repos) => repos.rewards.remove(id))
  }

  redeem(rewardId: string, memberId: string) {
    return this.act(`redeems reward ${rewardId.slice(0, 8)} for ${memberId.slice(0, 8)}`, (repos) => repos.rewards.redeem(rewardId, memberId))
  }

  decideRedemption(id: string, approve: boolean) {
    return this.act(`${approve ? 'approves' : 'rejects'} redemption ${id.slice(0, 8)}`, async (repos) => {
      const me = await this.me()
      if (!me) throw new Error('nobody is chosen on this device')
      return approve ? repos.redemptions.approve(id, me) : repos.redemptions.reject(id, me)
    })
  }

  // --- lists ---------------------------------------------------------------------------------

  addList(name: string, list_type?: ListType) {
    return this.act(`adds list "${name}"`, async (repos) => repos.lists.create(newListRecord((await this.household(repos)).id, { name, list_type })))
  }

  renameList(id: string, name: string) {
    return this.act(`renames a list to "${name}"`, (repos) => repos.lists.update(id, listPatch({ name })))
  }

  deleteList(id: string) {
    return this.act(`deletes list ${id.slice(0, 8)}`, (repos) => repos.lists.remove(id))
  }

  /** hooks/mutations/useListMutations.ts: a new item goes to the end. */
  addItem(listId: string, text: string) {
    return this.act(`adds "${text}" to list ${listId.slice(0, 8)}`, async (repos) => {
      const items = await repos.listItems.list(listId)
      return repos.listItems.create({ list_id: listId, text, sort_order: items.reduce((max, it) => Math.max(max, it.sort_order), -1) + 1 })
    })
  }

  checkItem(id: string, checked: boolean) {
    return this.act(`${checked ? 'checks' : 'unchecks'} item ${id.slice(0, 8)}`, (repos) => repos.listItems.toggle(id, checked))
  }

  renameItem(id: string, text: string) {
    return this.act(`changes item ${id.slice(0, 8)} to "${text}"`, (repos) => repos.listItems.update(id, { text }))
  }

  deleteItem(id: string) {
    return this.act(`deletes item ${id.slice(0, 8)}`, (repos) => repos.listItems.remove(id))
  }

  /** components/lists/SectionsSheet.tsx and MoveItemSheet.tsx. */
  addSection(listId: string, name: string) {
    return this.act(`adds section "${name}" to list ${listId.slice(0, 8)}`, (repos) => repos.listSections.create({ list_id: listId, name }))
  }

  renameSection(id: string, name: string) {
    return this.act(`renames section ${id.slice(0, 8)} to "${name}"`, (repos) => repos.listSections.rename(id, name))
  }

  deleteSection(id: string) {
    return this.act(`deletes section ${id.slice(0, 8)}`, (repos) => repos.listSections.remove(id))
  }

  moveItem(id: string, sectionId: string | null) {
    return this.act(`moves item ${id.slice(0, 8)} to ${sectionId ? `section ${sectionId.slice(0, 8)}` : 'no section'}`, (repos) => repos.listItems.moveToSection(id, sectionId))
  }

  /** lib/list-steps.ts: the arrows of an item, with or without sections, and of a section. */
  stepItem(listId: string, id: string, direction: Direction) {
    return this.act(`moves item ${id.slice(0, 8)} one place ${direction}`, (repos) => stepItem(repos, listId, id, direction))
  }

  stepSection(listId: string, id: string, direction: Direction) {
    return this.act(`moves section ${id.slice(0, 8)} one place ${direction}`, (repos) => stepSection(repos, listId, id, direction))
  }

  /** components/lists/ListDetail.tsx: "Organize", asked and answered (#251). */
  organize(listId: string) {
    return this.act(`organizes list ${listId.slice(0, 8)}`, async (repos) => organizeList(repos, listId, organizePrompt(await previewOrganize(repos, listId)).message))
  }

  clearChecked(listId: string) {
    return this.act(`clears the checked items of list ${listId.slice(0, 8)}`, (repos) => repos.listItems.clearChecked(listId))
  }

  // --- pantry --------------------------------------------------------------------------------

  /** app/pantry: one typed line ("2 eggs"). */
  addPantry(line: string) {
    return this.act(`adds "${line}" to the pantry`, async (repos) => {
      const plan = planAddLine(line)
      if (!plan.ok) throw new Error(plan.error)
      this.addedAmount(plan.input.name, plan.input.quantity ?? null)
      return repos.pantry.upsert({ household_id: (await this.household(repos)).id, ...plan.input })
    })
  }

  editPantry(id: string, change: Partial<EditDraft>) {
    return this.act(`edits pantry item ${id.slice(0, 8)}: ${JSON.stringify(change)}`, async (repos) => {
      const items = await repos.pantry.list((await this.household(repos)).id)
      const item = items.find((i) => i.id === id)
      if (!item) throw new Error('no such pantry item')
      const plan = planEdit(item, { ...draftFromItem(item), ...change }, items)
      if (!plan.ok) throw new Error(plan.error)
      this.addedAmount(plan.patch.name ?? item.name, plan.patch.quantity ?? item.quantity)
      return repos.pantry.update(id, plan.patch)
    })
  }

  deletePantry(id: string) {
    return this.act(`deletes pantry item ${id.slice(0, 8)}`, (repos) => repos.pantry.remove(id))
  }

  private addedAmount(name: string, quantity: string | null): void {
    const key = pantryNameKey(name)
    this.record.pantryAdded.set(key, (this.record.pantryAdded.get(key) ?? 0) + Number(quantity ?? 0))
  }

  // --- meals ------------------------------------------------------------------------------------

  /** hooks/mutations/useMealMutations.ts useAddMeal. */
  planMeal(date: string, title: string, mealType: MealType = 'dinner', recipeId: string | null = null) {
    return this.act(`plans ${mealType} ${date}: "${title}"`, async (repos) =>
      repos.meals.upsertSlot({ household_id: (await this.household(repos)).id, date, meal_type: mealType, title, recipe_id: recipeId })
    )
  }

  /** The week planner's review sheet: recipes for days, with their calendar events and, when `listId` is given, their groceries. */
  applyPlan(slots: readonly { date: string; recipeId: string }[], listId?: string) {
    return this.act(`applies a meal plan for ${slots.map((s) => s.date).join(', ')}`, async (repos) => {
      const plan: MealPlan = {
        slots: slots.map((s) => ({ date: s.date, slot: 'dinner', recipeId: s.recipeId, source: 'planned', reasons: [] })),
        shoppingList: [],
        warnings: [],
        excluded: [],
        seed: 1,
        plannerVersion: PLANNER_VERSION,
      }
      const r = await applyMealPlan(plan, { repos, replace: true, ...(listId ? { groceries: { listId } } : {}) })
      if (!r.ok) throw new Error(r.error.message)
      return r.summary
    })
  }

  /** No screen moves a dinner to another day; the repository can (meals.update), so a later screen will do it this way. */
  moveMeal(id: string, date: string) {
    return this.act(`moves meal ${id.slice(0, 8)} to ${date}`, (repos) => repos.meals.update(id, { date }))
  }

  changeDishes(change: MealDishChange) {
    return this.act(`changes the dishes of meal ${change.mealId.slice(0, 8)}: ${change.kind}`, (repos) => runDishChange(repos.meals, change))
  }

  setMealMembers(id: string, memberIds: string[]) {
    return this.act(`says who meal ${id.slice(0, 8)} is for`, (repos) => repos.meals.setMembers(id, memberIds))
  }

  deleteMeal(id: string) {
    return this.act(`deletes meal ${id.slice(0, 8)}`, (repos) => repos.meals.remove(id))
  }

  /** hooks/mutations/useMealSeriesAction: one transaction around lib/meal-series-action.ts. */
  mealSeries(action: MealSeriesAction) {
    return this.act(`repeating meal: ${JSON.stringify(action)}`, (repos) => repos.tx((r) => runSeriesAction(r.mealSeries, action)))
  }

  addRecipe(title: string, ingredients: string[] = []) {
    return this.act(`adds recipe "${title}"`, async (repos) =>
      repos.recipes.create({
        household_id: (await this.household(repos)).id,
        title,
        ingredients: ingredients.map((item) => ({ item, quantity: '1', unit: '' })),
      })
    )
  }

  editRecipe(id: string, title: string) {
    return this.act(`renames recipe ${id.slice(0, 8)} to "${title}"`, (repos) => repos.recipes.update(id, { title }))
  }

  deleteRecipe(id: string) {
    return this.act(`deletes recipe ${id.slice(0, 8)}`, (repos) => repos.recipes.remove(id))
  }

  // --- photos ------------------------------------------------------------------------------------

  addAlbum(title: string) {
    return this.act(`adds album "${title}"`, async (repos) => repos.albums.create({ household_id: (await this.household(repos)).id, title }))
  }

  deleteAlbum(id: string, deleteMedia: boolean) {
    return this.act(`deletes album ${id.slice(0, 8)}${deleteMedia ? ' with its photos' : ''}`, (repos) => repos.albums.remove(id, { deleteMedia }))
  }

  /** The import of lib/photo-import-run.ts, with this device's files in place of expo-file-system. */
  addPhoto(albumId: string | null, content: string) {
    const { device } = this
    return this.act(`adds photo "${content}"`, async (repos) => {
      const uri = `/picker/${content}.jpg`
      const result = await runPhotoImport(
        {
          newId: generateId,
          readSize: async () => ({ width: 800, height: 600 }),
          readFileSize: () => 1000,
          storeFile: (_uri, name) => {
            device.disk.write(device.filePath('photo', name), content, 1000)
            return name
          },
          deleteFile: (name) => {
            device.disk.remove(device.filePath('photo', name))
            return true
          },
          downscale: async (u) => ({ uri: u, width: 800, height: 600 }),
          discardTemp: () => undefined,
          countExisting: async () => (await repos.media.list((await this.household(repos)).id)).length,
          createRow: (input) => repos.media.create(input),
          rowExists: async (id) => (await repos.media.get(id)) !== null,
        },
        [{ uri, fileName: `${content}.jpg`, mimeType: 'image/jpeg', type: 'image', width: 800, height: 600, fileSize: 1000 }],
        { householdId: (await this.household(repos)).id, albumId, now: new Date() }
      )
      if (result.imported !== 1) throw new Error(result.skipped[0]?.reason ?? 'not imported')
      return result
    })
  }

  captionPhoto(id: string, caption: string) {
    return this.act(`captions photo ${id.slice(0, 8)} "${caption}"`, (repos) => repos.media.update(id, { caption }))
  }

  movePhoto(id: string, albumId: string | null) {
    return this.act(`moves photo ${id.slice(0, 8)} to ${albumId ? `album ${albumId.slice(0, 8)}` : 'no album'}`, (repos) => repos.media.moveToAlbum([id], albumId))
  }

  deletePhoto(id: string) {
    return this.act(`deletes photo ${id.slice(0, 8)}`, (repos) => repos.media.remove(id))
  }

  // --- things that stay on the device ------------------------------------------------------------

  /** Preferences of this device alone (section 10): they must never leave it. */
  setPrivatePreference(value: string) {
    return this.act('changes a setting of this device', async (repos) => {
      await repos.notificationPrefs.update({ task_digest_time: value })
      await kvSet(this.device.db, KV_KEYS.themeMode, `canary-${value}`)
    })
  }
}
