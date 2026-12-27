/**
 * Random family life for the simulated household (issue #416): people do ordinary things at ordinary moments, on
 * devices that lose their network, are put away, are closed in the middle of a sync and are turned off and on in
 * Household sharing. Everything is drawn from the seed, so a story is told the same way again.
 */
import type { EventRecord } from '../../../db/rows'
import { expandEventRows } from '../../../recurrence'
import { MEMBER_COLORS } from '../../../member-colors'
import { canStep } from '../device'
import type { Choice, Family } from './family'
import type { FamilyDevice, Rng } from './household'
import type { Person } from './people'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/** How long nothing is said until the next moment, from "at once" to two days. */
const PAUSES = [0, 0, SECOND, 4 * SECOND, 4 * SECOND, 20 * SECOND, MINUTE, 3 * MINUTE, 12 * MINUTE, 3 * HOUR, 20 * HOUR, 48 * HOUR]

const ITEMS = ['Milk', 'Bread', 'Apples', 'Soap', 'Rice']
/** The items and the sections of the lists, as rows of the person's own device. */
const ITEM = 'SELECT id, list_id FROM list_items WHERE is_section = 0 ORDER BY id'
const SECTION = 'SELECT id FROM list_items WHERE is_section = 1 ORDER BY id'
type ListRow = { id: string; list_id: string }
const FOOD = ['eggs', 'rice', 'flour', 'milk']
const DISHES = ['Soup', 'Pasta', 'Tacos', 'Curry']
const CHORES = ['Dishes', 'Vacuum', 'Trash', 'Laundry']
/** Pictures of a chore (schema v13), and taking one away. */
const PICTURES = ['🦷', '🛏️', '👨🏽‍👩🏽‍👧🏽‍👦🏽', undefined]
const EVENTS = ['Piano', 'Dentist', 'Football', 'Dinner out']

/** What two people can see to at once: a part of the names of the actions in `act`. */
const TOPICS = ['list', 'item', 'chore', 'reward', 'event', 'day', 'series', 'dinner', 'recipe', 'pantry', 'photo', 'album', 'member', 'member']

export interface LifeStats {
  actions: number
  closed: number
  offline: number
  turnedOff: number
  turnedOn: Record<string, number>
  left: number
  between: number
  /** Actions while another device was uploading the household. */
  duringUpload: number
  /** Uploads that a closed app or a person stopped in the middle. */
  stopped: number
}

interface Row {
  id: string
}

export class Life {
  readonly stats: LifeStats = { actions: 0, closed: 0, offline: 0, turnedOff: 0, turnedOn: {}, left: 0, between: 0, duringUpload: 0, stopped: 0 }
  private readonly r: Rng
  private words = 0
  /** The devices whose person stopped a Replace or a merge in the middle. */
  private readonly halfway = new Set<FamilyDevice>()
  /** Whether somebody acts in the middle of a device's request now. */
  private within = false
  /** While two people see to the same thing: which of the rows on their screens it is (0 to 1). */
  private focus: number | null = null

  constructor(
    private readonly f: Family,
    /** What the run leaves out, by the name of the action (to find out which one a fault needs). */
    private readonly without: ReadonlySet<string> = new Set()
  ) {
    this.r = f.house.rng
  }

  /** One moment: somebody does something, or something happens to a device; then some time passes. */
  async moment(): Promise<void> {
    const { r, f } = this
    const p = r.pick(f.people)
    const kind = r.next()
    if (kind < 0.35) {
      for (let i = 0, n = 1 + r.int(3); i < n; i++) await this.act(p)
    } else if (kind < 0.55) {
      // Everybody is busy at once, each with their own things.
      for (const q of f.people) for (let i = 0, n = r.int(3); i < n; i++) await this.act(q)
    } else if (kind < 0.75) {
      // Two people see to the same thing before their devices have told each other.
      const about = r.pick(TOPICS)
      this.focus = r.next()
      for (const q of f.people) if (q !== p || r.chance(0.3)) await this.act(q, about)
      if (r.chance(0.5) && !this.without.has('between')) await this.sameMoment(about)
      this.focus = null
    } else {
      await this.happens(p)
    }
    // Nobody stays without a network, or out of the household, for long.
    for (const q of f.people) {
      if (!q.device.online && r.chance(0.25)) {
        q.device.online = true
        f.house.note(`${q.device.name} is online again`)
      }
      if (!q.device.syncOn && r.chance(0.25) && !this.without.has('sharing')) await this.sharing(q)
    }
    await this.pass(r.pick(PAUSES))
  }

