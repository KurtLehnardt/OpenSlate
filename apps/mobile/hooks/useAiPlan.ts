import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject } from 'react'
import { AppState, Platform } from 'react-native'
import { aiGuard } from '../components/ai/aiRuntime'
import { useHousehold } from '../contexts/HouseholdContext'
import { createAfterDismiss } from '../lib/after-dismiss'
import { previewOf, type RequestPreview } from '../lib/ai/consent'
import { mayHaveAiKey } from '../lib/ai/keys'
import { askForPlan, failed, IN_BACKGROUND, IN_BACKGROUND_BEFORE, NO_PARENT, NOTHING_OFFERED, offerSteps, OTHER_RECEIVER, planUnchanged, SETTINGS_UNREADABLE, type PlanAiResult, type PlanNow, type PlanOffer } from '../lib/ai/meal-plan-ai'
import { buildPlanRequest, clean, MAX_WISH_CHARS, promptFor } from '../lib/ai/payload'
import { isAiLabsOn, readAiConsent, readAiModel, readAiReceiver } from '../lib/ai/settings'
import { aiSupported, consentState, needsKey } from '../lib/ai/setup'
import { providerOf, sameReceiver, type Receiver } from '../lib/ai/types'
import { ALL_TABLES, subscribe } from '../lib/db/bus'
import { getDb, getRepos } from '../lib/db/client'
import { KV_TABLE } from '../lib/db/kv'
import { logError } from '../lib/logger'
import { rulesToApply, toPlannerRecipe } from '../lib/meal-plan/apply'
import { aiPlaces, undoableAi, visitFood, type ReviewAction, type ReviewData, type ReviewState } from '../lib/meal-plan/review'
import { showsAiButtons } from '../lib/recipe-ideas/ai-access'
import { rulesForCheck } from '../lib/recipe-ideas/food-check'
import { runInPieces } from '../lib/recipe-ideas/pieces'
import { useAiParent } from './useAiParent'
import { useDeviceMode } from './useDeviceMode'

export const PLAN_PIN_TITLE = 'PIN to ask AI to change this plan'

interface Options {
  /** The sheet is open and shows a plan, not the result of Apply. */
  active: boolean
  /** The plan on the screen is the newest one. */
  ready: boolean
  state: ReviewState
  data: ReviewData
  latest: RefObject<{ state: ReviewState; data: ReviewData }>
  dispatch: Dispatch<ReviewAction>
  /** Closes the sheet. */
  onLeave: () => void
}

export interface AiPlan {
  /** AI is set up on this device and this person may see it. Otherwise nothing of it is drawn. */
  available: boolean
  /** Who would be asked. */
  to: Receiver
  /** The PIN pad cannot appear above the sheet, so the sheet is hidden while this is true. */
  aside: boolean
  /** For the sheet's Modal. */
  onDismiss: () => void
  wish: string
  setWish: (wish: string) => void
  /** From the tap on Ask until the plan has changed or the reason is there. */
  asking: boolean
  /** What came of it, in one or two sentences. */
  message: string | null
  /** There is a meal that AI could change. */
  hasPlaces: boolean
  canAsk: boolean
  canUndo: boolean
  ask: () => void
  cancel: () => void
  undo: () => void
  previewOpen: boolean
  setPreviewOpen: (open: boolean) => void
  /** The whole text of the request that Ask would send now. Null while it is put together, 'none' when there is none. */
  preview: RequestPreview | 'none' | null
}

/** Who can be asked: the Labs switch, the consent of now, and a saved key or, for an own address, a chosen model. The guard decides again at every request. */
async function readAvailable(): Promise<Receiver | null> {
  const d = await getDb()
  if (!(await isAiLabsOn(d))) return null
  const to = await readAiReceiver(d)
  if (!to || consentState(await readAiConsent(d), to) !== 'given' || !(await readAiModel(d, to))) return null
  // The mark first: without it the Keychain is not touched.
  if ((needsKey(to) && !(await mayHaveAiKey(d, providerOf(to)))) || (await aiGuard.closedReason(to)) !== null) return null
  return to
}

/** The stored food settings are damaged, so nobody knows what the family leaves out. */
class SettingsUnreadable extends Error {}

/**
 * The rules of this moment. The planner passes over a list that it cannot read, and a warning in the sheet says so. A
 * request is refused then, as it is for a new recipe (`rulesForCheck` throws).
 */
function rulesNow(settings: unknown, state: ReviewState, data: ReviewData): PlanNow['rules'] {
  try {
    rulesForCheck(settings)
  } catch {
    throw new SettingsUnreadable('The food settings cannot be read')
  }
  return rulesToApply(settings, visitFood(state, data))
}

/** `offerSteps` in small pieces, so that the sheet stays quick. */
const buildOffer = (now: PlanNow) => new Promise<PlanOffer>((done, reject) => void runInPieces(offerSteps(now), { done, failed: reject }))

/**
 * "Ask AI to change this plan" (docs/specs/recipe-ideas.md, 5.6): who sees it, the PIN before every request, one
 * request at a time, and Cancel. The rules for the recipes and the answer are in lib/ai/meal-plan-ai.ts.
 */
