'use client'

import { Check, ChevronsUpDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { PublicHousehold } from '@/types/database'

const SELECTED_HOUSEHOLD_KEY = 'skylite-selected-household'

interface HouseholdSwitcherProps {
  households: PublicHousehold[]
  currentHouseholdId: string
}

export function HouseholdSwitcher({ households, currentHouseholdId }: HouseholdSwitcherProps) {
  const current = households.find((h) => h.id === currentHouseholdId)

  if (households.length <= 1) return null

  function handleSwitch(householdId: string) {
    if (householdId === currentHouseholdId) return
    // Set cookie so server can read it
    document.cookie = `${SELECTED_HOUSEHOLD_KEY}=${householdId};path=/;max-age=${60 * 60 * 24 * 365}`
    // Also store in localStorage as backup
    localStorage.setItem(SELECTED_HOUSEHOLD_KEY, householdId)
    // Reload to re-fetch data for the new household
    window.location.href = '/calendar'
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="w-full flex items-center justify-between px-3 py-2 rounded-md hover:bg-accent cursor-pointer">
        <span className="truncate font-semibold text-sm">{current?.name ?? 'Household'}</span>
        <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {households.map((h) => (
          <DropdownMenuItem
            key={h.id}
            onClick={() => handleSwitch(h.id)}
            className="flex items-center justify-between"
          >
            <span className="truncate">{h.name}</span>
            {h.id === currentHouseholdId && <Check className="size-4 shrink-0" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