  /** Somebody else changes the same thing, and their device sends it, after this device has looked and before it saves. */
  private async sameMoment(about: string): Promise<void> {
    const { f, r } = this
    const [p, other] = [r.pick(f.people), r.pick(f.people)]
    const d = p.device
    if (d === other.device || !d.running || !d.online) return
    await this.act(p, about)
    d.onRequest = async (method, phase) => {
      if (this.within || method !== 'modifyAtomic' || phase !== 'before') return
      d.onRequest = null
      this.within = true
      this.stats.between++
      f.house.note(`(while ${d.name} is about to save:)`)
      await this.act(other, about)
      await other.device.sync()
      this.within = false
    }
    await d.sync()
    d.onRequest = null
  }

  private async pass(ms: number): Promise<void> {
    const { f, r } = this
    // Now and then somebody acts while another device is in the middle of a request.
    const d = r.pick(f.devices)
    if (r.chance(0.3) && d.running && !this.without.has('between')) {
      const other = r.pick(f.people)
      let left = 1 + r.int(12)
      d.onRequest = async () => {
        // One at a time: two devices that wait inside a request for each other's sync would wait forever.
        if (this.within || --left > 0) return
        d.onRequest = null
        this.within = true
        this.stats.between++
        f.house.note(`(while ${d.name} is in the middle of a sync:)`)
        await this.act(other)
        if (other.device !== d && r.chance(0.5)) await other.device.sync()
        this.within = false
      }
    }
    await f.house.wait(ms)
    d.onRequest = null
  }

  private async happens(p: Person): Promise<void> {
    const { r, f, stats } = this
    const d = p.device
    const what = r.pick(['network', 'network', 'network', 'put away', 'put away', 'close', 'close', 'lost answer', 'sharing', 'sharing'])
    if (this.without.has(what)) return
    switch (what) {
      case 'network':
        d.online = !d.online
        if (!d.online) stats.offline++
        f.house.note(`${d.name} is ${d.online ? 'online again' : 'offline'}`)
        return
      case 'put away':
        if (d === f.ipad || !d.running) return
        f.house.note(`${p.name} puts ${d.name} away`)
        return d.leaveApp()
      case 'close': {
        if (!d.running) return
        const steps = r.int(120)
        f.house.note(`${d.name}: the app is closed after ${steps} more steps`)
        d.closeAfter(steps)
        await d.sync()
        if (d.running) {
          d.keepOpen()
          d.close()
        }
        stats.closed++
        return
      }
      case 'lost answer':
        d.loseAnswerOf = r.pick(['modifyAtomic', 'saveMeta', 'saveFile', 'fetchChanges'])
        f.house.note(`${d.name}: the next answer to ${d.loseAnswerOf} will be lost`)
        return
      case 'sharing':
        return this.sharing(p)
    }
  }

  private async sharing(p: Person): Promise<void> {
    const { r, f, stats } = this
    const d = p.device
    await d.openApp()
    if (d === f.phoneB) {
      if (d.syncOn) {
        stats.left++
        if (r.chance(0.5)) await f.leave()
        else await f.turnOff(p)
      } else {
        const said = await f.joinByInvitation(r.pick([f.ipad, f.phoneA]))
        stats.turnedOn[said] = (stats.turnedOn[said] ?? 0) + 1
      }
      return
    }
    if (d.syncOn) {
      stats.turnedOff++
      return f.turnOff(p)
    }
    // Merge is only offered after an upload that stopped (7.2 step 4).
    const choice = r.pick<Choice>(this.halfway.delete(d) ? ['merge', 'merge', 'merge', 'replace', 'use'] : ['use', 'use', 'replace', 'merge'])
    if (this.without.has(choice)) return
    if (!this.without.has('uploads')) this.disturb(p)
    const said = await f.turnOn(p, choice)
    d.onRequest = null
    if (d.running) d.keepOpen()
    else stats.stopped++
    const key = `${choice}: ${said}`
    stats.turnedOn[key] = (stats.turnedOn[key] ?? 0) + 1
  }

