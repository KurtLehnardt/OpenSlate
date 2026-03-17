import Link from 'next/link'
import { CalendarDays, CheckSquare, List } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { Card, CardContent } from '@/components/ui/card'

export default async function DashboardPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: member } = await supabase
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  let householdName = 'your household'
  if (member) {
    const { data: household } = await supabase
      .from('households')
      .select('name')
      .eq('id', member.household_id)
      .single()
    if (household) householdName = household.name
  }

  const quickLinks = [
    { href: '/dashboard', label: 'Calendar', icon: CalendarDays, description: 'View your schedule' },
    { href: '/dashboard/tasks', label: 'Tasks', icon: CheckSquare, description: 'Manage household tasks' },
    { href: '/dashboard/lists', label: 'Lists', icon: List, description: 'Shopping & to-do lists' },
  ]

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold lg:text-3xl">Welcome to Skylite!</h1>
        <p className="text-muted-foreground mt-1">{householdName}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {quickLinks.map((link) => (
          <Link key={link.href} href={link.href}>
            <Card className="hover:ring-2 hover:ring-primary/20 transition-all cursor-pointer">
              <CardContent className="flex items-center gap-4">
                <div className="size-12 rounded-lg bg-primary/10 flex items-center justify-center">
                  <link.icon className="size-6 text-primary" />
                </div>
                <div>
                  <p className="font-medium">{link.label}</p>
                  <p className="text-sm text-muted-foreground">{link.description}</p>
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
