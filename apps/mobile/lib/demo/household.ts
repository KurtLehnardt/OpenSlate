/**
 * The demo household for the store screenshots (issue #258): written with the real repositories, as if a family had
 * used the app for two weeks. It is only for a device or simulator without a household, and refuses otherwise.
 *
 * Development builds only: lib/demo/not-in-release.test.ts. It never reaches iCloud: ./guard.ts.
 */
import type { Json } from '@skylite/shared'
import { mergeOptions, DEFAULT_RECIPE_TAGS } from '../chips'
import type { Driver } from '../db/driver'
import { KV_KEYS, kvSet } from '../db/kv'
import type { Repos } from '../db/repos/types'
import { finishOnboarding } from '../onboarding/setup'
import { STARTER_RECIPES } from '../starter-recipes/data'
import { starterInput } from '../starter-recipes/add'
import { addDays } from '../task-schedule'
import { parseWallClock, toWallClock } from '../wallclock'
import { DEMO_EVENTS, DEMO_HOUSEHOLD_NAME, DEMO_LISTS, DEMO_MEALS, DEMO_PANTRY, DEMO_PEOPLE, DEMO_REWARDS, DEMO_TASKS, type Person } from './data'
import { DEMO_MARK } from './guard'

export interface DemoOptions {
  now: Date
  timezone: string
  /** An iPad becomes the shared display with the Today screen; an iPhone a personal device. */
  isPad: boolean
}

export type DemoResult = 'created' | 'household_exists'

/** Creates everything in one transaction, or nothing. Resolves 'household_exists', having written nothing, when there is one. */
export async function createDemoHousehold(d: Driver, repos: Repos, { now, timezone, isPad }: DemoOptions): Promise<DemoResult> {
  const today = toWallClock(now, timezone).slice(0, 10)
  const dayStart = parseWallClock(`${today}T00:00:00`, timezone)
  const robin = await repos.tx(async (r) => {
    if (await r.households.get()) return null
    const { id: household_id } = await r.households.create({ name: DEMO_HOUSEHOLD_NAME, timezone })
    await r.households.patchSettings({ [DEMO_MARK]: true })

    const ids = {} as Record<Person, string>
    for (const p of DEMO_PEOPLE) ids[p.key] = (await r.members.create({ household_id, name: p.name, color: p.color, role: p.role })).id
    const idsOf = (who: readonly Person[]) => who.map((p) => ids[p])

    // The Sunday of the current week, which the weekdays of the events are counted from.
    const sunday = addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay())
    for (const e of DEMO_EVENTS) {
      const { when } = e
      const weekly = 'every' in when
      const first =
        'day' in when ? addDays(today, when.day) : addDays(sunday, 'every' in when ? when.every - 14 : when.week * 7 + when.weekday)
      const last = e.from ? first : addDays(first, (e.days ?? 1) - 1)
      await r.events.create({
        household_id,
        title: e.title,
        memberIds: idsOf(e.who),
        start_time: `${first}T${e.from ?? '00:00'}:00`,
        end_time: e.from ? `${last}T${e.to}:00` : `${last}T23:59:59`,
        all_day: !e.from,
        recurrence_rule: weekly ? 'RRULE:FREQ=WEEKLY' : null,
        location: e.place ?? null,
        description: e.note ?? null,
        countdown: e.countdown ?? false,
      })
    }

    // Chores done today were done in the last half hour, but not yesterday when the day has only begun.
    const justNow = new Date(Math.max(dayStart.getTime(), now.getTime() - 30 * 60_000)).toISOString()
    for (const t of DEMO_TASKS) {
      const task = await r.tasks.create({
        household_id,
        title: t.title,
        icon: t.icon,
        description: t.note ?? null,
        category: t.category,
        star_value: t.stars,
        memberIds: idsOf(t.who),
        recurrence: t.repeat ?? null,
        time_block: t.block ?? null,
        due_date: t.repeat ? addDays(today, -14) : null,
      })
      for (const who of t.who) {
        for (let back = t.history ?? 0; back >= 1; back--) {
          const completedAt = parseWallClock(`${addDays(today, -back)}T17:15:00`, timezone).toISOString()
          await r.tasks.complete(task.id, ids[who], { completedAt })
        }
        if (t.doneToday?.includes(who)) await r.tasks.complete(task.id, ids[who], { completedAt: justNow })
      }
    }

    for (const w of DEMO_REWARDS) {
      const reward = await r.rewards.create({ household_id, title: w.title, star_cost: w.stars, description: w.note ?? null, is_active: true })
      for (const who of [w.approvedFor, w.askedBy]) {
        if (!who) continue
        const asked = await r.rewards.redeem(reward.id, ids[who])
        if (!asked.ok) throw new Error(`demo: ${who} cannot ask for "${w.title}": ${asked.reason}`)
        if (who === w.approvedFor) await r.redemptions.approve(asked.redemption.id, ids.robin)
      }
    }

    for (const [i, l] of DEMO_LISTS.entries()) {
      const list = await r.lists.create({ household_id, name: l.name, list_type: l.type, color: l.color ?? null, is_default: i === 0 })
      for (const [name, items] of Object.entries(l.sections)) {
        const section_id = name ? (await r.listSections.create({ list_id: list.id, name })).id : null
        for (const item of items) {
          await r.listItems.create({ list_id: list.id, text: item.replace(/^\*/, ''), checked: item.startsWith('*'), section_id })
        }
      }
    }

    const tagOptions = mergeOptions(DEFAULT_RECIPE_TAGS, [])
    const recipes = new Map<string, string>()
    for (const s of STARTER_RECIPES) {
      const input = starterInput(s, tagOptions)
      recipes.set(s.title, (await r.recipes.create({ household_id, ...input, ingredients: input.ingredients as unknown as Json })).id)
    }
    for (const m of DEMO_MEALS) {
      const recipe_id = m.recipe ? recipes.get(m.recipe) : null
      if (recipe_id === undefined) throw new Error(`demo: there is no starter recipe "${m.recipe}"`)
      await r.meals.upsertSlot({ household_id, date: addDays(today, m.day), meal_type: m.meal, title: m.recipe ?? m.title ?? '', recipe_id })
    }

    for (const p of DEMO_PANTRY) {
      await r.pantry.upsert({
        household_id,
        name: p.name,
        quantity: p.quantity ?? null,
        unit: p.unit ?? null,
        is_staple: p.staple ?? false,
        expires_on: p.expiresIn === undefined ? null : addDays(today, p.expiresIn),
      })
    }
    return ids.robin
  })
  if (robin === null) return 'household_exists'

  if (isPad) await kvSet(d, KV_KEYS.todayDevice, JSON.stringify({ show: true }))
  await finishOnboarding(d, robin, isPad ? 'shared' : 'personal')
  return 'created'
}
