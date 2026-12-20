import React from 'react'
import { Ionicons } from '@expo/vector-icons'
import { describeCode } from '../../lib/weather/codes'

/** The icon for a WMO weather code. Decorative: the words come from the label next to it, so it is hidden from VoiceOver. */
export function WeatherIcon({ code, size, color }: { code: number; size: number; color: string }) {
  return (
    <Ionicons
      name={describeCode(code).icon}
      size={size}
      color={color}
      accessible={false}
      importantForAccessibility="no"
      accessibilityElementsHidden
    />
  )
}
