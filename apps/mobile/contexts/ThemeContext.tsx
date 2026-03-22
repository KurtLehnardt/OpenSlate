import React, { createContext, useContext, useEffect, useState, useCallback } from 'react'
import * as SecureStore from 'expo-secure-store'

const STORAGE_KEY = 'skylite_accent_color'
const DEFAULT_ACCENT = '#3B82F6'

export const THEME_COLORS: { name: string; hex: string }[] = [
  { name: 'Blue', hex: '#3B82F6' },
  { name: 'Purple', hex: '#7C3AED' },
  { name: 'Green', hex: '#10B981' },
  { name: 'Red', hex: '#EF4444' },
  { name: 'Orange', hex: '#F59E0B' },
  { name: 'Pink', hex: '#EC4899' },
]

interface ThemeContextType {
  accent: string
  setAccent: (color: string) => void
  THEME_COLORS: { name: string; hex: string }[]
}

const ThemeContext = createContext<ThemeContextType>({
  accent: DEFAULT_ACCENT,
  setAccent: () => {},
  THEME_COLORS,
})

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [accent, setAccentState] = useState(DEFAULT_ACCENT)

  useEffect(() => {
    // Load persisted accent on mount
    SecureStore.getItemAsync(STORAGE_KEY).then((stored) => {
      if (stored) {
        setAccentState(stored)
      }
    })
  }, [])

  const setAccent = useCallback((color: string) => {
    setAccentState(color)
    SecureStore.setItemAsync(STORAGE_KEY, color)
  }, [])

  return (
    <ThemeContext.Provider
      value={{
        accent,
        setAccent,
        THEME_COLORS,
      }}
    >
      {children}
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)