  /** What the upload that follows a turn-on meets: the app is closed, or the others go on meanwhile, and the person may stop it. */
  private disturb(p: Person): void {
    const { r, f } = this
    const d = p.device
    const how = r.next()
    if (how < 0.3) d.closeAfter(20 + r.int(400))
    if (how < 0.3 || how > 0.85) return
    const stops = r.chance(0.6)
    let left = 1 + r.int(stops ? 5 : 12)
    const began = () => f.began.replace + f.began.merge
    const before = began()
    d.onRequest = async () => {
      if (this.within || --left > 0) return
      // Only a Replace or a merge can be stopped, and only once the choice was made.
      if (stops && !(began() > before && this.uploading(d))) return
      d.onRequest = null
      this.within = true
      f.house.note(`(while ${d.name} is in the middle of ${this.uploading(d) ? 'an upload' : 'turning sharing on'}:)`)
      for (const q of f.people) {
        if (q.device === d) continue
        await this.act(q)
        if (r.chance(0.6)) await q.device.sync()
      }
      if (stops) {
        this.stats.stopped++
        this.halfway.add(d)
        await f.turnOff(p)
      }
      this.within = false
    }
  }

  private uploading(d: FamilyDevice): boolean {
    return d.installed && d.kv('sync.upload') !== null
  }

  /** A row of this device's own database, as the person sees it on the screen, or null. */
  private one<T extends Row = Row>(p: Person, sql: string): T | null {
    const rows = p.device.read<T>(sql)
    if (rows.length === 0) return null
    return this.focus === null ? this.r.pick(rows) : rows[Math.floor(this.focus * rows.length)]
  }

  private word(base: string): string {
    return `${base} ${++this.words}`
  }

