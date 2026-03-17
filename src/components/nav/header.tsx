'use client'

import { useHousehold } from '@/lib/hooks/use-household'
import { ConnectionStatus } from '@/components/ui/connection-status'
import { WeatherWidget } from '@/components/weather/weather-widget'

export function Header() {
  const { household } = useHousehold()

  return (
    <header className="flex items-center justify-between px-4 py-3 border-b bg-background lg:px-6">
      <h2 className="text-lg font-semibold lg:text-xl">{household.name}</h2>
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <ConnectionStatus />
        <WeatherWidget location={household.location_zip || household.location_name} />
      </div>
    </header>
  )
}
