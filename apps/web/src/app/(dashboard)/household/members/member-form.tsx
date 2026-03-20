'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ColorPicker } from '@/components/ui/color-picker'
import type { Member } from '@/types/database'
import { addMember, updateMember } from './actions'

export function MemberFormDialog({
  open,
  onOpenChange,
  householdId,
  member,
  isAdmin,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  householdId: string
  member?: Member
  isAdmin: boolean
}) {
  const isEditing = !!member
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [color, setColor] = useState(member?.color || '#3B82F6')
  const [role, setRole] = useState(member?.role || 'member')

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    const formData = new FormData(e.currentTarget)
    formData.set('householdId', householdId)
    formData.set('color', color)
    formData.set('role', role)

    if (isEditing) {
      formData.set('memberId', member.id)
    }

    const action = isEditing ? updateMember : addMember
    const result = await action(formData)

    if (result?.error) {
      setError(result.error)
      setLoading(false)
    } else {
      setLoading(false)
      onOpenChange(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? 'Edit Member' : 'Add Member'}
          </DialogTitle>
          <DialogDescription>
            {isEditing
              ? 'Update member details'
              : 'Add a new member to your household'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="member-name">Name</Label>
            <Input
              id="member-name"
              name="name"
              type="text"
              placeholder="Member name"
              defaultValue={member?.name}
              required
              className="h-12"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="member-email">Email (optional)</Label>
            <Input
              id="member-email"
              name="email"
              type="email"
              placeholder="member@example.com"
              defaultValue={member?.email ?? ''}
              className="h-12"
            />
          </div>

          {isAdmin && (
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={role} onValueChange={(v) => setRole((v ?? 'member') as 'admin' | 'member' | 'child')}>
                <SelectTrigger className="h-12 w-full">
                  <SelectValue placeholder="Select role" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin</SelectItem>
                  <SelectItem value="member">Member</SelectItem>
                  <SelectItem value="child">Child</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-2">
            <Label>Color</Label>
            <ColorPicker value={color} onChange={setColor} />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="submit" className="min-h-[48px]" disabled={loading}>
              {loading
                ? isEditing
                  ? 'Saving...'
                  : 'Adding...'
                : isEditing
                  ? 'Save Changes'
                  : 'Add Member'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
