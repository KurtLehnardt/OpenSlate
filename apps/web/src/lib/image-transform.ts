/**
 * Diagnostics for Supabase Storage image transformations.
 *
 * Screensaver slides and grid thumbnails are served as downscaled renditions:
 * `createSignedUrl(path, ttl, { transform: { width } })` signs against
 * `/render/image/sign/` instead of `/object/sign/`, so Storage does the resize
 * and only the small result crosses the wire.
 *
 * Image transformations are a **paid Supabase feature — Pro plan and above**.
 * On a Free project the render endpoint rejects every request. Signing still
 * succeeds (it costs no egress and makes no render call), so the server cannot
 * detect the plan from the sign result; only an actual fetch reveals it. Both
 * call sites therefore ship an untransformed URL alongside the transformed one
 * and swap on error, which keeps a Free project working exactly as it does
 * today instead of showing a blank wall display.
 *
 * That fallback has to be loud. It silently restores the ~10x egress the
 * transform was added to remove, and an invisible regression of that size gets
 * discovered from the bill rather than from the logs.
 */

const warned = new Set<string>()

/**
 * Warn once per context per session.
 *
 * Deliberately not per-image: a wall display cycles thousands of slides a day
 * and on a Free project every single one of them fails.
 */
export function warnTransformFallback(context: 'screensaver' | 'photo-grid'): void {
  if (warned.has(context)) return
  warned.add(context)

  const cost =
    context === 'screensaver'
      ? 'the screensaver streams ~2 MB per slide (~518 GB/month per display) instead of ~200 KB'
      : 'the photo grid loads full-size originals (~2 MB each) instead of ~30 KB thumbnails'

  console.warn(
    `[${context}] Downscaled image failed to load; falling back to the ` +
      'full-size original. Supabase Storage image transformations require a ' +
      'Pro plan or above — on Free the /render/image/ endpoint rejects. ' +
      `Until it is enabled ${cost}.`
  )
}
