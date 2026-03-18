'use client'

import { useHousehold } from '@/lib/hooks/use-household'
import { useParentalLock } from '@/lib/hooks/use-parental-lock'
import { ConnectionStatus } from '@/components/ui/connection-status'
import { OfflineIndicator } from '@/components/nav/offline-indicator'
import { WeatherWidget } from '@/components/weather/weather-widget'
import { LockKeyholeIcon, UnlockKeyholeIcon } from 'lucide-react'

export function Header() {
  const { household } = useHousehold()
  const { isEnabled, isLocked, unlock } = useParentalLock()

  return (
    <header className="flex items-center justify-between px-3 py-2 border-b bg-background lg:px-6 lg:py-3">
      <h2 className="text-base font-semibold lg:text-xl truncate max-w-[50vw] lg:max-w-none">
        {household.name}
      </h2>
      <div className="flex items-center gap-2 lg:gap-3 text-sm text-muted-foreground">
        {isEnabled && (
          <button
            type="button"
            onClick={unlock}
            className="flex items-center justify-center rounded-md p-2 min-w-[40px] min-h-[40px] transition-colors hover:bg-muted"
            aria-label={isLocked ? 'Unlock parental lock' : 'Parental lock unlocked'}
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
