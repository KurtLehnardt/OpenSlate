/** The colours a member can pick for their calendar events and avatar. */
export const MEMBER_COLORS = [
  '#4F46E5', '#7C3AED', '#EC4899', '#EF4444',
  '#F59E0B', '#10B981', '#06B6D4', '#8B5CF6',
  '#F97316', '#14B8A6', '#6366F1', '#D946EF',
] as const

/** The first palette colour no member uses yet (case-insensitive); the first colour when all are taken. */
export function nextMemberColor(used: readonly (string | null | undefined)[]): string {
  const taken = new Set(used.filter((c): c is string => !!c).map((c) => c.toUpperCase()))
  return MEMBER_COLORS.find((c) => !taken.has(c)) ?? MEMBER_COLORS[0]
}
