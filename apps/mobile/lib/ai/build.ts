/**
 * Whether this build has AI at all. It is one decision for every AI feature, made when the app is built: the
 * first store version is submitted without AI (issue #258), so the production profile in eas.json sets
 * EXPO_PUBLIC_OPENSLATE_AI to "off". Every other build leaves it unset and has the Labs switch as before.
 *
 * lib/ai/settings.ts asks here, so in a build without AI the Labs switch reads as off, whatever is stored, and the
 * guard refuses every request. A screen that shows an AI feature only while isAiLabsOn() is true needs nothing
 * more. One that offers AI before that, as Settings > Labs does, asks aiInThisBuild() too.
 */

/** `setting` is a parameter for the tests only. Expo writes the value into the bundle, so the name must stand here in full. */
export function aiInThisBuild(setting: string | undefined = process.env.EXPO_PUBLIC_OPENSLATE_AI): boolean {
  return (setting ?? '').trim().toLowerCase() !== 'off'
}
