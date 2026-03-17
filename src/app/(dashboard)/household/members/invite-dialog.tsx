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
import { inviteMember } from './actions'

export function InviteDialog({
  open,
  onOpenChange,
  householdId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  householdId: string
}) {
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [inviteUrl, setInviteUrl] = useState<string | null>(null)
  const [role, setRole] = useState('member')

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setInviteUrl(null)

    const formData = new FormData(e.currentTarget)
    formData.set('householdId', householdId)
    formData.set('role', role)

    const result = await inviteMember(formData)

    if (result?.error) {
      setError(result.error)
    } else if (result?.inviteUrl) {
      setInviteUrl(result.inviteUrl)
    }
    setLoading(false)
  }

  function handleClose(open: boolean) {
    if (!open) {
      setError(null)
      setInviteUrl(null)
    }
    onOpenChange(open)
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite by Email</DialogTitle>
          <DialogDescription>
            Send an invite link to add someone to your household
          </DialogDescription>
        </DialogHeader>

        {inviteUrl ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Share this link with the person you want to invite:
            </p>
            <div className="flex gap-2">
              <Input
                readOnly
                value={inviteUrl}
                className="h-12 text-xs"
                onClick={(e) => (e.target as HTMLInputElement).select()}
              />
              <Button
                type="button"
                variant="outline"
                className="min-h-[48px] shrink-0"
                onClick={() => {
                  navigator.clipboard.writeText(inviteUrl)
                }}
              >
                Copy
              </Button>
            </div>
            <DialogFooter>
              <Button
                type="button"
                onClick={() => handleClose(false)}
                className="min-h-[48px]"
              >
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="invite-email">Email</Label>
              <Input
                id="invite-email"
                name="email"
                type="email"
                placeholder="person@example.com"
                required
                className="h-12"
              />
            </div>

            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={role} onValueChange={(v) => setRole(v ?? 'member')}>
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

            {error && <p className="text-sm text-destructive">{error}</p>}

            <DialogFooter>
              <Button type="submit" className="min-h-[48px]" disabled={loading}>
                {loading ? 'Sending...' : 'Create Invite'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
