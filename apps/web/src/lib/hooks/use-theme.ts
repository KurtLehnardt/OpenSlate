'use client'

import { useContext } from 'react'
import { ThemeContext, type ThemeContextType } from '@/components/providers/theme-provider'

export type { ThemeContextType }

export function useTheme(): ThemeContextType {
  const ctx = useContext(ThemeContext)
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider')
  }
  return ctx
}
