'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Member } from '@/types/database'
import { MemberFormDialog } from '../member-form'

export function MemberProfile({
  member,
  currentMember,
  householdId,
}: {
  member: Member
  currentMember: Member
  householdId: string
}) {
  const [showEdit, setShowEdit] = useState(false)
  const isAdmin = currentMember.role === 'admin'

  const initials = member.name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

  function getRoleBadgeVariant(role: string) {
    switch (role) {
      case 'admin':
        return 'default' as const
      case 'child':
        return 'secondary' as const
      default:
        return 'outline' as const
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/household/members">
          <Button variant="ghost" size="icon" className="min-h-[48px] min-w-[48px]">
            <ArrowLeft className="size-5" />
          </Button>
        </Link>
        <h1 className="text-2xl font-bold lg:text-3xl">Member Profile</h1>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Profile</CardTitle>
            {(isAdmin || currentMember.id === member.id) && (
              <Button
                variant="outline"
                onClick={() => setShowEdit(true)}
                className="min-h-[48px]"
              >
                <Pencil className="size-4 mr-2" />
                Edit
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
            <div
              className="size-24 rounded-full flex items-center justify-center text-white font-bold text-2xl shrink-0"
              style={{ backgroundColor: member.color }}
            >
              {initials}
            </div>
            <div className="space-y-3 text-center sm:text-left">
              <div>
                <h2 className="text-xl font-semibold">{member.name}</h2>
                <div className="flex items-center gap-2 mt-1 justify-center sm:justify-start">
                  <Badge variant={getRoleBadgeVariant(member.role)}>
                    {member.role}
                  </Badge>
                </div>
              </div>
              {member.email && (
                <div>
                  <p className="text-sm text-muted-foreground">Email</p>
                  <p className="text-sm">{member.email}</p>
                </div>
              )}
              <div>
                <p className="text-sm text-muted-foreground">Color</p>
                <div className="flex items-center gap-2 mt-1">
                  <div
                    className="size-6 rounded-full border"
                    style={{ backgroundColor: member.color }}
                  />
                  <span className="text-sm font-mono">{member.color}</span>
                </div>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Joined</p>
                <p className="text-sm">
                  {new Date(member.created_at).toLocaleDateString()}
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <MemberFormDialog
        open={showEdit}
        onOpenChange={setShowEdit}
        householdId={householdId}
        member={member}
        isAdmin={isAdmin}
      />
    </div>
  )
}
