'use client'

import { useState, useEffect } from 'react'
import { ShoppingCart, ExternalLink, Loader2, CheckCircle2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  getInstacartConnection,
  disconnectInstacart,
} from '@/app/(dashboard)/lists/instacart-actions'
import { getInstacartAuthUrl } from '@/lib/instacart'
import type { InstacartConnection } from '@/types/database'

interface InstacartConnectionCardProps {
  householdId: string
}

export function InstacartConnectionCard({ householdId }: InstacartConnectionCardProps) {
  const [connection, setConnection] = useState<InstacartConnection | null>(null)
  const [loading, setLoading] = useState(true)
  const [disconnecting, setDisconnecting] = useState(false)

  useEffect(() => {
    async function load() {
      setLoading(true)
      try {
        const result = await getInstacartConnection(householdId)
        setConnection(result.connection)
      } catch {
        // Connection check failed — treat as not connected
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [householdId])

  async function handleConnect() {
    // TODO: Replace with real OAuth flow once Instacart partnership is active.
    // For now, generate a mock connection via the stub.
    const state = crypto.randomUUID()
    const redirectUri = `${window.location.origin}/api/instacart/callback`
    const authUrl = getInstacartAuthUrl(redirectUri, state)

    // In production, redirect to authUrl:
    // window.location.href = authUrl
    toast.info(
      'Instacart Connect requires a partnership agreement. OAuth URL generated for reference.',
      { duration: 5000 }
    )
    console.log('[Instacart] OAuth URL:', authUrl)
  }

  async function handleDisconnect() {
    setDisconnecting(true)
    try {
      const result = await disconnectInstacart(householdId)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Instacart disconnected.')
        setConnection(null)
      }
    } catch {
      toast.error('Failed to disconnect.')
    } finally {
      setDisconnecting(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShoppingCart className="size-5 text-orange-600" />
          Instacart
        </CardTitle>
        <CardDescription>
          Connect to Instacart to send grocery lists and meal plan ingredients for delivery.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <span className="text-sm">Checking connection...</span>
          </div>
        ) : connection ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm">
              <CheckCircle2 className="size-4 text-green-600" />
              <span>Connected to Instacart</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Connected on{' '}
              {new Date(connection.created_at).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </p>
            <Button
              variant="outline"
              className="min-h-[48px]"
              onClick={handleDisconnect}
              disabled={disconnecting}
            >
              {disconnecting ? (
                <>
                  <Loader2 className="size-4 animate-spin mr-2" />
                  Disconnecting...
                </>
              ) : (
                'Disconnect'
              )}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <XCircle className="size-4" />
              <span>Not connected</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Instacart Connect requires a partnership agreement. The integration framework
              is ready and will be activated once API access is granted.
            </p>
            <Button
              className="min-h-[48px] gap-2 bg-[#43B02A] hover:bg-[#3a9a24] text-white"
              onClick={handleConnect}
            >
              <ExternalLink className="size-4" />
              Connect Instacart
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
