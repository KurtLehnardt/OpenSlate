/** What the schemas and the readers of the answers are made of (schemas.ts and extract-schema.ts). Pure. */

/**
 * Characters that show nothing: format characters (soft hyphen, zero width space, joiners, direction marks, tags),
 * variation selectors and fillers. They are deleted, not replaced by a space, so a soft hyphen in "peanut" leaves "peanut".
 */
export const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu

export const text = { type: 'string' } as const
export const words = (values: readonly string[]) => ({ type: 'string', enum: [...values] })
export const list = (items: object) => ({ type: 'array', items })
export const object = (properties: Record<string, object>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})

export type Reader<T> = (v: unknown) => T | undefined

/** The object when it has exactly these keys, otherwise undefined. */
export function exact(v: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const own = Object.keys(v)
  return own.length === keys.length && keys.every((k) => own.includes(k)) ? (v as Record<string, unknown>) : undefined
}

export function word<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  if (typeof v !== 'string') return undefined
  const lower = v.toLowerCase()
  return allowed.find((a) => a === lower)
}

export function json(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}
