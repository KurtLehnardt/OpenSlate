'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Copy, Check, Mail, ExternalLink } from 'lucide-react'
import {
  getOrCreateForwardingAddress,
  toggleEmailForwarding,
} from '@/app/(dashboard)/import/email-actions'
import type { EmailForwarding } from '@/types/database'

interface EmailImport {
  id: string
  original_filename: string | null
  status: string
  created_at: string
  item_count: number
}

interface EmailSettingsProps {
  householdId: string
  isAdmin: boolean
  initialForwarding: EmailForwarding | null
  initialImports: EmailImport[]
}

export function EmailSettings({
  householdId,
  isAdmin,
  initialForwarding,
  initialImports,
}: EmailSettingsProps) {
  const [forwarding, setForwarding] = useState<EmailForwarding | null>(initialForwarding)
  const [imports] = useState<EmailImport[]>(initialImports)
  const [copied, setCopied] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function handleSetup() {
    setError(null)
    startTransition(async () => {
      const result = await getOrCreateForwardingAddress(householdId)
      if (result.error) {
        setError(result.error)
      } else if (result.forwarding) {
        setForwarding(result.forwarding)
      }
    })
  }

  function handleToggle() {
    if (!forwarding) return
    setError(null)
    startTransition(async () => {
      const result = await toggleEmailForwarding(householdId, !forwarding.is_active)
      if (result.error) {
        setError(result.error)
      } else {
        setForwarding({ ...forwarding, is_active: !forwarding.is_active })
      }
    })
  }

  async function handleCopy() {
    if (!forwarding) return
    try {
      await navigator.clipboard.writeText(forwarding.forwarding_address)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback for older browsers
      const textArea = document.createElement('textarea')
      textArea.value = forwarding.forwarding_address
      document.body.appendChild(textArea)
      textArea.select()
      document.execCommand('copy')
      document.body.removeChild(textArea)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  function formatDate(dateStr: string) {
    return new Date(dateStr).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  }

  function statusBadge(status: string) {
    switch (status) {
      case 'ready':
        return <Badge variant="default">Ready for review</Badge>
      case 'completed':
        return <Badge variant="secondary">Completed</Badge>
      case 'processing':
        return <Badge variant="outline">Processing</Badge>
      case 'failed':
        return <Badge variant="destructive">Failed</Badge>
      default:
        return <Badge variant="outline">{status}</Badge>
    }
  }

  return (
    <div className="space-y-6">
      {/* Forwarding Address Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            Forwarding Address
          </CardTitle>
          <CardDescription>
            Forward emails to this address and Sidekick will extract events, tasks, and lists
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <div className="rounded-md bg-destructive/15 p-3 text-sm text-destructive">
              {error}
            </div>
          )}

          {!forwarding ? (
            <Button onClick={handleSetup} disabled={isPending}>
              {isPending ? 'Setting up...' : 'Set Up Email Forwarding'}
            </Button>
          ) : (
            <>
              {/* Address display */}
              <div className="flex items-center gap-2">
                <div className="flex-1 rounded-lg border bg-muted/50 px-4 py-3 font-mono text-sm">
                  {forwarding.forwarding_address}
                </div>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={handleCopy}
                  title="Copy address"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-green-500" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </Button>
              </div>

              {/* Status indicator and toggle */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div
                    className={`h-2 w-2 rounded-full ${
                      forwarding.is_active ? 'bg-green-500' : 'bg-muted-foreground'
                    }`}
                  />
                  <span className="text-sm text-muted-foreground">
                    {forwarding.is_active ? 'Active' : 'Inactive'}
                  </span>
                </div>
                {isAdmin && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleToggle}
                    disabled={isPending}
                  >
                    {forwarding.is_active ? 'Disable' : 'Enable'}
                  </Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Instructions Card */}
      <Card>
        <CardHeader>
          <CardTitle>How it works</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
            <li>Copy the forwarding address above</li>
            <li>
              Set up email forwarding in your email provider (Gmail, Outlook, etc.) to
              forward relevant emails to this address
            </li>
            <li>
              When an email arrives, Sidekick automatically extracts events, tasks, and
              list items
            </li>
            <li>Review extracted items and accept or discard them from the import page</li>
          </ol>
          <p className="mt-4 text-xs text-muted-foreground">
            Tip: You can also manually forward individual emails to this address instead of
            setting up automatic forwarding.
          </p>
        </CardContent>
      </Card>

      {/* Email Import History */}
      <Card>
        <CardHeader>
          <CardTitle>Email Import History</CardTitle>
          <CardDescription>Recent emails processed by Sidekick</CardDescription>
        </CardHeader>
        <CardContent>
          {imports.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No email imports yet. Forward an email to get started.
            </p>
          ) : (
            <div className="space-y-3">
              {imports.map((imp) => (
                <div
                  key={imp.id}
                  className="flex items-center justify-between rounded-lg border p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {imp.original_filename || 'Email import'}
                    </p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{formatDate(imp.created_at)}</span>
                      <span>&middot;</span>
                      <span>
                        {imp.item_count} {imp.item_count === 1 ? 'item' : 'items'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {statusBadge(imp.status)}
                    {(imp.status === 'ready' || imp.status === 'completed') && (
                      <a href={`/import/${imp.id}`}>
                        <Button variant="ghost" size="icon" title="Review import">
                          <ExternalLink className="h-4 w-4" />
                        </Button>
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
