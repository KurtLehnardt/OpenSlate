'use client'

import { useHousehold } from '@/lib/hooks/use-household'
import { useParentalLock } from '@/lib/hooks/use-parental-lock'
import { useTheme } from '@/lib/hooks/use-theme'
import { toast } from 'sonner'
import { ConnectionStatus } from '@/components/ui/connection-status'
import { OfflineIndicator } from '@/components/nav/offline-indicator'
import { WeatherWidget } from '@/components/weather/weather-widget'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import { useState, useEffect } from 'react'
import { LockKeyholeIcon, UnlockKeyholeIcon, Sun, Moon, Contrast, Palette, SunMoon, Flower } from 'lucide-react'
import type { ThemeMode } from '@/components/providers/theme-provider'

const THEME_MODES: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'high-contrast', label: 'High Contrast', icon: Contrast },
  { value: 'sepia', label: 'Sepia', icon: Palette },
  { value: 'pastel', label: 'Pastel', icon: Flower },
  { value: 'auto', label: 'Auto', icon: SunMoon },
]

function getThemeIcon(mode: ThemeMode) {
  const entry = THEME_MODES.find((t) => t.value === mode)
  const Icon = entry?.icon ?? Sun
  return <Icon className="h-4 w-4" />
}

export function Header() {
  const { household } = useHousehold()
  const { isEnabled, isLocked, unlock, lock } = useParentalLock()
  const { mode, setMode } = useTheme()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  return (
    <header className="flex items-center justify-end px-3 py-2 border-b bg-background lg:px-6 lg:py-2.5 min-h-[49px]">
      <div className="flex items-center gap-2 lg:gap-3 text-sm text-muted-foreground">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="flex items-center justify-center rounded-md p-2 min-w-[40px] min-h-[40px] lg:min-w-[48px] lg:min-h-[48px] transition-colors hover:bg-muted"
                aria-label="Change theme"
              />
            }
          >
            {mounted ? getThemeIcon(mode) : <SunMoon className="h-4 w-4" />}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4}>
            {THEME_MODES.map((t) => {
              const Icon = t.icon
              return (
                <DropdownMenuItem
                  key={t.value}
                  onClick={() => { setMode(t.value); toast.success('Saved') }}
                  className={mode === t.value ? 'bg-accent text-accent-foreground' : ''}
                >
                  <Icon className="h-4 w-4" />
                  {t.label}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        {isEnabled && (
          <button
            type="button"
            // Now a real toggle. Re-locking used to be impossible from the UI:
            // the button no-opped while unlocked and the 5-minute window simply
            // had to run out. `lock` drops the httpOnly unlock cookie server-
            // side, so a parent who has finished editing can hand the display
            // back to the room immediately.
            onClick={isLocked ? unlock : lock}
            className="flex items-center justify-center rounded-md p-2 min-w-[40px] min-h-[40px] transition-colors hover:bg-muted"
            aria-label={isLocked ? 'Unlock parental lock' : 'Lock now'}
          >
            {isLocked ? (
              <LockKeyholeIcon className="h-4 w-4" />
            ) : (
              <UnlockKeyholeIcon className="h-4 w-4 text-green-600" />
            )}
          </button>
        )}
        <OfflineIndicator />
        <span className="hidden sm:block">
          <ConnectionStatus />
        </span>
        <WeatherWidget location={household.location_zip || household.location_name} />
      </div>
    </header>
  )
}
