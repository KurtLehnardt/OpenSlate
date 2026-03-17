'use client'

import { useHousehold } from '@/lib/hooks/use-household'
import { ConnectionStatus } from '@/components/ui/connection-status'

export function Header() {
  const { household } = useHousehold()

  return (
    <header className="flex items-center justify-between px-4 py-3 border-b bg-background lg:px-6">
      <h2 className="text-lg font-semibold lg:text-xl">{household.name}</h2>
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <ConnectionStatus />
        <span aria-label="Weather placeholder">&#9728;&#65039; --&deg;</span>
      </div>
    </header>
  )
}
