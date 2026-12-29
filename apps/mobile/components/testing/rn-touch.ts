/**
 * Touches as React Native reports them, for tests that render to the DOM stand-in (rn-dom-mock) or the
 * integration harness.
 *
 * Both renderers hand a DOM event to React, and React runs the handlers along the component parents of the
 * target, capture handlers (onTouchStartCapture) first. React Native dispatches touches in that same order,
 * through a Modal too: the Modal is its own native window, but its component parents still see the touch. So a
 * test that dispatches here sees what every ancestor of the target would see on a device.
 *
 * A real finger goes down and comes up in separate native events, and React renders in between. Call each of
 * these in its own act(), or a handler that takes the screen away at finger-down goes unnoticed.
 */

export type TouchType = 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel'

/** One touch event at the page position (x, y), with the fingers still down after it. */
export function touch(el: HTMLElement, type: TouchType, x: number, y: number, down = type === 'touchend' || type === 'touchcancel' ? 0 : 1): void {
  el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pageX: x, pageY: y, touches: Array.from({ length: down }, () => ({})) }))
}
