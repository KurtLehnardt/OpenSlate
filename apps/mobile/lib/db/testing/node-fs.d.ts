/**
 * Minimal ambient types for the `node:fs` calls the static-rule tests use.
 * The mobile app deliberately has no @types/node (see node-sqlite.d.ts).
 */
declare module 'node:fs' {
  export function readFileSync(path: string | URL, encoding: 'utf8'): string
  export function readdirSync(path: string | URL, options: { recursive: true }): string[]
}
