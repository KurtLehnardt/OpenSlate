'use client'

import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Monitor, Smartphone, Tablet, Laptop, Unlink, Copy, Check } from 'lucide-react'
import { generatePairingCode, unlinkDevice } from '@/app/(dashboard)/devices/actions'
import type { DeviceListItem } from '@/lib/device-list'

function getDeviceIcon(type: string | null) {
  switch (type) {
    case 'wall_display':
      return Monitor
    case 'mobile':
      return Smartphone
    case 'tablet':
      return Tablet
    case 'desktop':
      return Laptop
    default:
      return Monitor
  }
}

function formatLastSeen(lastSeen: string | null): string {
  if (!lastSeen) return 'Never'
  const diff = Date.now() - new Date(lastSeen).getTime()
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

function isOnline(lastSeen: string | null): boolean {
  if (!lastSeen) return false
  const diff = Date.now() - new Date(lastSeen).getTime()
  return diff < 10 * 60 * 1000 // 10 minutes
}

function PairingCodeDisplay({
  code,
  expiresAt,
  onExpired,
}: {
  code: string
  expiresAt: string
  onExpired: () => void
}) {
  const [timeLeft, setTimeLeft] = useState(0)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    function updateTimer() {
      const remaining = Math.max(
        0,
        Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)
      )
      setTimeLeft(remaining)
      if (remaining <= 0) {
        onExpired()
      }
    }
    updateTimer()
    const interval = setInterval(updateTimer, 1000)
    return () => clearInterval(interval)
  }, [expiresAt, onExpired])

  const minutes = Math.floor(timeLeft / 60)
  const seconds = timeLeft % 60

  async function handleCopy() {
    try {
      const pairingUrl = `${window.location.origin}/pair?code=${code}`
      await navigator.clipboard.writeText(pairingUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback: just copy the code
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div className="text-center space-y-4 py-4">
      <p className="text-sm text-muted-foreground">
        Enter this code on the device you want to pair:
      </p>
      <div className="font-mono text-5xl font-bold tracking-[0.3em] select-all">
        {code}
      </div>
      <div className="text-sm text-muted-foreground">
        Expires in{' '}
        <span className="font-mono font-medium">
          {minutes}:{seconds.toString().padStart(2, '0')}
        </span>
      </div>
      <Button variant="outline" size="sm" onClick={handleCopy}>
        {copied ? (
          <>
            <Check className="size-4 mr-2" /> Copied link
          </>
        ) : (
          <>
            <Copy className="size-4 mr-2" /> Copy pairing link
          </>
        )}
      </Button>
    </div>
  )
}

export function DeviceManagement({
  householdId,
  devices: initialDevices,
  isAdmin,
}: {
  householdId: string
  devices: DeviceListItem[]
  isAdmin: boolean
}) {
  const [devices, setDevices] = useState(initialDevices)
  const [pairingCode, setPairingCode] = useState<string | null>(null)
  const [pairingExpiresAt, setPairingExpiresAt] = useState<string | null>(null)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null)

  const handleExpired = useCallback(() => {
    setPairingCode(null)
    setPairingExpiresAt(null)
  }, [])

  async function handleGenerateCode() {
    setGenerating(true)
    setError(null)
    const result = await generatePairingCode(householdId)
    if (result.error) {
      setError(result.error)
    } else if (result.code && result.expiresAt) {
      setPairingCode(result.code)
      setPairingExpiresAt(result.expiresAt)
    }
    setGenerating(false)
  }

  async function handleUnlink(deviceId: string) {
    setUnlinkingId(deviceId)
    const result = await unlinkDevice(deviceId)
    if (result.error) {
      setError(result.error)
    } else {
      setDevices((prev) => prev.filter((d) => d.id !== deviceId))
    }
    setUnlinkingId(null)
  }

  return (
    <div className="space-y-6 max-w-2xl">
      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle>Pair a New Device</CardTitle>
            <CardDescription>
              Generate a pairing code to connect a wall display, tablet, or other device
              to your household.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {error && (
              <p className="text-sm text-destructive mb-4">{error}</p>
            )}
            {pairingCode && pairingExpiresAt ? (
              <PairingCodeDisplay
                code={pairingCode}
                expiresAt={pairingExpiresAt}
                onExpired={handleExpired}
              />
            ) : (
              <Button
                onClick={handleGenerateCode}
                disabled={generating}
                className="min-h-[48px]"
              >
                {generating ? 'Generating...' : 'Generate Pairing Code'}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Linked Devices</CardTitle>
          <CardDescription>
            {devices.length === 0
              ? 'No devices linked yet.'
              : `${devices.length} device${devices.length !== 1 ? 's' : ''} linked`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {devices.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">
              Pair a device to see it listed here.
            </p>
          ) : (
            <div className="space-y-3">
              {devices.map((device) => {
                const Icon = getDeviceIcon(device.device_type)
                const online = isOnline(device.last_seen_at)
                return (
                  <div
                    key={device.id}
                    className="flex items-center gap-4 p-3 rounded-lg border"
                  >
                    <Icon className="size-8 text-muted-foreground shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-medium truncate">
                          {device.device_name}
                        </p>
                        <div
                          className={`size-2 rounded-full shrink-0 ${
                            device.is_active
                              ? online
                                ? 'bg-green-500'
                                : 'bg-yellow-500'
                              : 'bg-muted-foreground'
                          }`}
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {device.device_type?.replace('_', ' ') ?? 'Unknown type'}
                        {' · '}
                        {device.is_active
                          ? `Last seen ${formatLastSeen(device.last_seen_at)}`
                          : 'Unlinked'}
                      </p>
                    </div>
                    {isAdmin && device.is_active && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleUnlink(device.id)}
                        disabled={unlinkingId === device.id}
                        aria-label="Unlink device"
                      >
                        <Unlink className="size-4" />
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
