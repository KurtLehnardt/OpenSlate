/**
 * Compare two dot-separated version strings (e.g. "1.2.0").
 *
 * Missing components are treated as 0, so "1.2" === "1.2.0".
 * Non-numeric components are treated as 0 rather than NaN, so a malformed
 * value can never make the comparison silently return 0 for every pair.
 *
 * Returns:
 *  -1 if a < b
 *   0 if a == b
 *   1 if a > b
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): number[] =>
    v
      .split('.')
      .map((part) => {
        const n = parseInt(part, 10)
        return Number.isFinite(n) ? n : 0
      })

  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.length, pb.length)

  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0
    const vb = pb[i] ?? 0
    if (va < vb) return -1
    if (va > vb) return 1
  }
  return 0
}