  /** One ordinary thing a person does with the app. */
  async act(p: Person, about?: string): Promise<void> {
    const { r } = this
    const d = p.device
    await d.openApp()
    if (!d.running) return
    this.stats.actions++
    if (this.f.devices.some((o) => o !== d && this.uploading(o))) this.stats.duringUpload++
    const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`
    const active = () => this.one<{ id: string; role: string }>(p, 'SELECT id, role FROM members WHERE deleted_at IS NULL ORDER BY id')
    const list = () => this.one(p, 'SELECT id FROM lists ORDER BY id')
    const chore = () => this.one(p, 'SELECT id FROM tasks ORDER BY id')
    const actions: Record<string, () => Promise<unknown>> = {
      'add list': () => p.addList(this.word('List')),
      'rename list': async () => this.on(list(), (l) => p.renameList(l.id, this.word('List'))),
      'delete list': async () => (r.chance(0.4) ? this.on(list(), (l) => p.deleteList(l.id)) : null),
      'add item': async () => this.on(list(), (l) => p.addItem(l.id, r.pick(ITEMS))),
      'add another item': async () => this.on(list(), (l) => p.addItem(l.id, r.pick(ITEMS))),
      'check item': async () => this.on(this.one(p, ITEM), (i) => p.checkItem(i.id, r.chance(0.7))),
      'rename item': async () => this.on(this.one(p, ITEM), (i) => p.renameItem(i.id, this.word('Item'))),
      'delete item': async () => this.on(this.one(p, ITEM), (i) => p.deleteItem(i.id)),
      'add section': async () => this.on(list(), (l) => p.addSection(l.id, this.word('Section'))),
      'rename section': async () => this.on(this.one(p, SECTION), (s) => p.renameSection(s.id, this.word('Section'))),
      'delete section': async () => (r.chance(0.4) ? this.on(this.one(p, SECTION), (s) => p.deleteSection(s.id)) : null),
      'move item': async () =>
        this.on(this.one<ListRow>(p, ITEM), (i) =>
          p.moveItem(i.id, r.chance(0.2) ? null : (this.one(p, `SELECT id FROM list_items WHERE is_section = 1 AND list_id = '${i.list_id}' ORDER BY id`)?.id ?? null))
        ),
      'organize list': async () => this.on(list(), (l) => p.organize(l.id)),
      'clear checked': async () => this.on(this.one(p, 'SELECT list_id AS id FROM list_items WHERE checked = 1 AND is_section = 0 ORDER BY id') ?? list(), (l) => p.clearChecked(l.id)),

      'add chore': async () => p.addChore(this.word(r.pick(CHORES)), { stars: 2 + r.int(3), recurrence: r.pick([null, 'daily']), memberIds: r.chance(0.6) ? [active()!.id] : [] }),
      'edit chore': async () => this.on(chore(), (c) => p.editChore(c.id, r.pick([{ title: this.word('Chore') }, { star_value: 1 + r.int(5) }, { icon: r.pick(PICTURES) }]))),
      'assign chore': async () => this.on(chore(), (c) => p.editChore(c.id, { memberIds: [...new Set([active()!.id, active()!.id])] })),
      'delete chore': async () => (r.chance(0.5) ? this.on(chore(), (c) => p.deleteChore(c.id)) : null),
      'complete chore': async () => this.on(chore(), (c) => p.completeChore(c.id, active()!.id)),
      'complete another chore': async () => this.on(chore(), (c) => p.completeChore(c.id, active()!.id)),
      'skip chore': async () => this.on(chore(), (c) => p.skipChore(c.id, active()!.id)),
      'undo completion': async () => this.on(this.one(p, 'SELECT id FROM task_completions ORDER BY id'), (c) => p.undoCompletion(c.id)),

      'add reward': () => p.addReward(this.word('Reward'), 1),
      'edit reward': async () => this.on(this.one(p, 'SELECT id FROM rewards ORDER BY id'), (w) => p.editReward(w.id, { star_cost: 1 + r.int(3) })),
      'delete reward': async () => (r.chance(0.4) ? this.on(this.one(p, 'SELECT id FROM rewards ORDER BY id'), (w) => p.deleteReward(w.id)) : null),
      'redeem reward': async () => this.on(this.one(p, 'SELECT id FROM rewards ORDER BY id'), (w) => p.redeem(w.id, (this.one(p, "SELECT member_id AS id FROM task_completions WHERE status = 'done' ORDER BY id") ?? active()!).id)),
      // A child gets what it did a chore for.
      'chore for a reward': async () =>
        this.on(this.one(p, 'SELECT id FROM rewards ORDER BY id'), (w) =>
          this.on(chore(), async (c) => {
            const m = active()!.id
            await p.completeChore(c.id, m)
            return p.redeem(w.id, m)
          })
        ),
      'decide redemption': async () => this.on(this.one(p, "SELECT id FROM reward_redemptions WHERE status = 'pending' ORDER BY id"), (x) => p.decideRedemption(x.id, r.chance(0.7))),

      'add event': () => p.addEvent({ title: this.word(r.pick(EVENTS)), start_time: `${day(2 + r.int(18))}T10:00:00`, end_time: null, memberIds: r.chance(0.5) ? [active()!.id] : [] }),
      'add series': () => p.addEvent({ title: this.word(r.pick(EVENTS)), start_time: `${day(2 + r.int(6))}T17:00:00`, recurrence_rule: r.pick(['FREQ=DAILY', 'FREQ=DAILY;COUNT=10', 'FREQ=WEEKLY']), memberIds: r.chance(0.5) ? [active()!.id] : [] }),
      'edit event': async () =>
        this.on(this.one(p, 'SELECT id FROM events WHERE recurrence_rule IS NULL ORDER BY id'), (e) =>
          p.editEvent(e.id, r.pick([{ title: this.word('Event') }, { start_time: `${day(2 + r.int(18))}T12:00:00`, end_time: null }, { memberIds: [active()!.id] }]), 'this')
        ),
      'delete event': async () => this.on(this.one(p, 'SELECT id FROM events WHERE recurrence_rule IS NULL ORDER BY id'), (e) => p.deleteEvent(e.id)),
      'edit a day': () => this.onDay(p, (id) => p.editEvent(id, r.pick([{ title: this.word('Day') }, { memberIds: [active()!.id] }]), 'this')),
      'delete a day': () => this.onDay(p, (id) => p.deleteEvent(id, 'this')),
      'split series': () => this.onDay(p, (id) => p.editEvent(id, { title: this.word('Series') }, 'thisAndFollowing')),
      'end series': () => (r.chance(0.5) ? this.onDay(p, (id) => p.deleteEvent(id, 'thisAndFollowing')) : Promise.resolve(null)),
      'edit series': async () => this.on(this.one(p, 'SELECT id FROM events WHERE recurrence_rule IS NOT NULL ORDER BY id'), (e) => p.editEvent(e.id, { title: this.word('Series') }, 'all')),
      'delete series': async () => (r.chance(0.4) ? this.on(this.one(p, 'SELECT id FROM events WHERE recurrence_rule IS NOT NULL ORDER BY id'), (e) => p.deleteEvent(e.id, 'all')) : null),

      'plan dinner': () => p.planMeal(day(1 + r.int(7)), this.word(r.pick(DISHES))),
      'plan week': async () =>
        this.on(this.one(p, 'SELECT id FROM recipes ORDER BY id'), (x) => {
          const first = 1 + r.int(5)
          return p.applyPlan([{ date: day(first), recipeId: x.id }, { date: day(first + 1), recipeId: x.id }], r.chance(0.5) ? this.one(p, "SELECT id FROM lists WHERE list_type = 'shopping' ORDER BY id")?.id : undefined)
        }),
      'move dinner': async () => this.on(this.one(p, 'SELECT id FROM meals ORDER BY id'), (m) => p.moveMeal(m.id, day(1 + r.int(7)))),
      'add dish': async () => this.on(this.one(p, 'SELECT id FROM meals ORDER BY id'), (m) => p.changeDishes({ kind: 'add', mealId: m.id, title: this.word('Side') })),
      'dinner for': async () => this.on(this.one(p, 'SELECT id FROM meals ORDER BY id'), (m) => p.setMealMembers(m.id, [active()!.id])),
      'delete dinner': async () => this.on(this.one(p, 'SELECT id FROM meals ORDER BY id'), (m) => p.deleteMeal(m.id)),
      'repeat dinner': async () => this.on(this.one(p, 'SELECT id FROM meals ORDER BY id'), (m) => p.mealSeries({ kind: 'makeRepeat', mealId: m.id, rule: r.pick(['RRULE:FREQ=DAILY', 'RRULE:FREQ=WEEKLY;BYDAY=TU,FR']), endDate: null })),
      'skip repeated dinner': async () => this.on(this.one(p, 'SELECT id FROM meal_series ORDER BY id'), (s) => p.mealSeries({ kind: 'skipDay', seriesId: s.id, day: day(8 + r.int(6)) })),
      'change repeated dinner': async () => this.on(this.one(p, 'SELECT id FROM meal_series ORDER BY id'), (s) => p.mealSeries({ kind: 'editFrom', seriesId: s.id, day: day(8 + r.int(6)), change: { dishes: [{ title: this.word('Dish') }] } })),
      'stop repeated dinner': async () => this.on(this.one(p, 'SELECT id FROM meal_series ORDER BY id'), (s) => p.mealSeries({ kind: 'stopFrom', seriesId: s.id, day: day(8 + r.int(6)) })),

      'add recipe': () => p.addRecipe(this.word(r.pick(DISHES)), [r.pick(FOOD)]),
      'edit recipe': async () => this.on(this.one(p, 'SELECT id FROM recipes ORDER BY id'), (x) => p.editRecipe(x.id, this.word('Recipe'))),
      'delete recipe': async () => (r.chance(0.4) ? this.on(this.one(p, 'SELECT id FROM recipes ORDER BY id'), (x) => p.deleteRecipe(x.id)) : null),

      'add pantry': () => p.addPantry(`${1 + r.int(4)} ${r.pick(FOOD)}`),
      'add more pantry': () => p.addPantry(`${1 + r.int(4)} ${r.pick(FOOD)}`),
      'edit pantry': async () => this.on(this.one(p, 'SELECT id FROM pantry_items ORDER BY id'), (i) => p.editPantry(i.id, r.chance(0.7) ? { quantity: String(1 + r.int(5)) } : { name: r.pick(FOOD) })),
      'delete pantry': async () => this.on(this.one(p, 'SELECT id FROM pantry_items ORDER BY id'), (i) => p.deletePantry(i.id)),

      'add album': () => p.addAlbum(this.word('Album')),
      'delete album': async () => (r.chance(0.4) ? this.on(this.one(p, 'SELECT id FROM albums ORDER BY id'), (a) => p.deleteAlbum(a.id, r.chance(0.5))) : null),
      'add photo': async () => p.addPhoto(this.one(p, 'SELECT id FROM albums ORDER BY id')?.id ?? null, this.word('photo').replace(' ', '-')),
      'caption photo': async () => this.on(this.one(p, 'SELECT id FROM media ORDER BY id'), (m) => p.captionPhoto(m.id, this.word('Caption'))),
      'move photo': async () => this.on(this.one(p, 'SELECT id FROM media ORDER BY id'), (m) => p.movePhoto(m.id, this.one(p, 'SELECT id FROM albums ORDER BY id')?.id ?? null)),
      'delete photo': async () => this.on(this.one(p, 'SELECT id FROM media ORDER BY id'), (m) => p.deletePhoto(m.id)),

      'add member': async () => (r.chance(0.3) ? p.addMember(this.word('Guest'), r.pick(MEMBER_COLORS), r.pick(['member', 'child'] as const)) : null),
      'edit member': async () => this.on(active(), (m) => p.editMember(m.id, { color: r.pick(MEMBER_COLORS) })),
      'edit another member': async () => this.on(active(), (m) => p.editMember(m.id, { color: r.pick(MEMBER_COLORS) })),
      'remove member': async () => (r.chance(0.3) ? this.on(this.one(p, "SELECT id FROM members WHERE deleted_at IS NULL AND name LIKE 'Guest%' ORDER BY id"), (m) => p.removeMember(m.id)) : null),
      'rename household': () => p.renameHousehold(this.word('Home')),
      'change settings': () => p.patchSettings({ [r.pick(['a', 'b'])]: ++this.words }),
    }
    const name = r.pick(Object.keys(actions).filter((k) => about === undefined || k.includes(about)))
    if (this.without.has(name)) return
    await actions[name]()
    await this.step(p)
  }

  /**
   * After each action: an item or a section one place up or down, where there is one to trade places with. Chosen by the count of actions and not drawn,
   * so that the seeds keep the actions they were chosen for. Sections come first, on every other step.
   */
  private async step(p: Person): Promise<void> {
    const n = this.stats.actions
    const direction = n % 4 < 2 ? 'up' : 'down'
    const rows = p.device.running ? p.device.read<ListRow & { is_section: number }>(canStep(direction)) : []
    if (rows.length === 0) return
    const { id, list_id, is_section } = rows[n % 2 ? 0 : n % rows.length]
    await (is_section ? p.stepSection(list_id, id, direction) : p.stepItem(list_id, id, direction))
  }

  private async on<T>(row: T | null, fn: (row: T) => Promise<unknown>): Promise<unknown> {
    return row ? fn(row) : null
  }

  /** A day of a series that the calendar shows and nobody has edited: one of its first ten. A deleted day cannot be tapped. */
  private async onDay(p: Person, fn: (id: string) => Promise<unknown>): Promise<unknown> {
    const rows = p.device.read<{ exdates: string }>('SELECT * FROM events ORDER BY id').map((e) => ({ ...e, exdates: JSON.parse(e.exdates) as string[] }) as unknown as EventRecord)
    const series = rows.filter((e) => e.recurrence_rule !== null)
    if (series.length === 0) return null
    const pick = <T,>(from: readonly T[]) => (this.focus === null ? this.r.pick(from) : from[Math.floor(this.focus * from.length)])
    const s = pick(series)
    const days = expandEventRows(rows, s.start_time, '2027-02-28T00:00:00').filter((e) => e.id.startsWith(`${s.id}~`))
    return days.length > 0 ? fn(pick(days.slice(0, 10)).id) : null
  }
}
