/** A link to /pantry?notice= shows the notice once, also when it is the link that starts the app (issue #505). */
import { describe, expect, it } from 'vitest'
import { renderApp, type App } from '../harness/app'

const shown = (app: App) => [app.route().pathname, app.route().params, app.screen.queryByText('Saved Milk') !== null]

describe('pantry notice link', () => {
  it('starts the app: the Pantry shows the notice and clears the parameter', async () => {
    const app = await renderApp()
    await app.relaunch('/pantry?notice=Saved%20Milk')
    expect(app.screen.queryByText('Something went wrong')).toBeNull()
    expect(shown(app)).toEqual(['/pantry', {}, true])
    await app.advance(8_000)

    // With the app open, the same link does the same again.
    await app.openLink('/pantry?notice=Saved%20Milk')
    expect(shown(app)).toEqual(['/pantry', {}, true])
    await app.advance(8_000)
    expect(app.screen.queryByText('Saved Milk')).toBeNull()
  })
})
