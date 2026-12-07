'use client'

import { useState, useEffect, use } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/client'
import { acceptInvite as acceptInviteAction } from './actions'

export function InviteForm({
  searchParamsPromise,
}: {
  searchParamsPromise: Promise<{ token?: string; household?: string }>
}) {
  const searchParams = use(searchParamsPromise)
  const token = searchParams.token
  const householdId = searchParams.household
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const router = useRouter()
  const supabase = createClient()

  useEffect(() => {
    async function checkAuth() {
      const { data: { user } } = await supabase.auth.getUser()
      setIsAuthenticated(!!user)
    }
    checkAuth()
  }, [supabase])

  async function handleAcceptInvite() {
    if (!token || !householdId) {
      setError('Invalid invite link')
      return
    }

    setLoading(true)
    setError(null)

    try {
      const result = await acceptInviteAction(token, householdId)

      if (result.error) {
        setError(result.error)
        setLoading(false)
        return
      }

      router.push('/dashboard')
    } catch {
      setError('Something went wrong')
      setLoading(false)
    }
  }

  if (!token || !householdId) {
    return (
      <Card>
        <CardContent className="pt-6">
          <p className="text-center text-destructive">Invalid invite link</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-2xl font-bold">You&apos;re Invited!</CardTitle>
        <CardDescription>Join a family on OpenSlate</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isAuthenticated ? (
          <>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button onClick={handleAcceptInvite} className="w-full h-12" disabled={loading}>
              {loading ? 'Joining...' : 'Accept Invite & Join Family'}
            </Button>
          </>
        ) : (
          <div className="text-center space-y-4">
            <p className="text-sm text-muted-foreground">
              Create an account or sign in to accept this invite.
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1 h-12"
                onClick={() => router.push(`/signup?next=/invite/accept?token=${token}&household=${householdId}`)}
              >
                Sign Up
              </Button>
              <Button
                className="flex-1 h-12"
                onClick={() => router.push(`/login?next=/invite/accept?token=${token}&household=${householdId}`)}
              >
                Sign In
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