export function useAiPlan({ active, ready, state, data, latest, dispatch, onLeave }: Options): AiPlan {
  const parent = useAiParent()
  const { currentMember } = useHousehold()
  const { mode } = useDeviceMode()
  const [to, setTo] = useState<Receiver | null>(null)
  const [wish, setWish] = useState('')
  const [asking, setAsking] = useState(false)
  const [aside, setAside] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [preview, setPreview] = useState<RequestPreview | 'none' | null>(null)
  const [after] = useState(() => createAfterDismiss())
  /** The request of now. Set at the tap, so a second tap finds it before anything is drawn. */
  const running = useRef<{ controller: AbortController; background: boolean; sent: boolean } | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    if (!active || !aiSupported(Platform.OS)) return
    let current = true
    let newest = 0
    const read = () => {
      const mine = ++newest
      readAvailable().then(
        (found) => void (current && mine === newest && setTo(found)),
        (err) => {
          if (current && mine === newest) setTo(null)
          logError('ai-plan', err)
        }
      )
    }
    read()
    const unsubscribe = subscribe((table) => void ((table === KV_TABLE || table === ALL_TABLES) && read()))
    return () => {
      current = false
      unsubscribe()
    }
  }, [active])

  const cancel = useCallback(() => running.current?.controller.abort(), [])
  // Closing the sheet, Apply and leaving the screen stop the request too.
  useEffect(() => (active ? cancel : undefined), [active, cancel])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      after.cancel()
    }
  }, [after])
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'background' || !running.current) return
      running.current.background = true
      running.current.controller.abort()
    })
    return () => sub.remove()
  }, [])

  /** The recipes and the food settings as they are stored now, with the plan on the screen. */
  const readNow = useCallback(async (): Promise<PlanNow> => {
    const repos = await getRepos()
    const household = await repos.households.get()
    if (!household) throw new Error('There is no household')
    const recipes = (await repos.recipes.list(household.id)).map(toPlannerRecipe)
    const { state: s, data: d } = latest.current
    return { state: s, data: { ...d, recipes }, rules: rulesNow(household.settings, s, d) }
  }, [latest])

  const run = async (mine: NonNullable<typeof running.current>, typed: string, asked: Receiver): Promise<PlanAiResult> => {
    const { signal } = mine.controller
    if (!(await parent.needsNoPin())) {
      const gone = new Promise<void>((resolve) => after.arm(resolve))
      setAside(true)
      await gone
    }
    if (signal.aborted) return failed('cancelled')
    const allowed = await parent.request(PLAN_PIN_TITLE, { leave: onLeave })
    if (mounted.current) setAside(false)
    if (!allowed) return planUnchanged(NO_PARENT)
    const d = await getDb()
    // The panel named who is asked. When the settings have changed since, nobody else gets the request.
    const model = await readAiModel(d, asked)
    if (!model || !sameReceiver(await readAiReceiver(d), asked)) return planUnchanged(OTHER_RECEIVER)
    const offer = await buildOffer(await readNow())
    if (offer.fill.length === 0 || offer.recipes.length === 0) return planUnchanged(NOTHING_OFFERED)
    const request = buildPlanRequest({ ...offer, wish: typed })
    if (signal.aborted) return failed('cancelled')
    mine.sent = true
    return askForPlan({ writer: aiGuard.writer(asked, model.id), request, signal, now: readNow })
  }

  const wished = clean(wish, MAX_WISH_CHARS) !== ''
  const hasPlaces = data.recipes.length > 0 && aiPlaces(state, data).length > 0
  const available = to !== null && showsAiButtons(currentMember, mode)
  const canAsk = available && active && ready && wished && hasPlaces && !asking

  const ask = () => {
    if (!canAsk || !to || running.current) return
    const mine = { controller: new AbortController(), background: false, sent: false }
    running.current = mine
    setAsking(true)
    setMessage(null)
    void run(mine, wish, to)
      .catch((err): PlanAiResult => {
        if (err instanceof SettingsUnreadable) return planUnchanged(SETTINGS_UNREADABLE)
        logError('ai-plan', err)
        return failed('not_prepared')
      })
      .then((result) => {
        running.current = null
        if (!mounted.current) return
        const stopped = mine.controller.signal.aborted
        if (!stopped && result.changes.length > 0) dispatch({ type: 'aiChanged', changes: result.changes })
        setAside(false)
        setAsking(false)
        setMessage(mine.background ? planUnchanged(mine.sent ? IN_BACKGROUND : IN_BACKGROUND_BEFORE).text : stopped ? failed('cancelled').text : result.text)
      })
  }

  // Shuffle and other options make another plan, so what was said about the last one does not hold any more.
  useEffect(() => setMessage(null), [state.seed, state.options])

  const undo = () => {
    dispatch({ type: 'undoAi' })
    setMessage('The AI changes were undone.')
  }

  // The preview is made by the code that makes the request, from the same data.
  const wantsPreview = previewOpen && available && active && state.plan !== null
  useEffect(() => {
    if (!wantsPreview || !to) return setPreview(null)
    let current = true
    let stop: (() => void) | undefined
    readNow()
      .then((now) => {
        if (!current) return
        stop = runInPieces(offerSteps(now), {
          done: (offer) => setPreview(offer.fill.length > 0 && offer.recipes.length > 0 ? previewOf('To change your plan', promptFor('plan', buildPlanRequest({ ...offer, wish }).payload, providerOf(to))) : 'none'),
          failed: () => setPreview('none'),
        })
      })
      .catch(() => void (current && setPreview('none')))
    return () => {
      current = false
      stop?.()
    }
  }, [wantsPreview, to, readNow, state.plan, state.pinned, state.chosen, state.skipped, state.opened, data, wish])

  return {
    available,
    to: to ?? 'anthropic',
    aside,
    onDismiss: after.dismissed,
    wish,
    setWish,
    asking,
    message,
    hasPlaces,
    canAsk,
    canUndo: undoableAi(state).length > 0,
    ask,
    cancel,
    undo,
    previewOpen,
    setPreviewOpen,
    preview,
  }
}
