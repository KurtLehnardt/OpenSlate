'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Pencil, Trash2, UserPlus, Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { Member } from '@/types/database'
import { MemberFormDialog } from './member-form'
import { InviteDialog } from './invite-dialog'
import { removeMember } from './actions'

export function MemberList({
  members,
  currentMember,
  householdId,
}: {
  members: Member[]
  currentMember: Member
  householdId: string
}) {
  const [editMember, setEditMember] = useState<Member | null>(null)
  const [showAddDialog, setShowAddDialog] = useState(false)
  const [showInviteDialog, setShowInviteDialog] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)

  const isAdmin = currentMember.role === 'admin'

  async function handleRemove(memberId: string) {
    if (!confirm('Are you sure you want to remove this member?')) return
    setRemoving(memberId)
    const result = await removeMember(memberId)
    if (result?.error) {
      alert(result.error)
    }
    setRemoving(null)
  }

  function getInitials(name: string) {
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2)
  }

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
    <>
      {isAdmin && (
        <div className="flex flex-wrap gap-3">
          <Button
            onClick={() => setShowAddDialog(true)}
            className="min-h-[48px]"
          >
            <UserPlus className="size-4 mr-2" />
            Add Member
          </Button>
          <Button
            variant="outline"
            onClick={() => setShowInviteDialog(true)}
            className="min-h-[48px]"
          >
            <Mail className="size-4 mr-2" />
            Invite by Email
          </Button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {members.map((member) => (
          <Link key={member.id} href={`/household/members/${member.id}`}>
            <Card className="hover:ring-2 hover:ring-primary/20 transition-all">
              <CardContent className="flex items-center gap-4 min-h-[72px]">
                <div
                  className="size-12 rounded-full flex items-center justify-center text-white font-semibold text-sm shrink-0"
                  style={{ backgroundColor: member.color }}
                >
                  {getInitials(member.name)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium truncate">{member.name}</p>
                    <Badge variant={getRoleBadgeVariant(member.role)}>
                      {member.role}
                    </Badge>
                  </div>
                  {member.email && (
                    <p className="text-sm text-muted-foreground truncate">
                      {member.email}
                    </p>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.preventDefault()
                        setEditMember(member)
                      }}
                      aria-label="Edit member"
                    >
                      <Pencil className="size-4" />
                    </Button>
                    {member.id !== currentMember.id && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={(e) => {
                          e.preventDefault()
                          handleRemove(member.id)
                        }}
                        disabled={removing === member.id}
                        aria-label="Remove member"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <MemberFormDialog
        open={showAddDialog}
        onOpenChange={setShowAddDialog}
        householdId={householdId}
        isAdmin={isAdmin}
      />

      {editMember && (
        <MemberFormDialog
          open={!!editMember}
          onOpenChange={(open) => {
            if (!open) setEditMember(null)
          }}
          householdId={householdId}
          member={editMember}
          isAdmin={isAdmin}
        />
      )}

      <InviteDialog
        open={showInviteDialog}
        onOpenChange={setShowInviteDialog}
        householdId={householdId}
      />
    </>
  )
}
