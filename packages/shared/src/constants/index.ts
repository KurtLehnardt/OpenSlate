export * from './colors'
export * from './deeplinks'

export const MEMBER_ROLES = ['admin', 'member', 'child'] as const
export type MemberRole = typeof MEMBER_ROLES[number]

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type MealType = typeof MEAL_TYPES[number]

export const NOTIFICATION_TYPES = ['event_reminder', 'task_digest', 'household_activity'] as const
export type NotificationType = typeof NOTIFICATION_TYPES[number]

export const PLATFORMS = ['web', 'ios', 'android'] as const
export type Platform = typeof PLATFORMS[number]
