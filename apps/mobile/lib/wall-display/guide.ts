/**
 * The words of "Lock this iPad to OpenSlate" (#180): iPadOS / iOS Guided Access, as Apple describes it for
 * versions 17 and 26. Pure, so the steps can be checked without a screen.
 *
 * Sources (check them again before changing a step or a menu name):
 *   https://support.apple.com/en-us/111795
 *   https://support.apple.com/guide/ipad/ipada16d1374/17.0/ipados/17.0
 *   https://support.apple.com/guide/ipad/ipada16d1374/26/ipados/26
 *   https://support.apple.com/guide/iphone/iph7fad0d10/17.0/ios/17.0
 * The first page is where ending with two clicks on version 18 and earlier comes from.
 *
 * Apple's pages do not say that other apps' notifications are hidden, so the guide does not say it either.
 * The app cannot turn Guided Access on itself (that needs a managed device), and must not say it can.
 */

export interface GuideNote {
  id: 'leaving' | 'sleep' | 'emergency'
  title: string
  text: string
  /** A short list under the text, and what comes after it. */
  items?: string[]
  after?: string
}

export interface GuidedAccessGuide {
  title: string
  intro: string
  steps: string[]
  notes: GuideNote[]
}

export function guidedAccessGuide(isPad: boolean): GuidedAccessGuide {
  const device = isPad ? 'iPad' : 'iPhone'
  const os = isPad ? 'iPadOS' : 'iOS'
  // The button that starts and ends it: the one without a Home button, then the one with.
  const button = isPad ? 'top button' : 'side button'
  return {
    title: `Lock this ${device} to OpenSlate`,
    intro:
      `Guided Access, part of ${os}, keeps this ${device} in OpenSlate until somebody who has its passcode ends it. ` +
      `OpenSlate cannot turn it on for you: you do it yourself. The steps are the same on ${os} 17 and later.`,
    steps: [
      'Open the Settings app. Tap Accessibility, tap Guided Access, then turn on Guided Access.',
      'Tap Passcode Settings, tap Set Guided Access Passcode, then enter a passcode. Remember it: it ends the lock.',
      'Go back to Guided Access and tap Display Auto-Lock. Choose Never, or a time if you use Sleep mode.',
      `Open OpenSlate. Click the ${button} three times, quickly (on an ${device} with a Home button, click the Home button instead). ` +
        'If a list of shortcuts appears, tap Guided Access. If the Guided Access screen appears, tap Start.',
      `To end it, click the same button three times (the ${button}, or the Home button), enter the passcode, then tap End. ` +
        `If you turned on Face ID or Touch ID for this, ${os} 18 and earlier use two clicks for that way of ending.`,
    ],
    notes: [
      {
        id: 'leaving',
        title: 'What may not work while it is locked',
        text: 'Anything that goes outside OpenSlate, or that asks your permission, may not open or finish:',
        items: [
          'web links (a recipe’s source, the weather credit, the privacy policy, Report an issue)',
          'the Kroger sign-in and cart, and the link to developer.kroger.com',
          `buttons that open ${device} Settings`,
          'the camera and the photo and file pickers',
          'saving or sharing a backup, and sending a household invitation',
          'switching to another app to copy a calendar address or tap an invitation',
          `answering an ${os} question about access to calendars, photos or notifications`,
        ],
        after: 'End Guided Access first, then start it again.',
      },
      {
        id: 'sleep',
        title: 'If you use Sleep mode',
        text:
          'With Display Auto-Lock on Never, Sleep mode darkens OpenSlate but the screen stays lit behind it. To let the screen ' +
          'turn off at night, choose a time in step 3 and turn on Keep the screen on. Check the next day that the screen ' +
          'stayed on; if it did not, choose Never.',
      },
      {
        id: 'emergency',
        title: 'Emergencies',
        text: 'Emergency calls and Crash Detection are not available during Guided Access. End it to use them.',
      },
    ],
  }
}

/** What VoiceOver reads for a step: its place in the list, then the step. */
export function stepLabel(index: number, count: number, text: string): string {
  return `Step ${index + 1} of ${count}. ${text}`
}

/** The status line, or null (no line) where the build cannot tell. */
export function guidedAccessStatusLabel(on: boolean | null): string | null {
  if (on === null) return null
  return on ? 'Guided Access: On now' : 'Guided Access: Off'
}
