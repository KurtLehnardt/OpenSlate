/**
 * Pure rules for the PIN keypad (components/ParentalLock.tsx).
 *
 * PINs are 4 to 6 digits and the stored record does NOT keep the length: a
 * stored length would be a small leak (it narrows a guess from 10^6 to 10^n)
 * and would need a migration for PINs set before it existed. So the keypad
 * cannot know when a PIN is "complete". It shows a variable number of dots
 * (at least 4, growing with each digit up to 6) and the user taps an explicit
 * Unlock button, which is enabled for any length from 4 to 6. The attempt goes
 * through verifyPin like any other, so a wrong PIN of any length counts toward
 * the lockout.
 */

/** A PIN is 4 to 6 digits. Kept here (no imports) so the pure rules test without the Keychain. */
export const MIN_PIN_LENGTH = 4
export const MAX_PIN_LENGTH = 6

/** Append one digit; ignored once the PIN is at the maximum length or the key is not a digit. */
export function appendPinDigit(pin: string, digit: string): string {
  if (!/^\d$/.test(digit)) return pin
  return pin.length >= MAX_PIN_LENGTH ? pin : pin + digit
}

/** Remove the last digit. */
export function deletePinDigit(pin: string): string {
  return pin.slice(0, -1)
}

/** Whether the Unlock / Next / Save button is enabled: a PIN of 4 to 6 digits has been typed. */
export function canSubmitPin(pin: string): boolean {
  return pin.length >= MIN_PIN_LENGTH && pin.length <= MAX_PIN_LENGTH
}

/** How many dots to draw: always the minimum length, growing as digits are added, never past the maximum. */
export function pinDotCount(enteredLength: number): number {
  return Math.min(MAX_PIN_LENGTH, Math.max(MIN_PIN_LENGTH, enteredLength))
}

/** Screen-reader text for the dots. */
export function pinDotsLabel(enteredLength: number): string {
  return `${enteredLength} ${enteredLength === 1 ? 'digit' : 'digits'} entered. A PIN has 4 to 6 digits.`
}
