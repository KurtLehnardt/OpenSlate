export const colors = {
  primary: '#3B82F6',
  primaryLight: '#EFF6FF',
  danger: '#EF4444',
  dangerLight: '#FEF2F2',
  success: '#10B981',
  warning: '#F59E0B',
  text: '#333333',
  textSecondary: '#666666',
  textMuted: '#999999',
  background: '#FFFFFF',
  backgroundSecondary: '#F9FAFB',
  border: '#E5E7EB',
  borderLight: '#F3F4F6',
  white: '#FFFFFF',
  black: '#000000',
} as const

export type ColorName = keyof typeof colors
