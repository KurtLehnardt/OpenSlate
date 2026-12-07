'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CalendarDays, CheckSquare, Star, List, UtensilsCrossed, ImageIcon, FileUp, Users, Settings, Bell, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useHousehold } from '@/lib/hooks/use-household'
import { usePermissions } from '@/lib/hooks/use-permissions'
import { HouseholdSwitcher } from '@/components/nav/household-switcher'
import { logout } from '@/app/(auth)/actions'

const navItems = [
  { href: '/calendar', label: 'Calendar', icon: CalendarDays },
  { href: '/tasks', label: 'Tasks', icon: CheckSquare },
  { href: '/rewards', label: 'Rewards', icon: Star },
  { href: '/lists', label: 'Lists', icon: List },
  { href: '/meals', label: 'Meals', icon: UtensilsCrossed },
  { href: '/photos', label: 'Photos', icon: ImageIcon },
  { href: '/import', label: 'Import', icon: FileUp },
  { href: '/household/members', label: 'Household', icon: Users },
  { href: '/household/notifications', label: 'Notifications', icon: Bell },
  { href: '/household/settings', label: 'Settings', icon: Settings },
]

export function Sidebar() {
  const pathname = usePathname()
  const { household, currentMember, allHouseholds } = useHousehold()
  const { can } = usePermissions()

  const initials = currentMember.name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

  return (
    <aside className="hidden lg:flex flex-col w-64 border-r bg-sidebar text-sidebar-foreground h-screen sticky top-0">
      <div className="px-4 py-2.5 border-b flex flex-col justify-center min-h-[49px]">
        {allHouseholds.length > 1 ? (
          <HouseholdSwitcher
            households={allHouseholds}
            currentHouseholdId={household.id}
          />
        ) : (
          <h1 className="text-lg font-bold">{household.name}</h1>
        )}
        <p className="text-xs text-muted-foreground">OpenSlate Calendar</p>
      </div>

      <nav className="flex-1 p-2 space-y-1">
        {navItems.filter((item) => {
          if (item.href === '/household/settings' && !can('manage_settings')) return false
          return true
        }).map((item) => {
          const isActive =
            pathname === item.href || pathname.startsWith(item.href + '/')
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium transition-colors min-h-[48px] ${
                isActive
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                  : 'hover:bg-sidebar-accent/50'
              }`}
            >
              <item.icon className="size-5" />
              {item.label}
            </Link>
          )
        })}
      </nav>

      <div className="border-t p-4">
        <div className="flex items-center gap-3">
          <div
            className="size-10 rounded-full flex items-center justify-center text-white font-semibold text-sm shrink-0"
            style={{ backgroundColor: currentMember.color }}
          >
            {initials}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{currentMember.name}</p>
            <p className="text-xs text-muted-foreground truncate">
              {currentMember.role}
            </p>
          </div>
          <form action={logout}>
            <Button variant="ghost" size="icon" type="submit" aria-label="Logout">
              <LogOut className="size-4" />
            </Button>
          </form>
        </div>
      </div>
    </aside>
  )
}
