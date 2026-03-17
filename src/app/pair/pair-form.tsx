'use client'

import { useState, useEffect } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Monitor } from 'lucide-react'

const DEVICE_TYPES = [
  { value: 'wall_display', label: 'Wall Display' },
  { value: 'tablet', label: 'Tablet' },
  { value: 'mobile', label: 'Mobile' },
  { value: 'desktop', label: 'Desktop' },
]

export function PairForm() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const [code, setCode] = useState('')
  const [deviceName, setDeviceName] = useState('')
  const [deviceType, setDeviceType] = useState('wall_display')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  useEffect(() => {
    const prefilledCode = searchParams.get('code')
    if (prefilledCode) {
      setCode(prefilledCode.toUpperCase().slice(0, 6))
    }
  }, [searchParams])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      const res = await fetch('/api/devices/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: code.toUpperCase(),
          deviceName: deviceName || 'Wall Display',
          deviceType,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Failed to pair device')
        setLoading(false)
        return
      }

      // Store the device token in localStorage
      localStorage.setItem('skylite-device-token', data.deviceToken)
      localStorage.setItem('skylite-device-household', data.householdId)

      // Also set a cookie for middleware to pick up
      document.cookie = `skylite-device-token=${data.deviceToken}; path=/; max-age=${365 * 24 * 60 * 60}; samesite=lax`

      setSuccess(true)
      setTimeout(() => {
        router.push('/calendar')
      }, 1500)
    } catch {
      setError('Network error. Please try again.')
      setLoading(false)
    }
  }

  if (success) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6 text-center space-y-4">
            <div className="size-16 mx-auto rounded-full bg-green-100 flex items-center justify-center">
              <Monitor className="size-8 text-green-600" />
            </div>
            <h2 className="text-xl font-bold">Device Paired!</h2>
            <p className="text-muted-foreground">
              Redirecting to calendar...
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="size-16 mx-auto mb-2 rounded-full bg-primary/10 flex items-center justify-center">
            <Monitor className="size-8 text-primary" />
          </div>
          <CardTitle className="text-2xl">Pair This Device</CardTitle>
          <CardDescription>
            Enter the 6-character code shown on your Skylite dashboard.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Input
                type="text"
                placeholder="ABC123"
                value={code}
                onChange={(e) =>
                  setCode(
                    e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, '')
                      .slice(0, 6)
                  )
                }
                className="h-16 text-center text-3xl font-mono tracking-[0.4em] uppercase"
                maxLength={6}
                autoFocus
                required
              />
            </div>

            <div className="space-y-2">
              <Input
                type="text"
                placeholder="Device name (e.g. Kitchen Display)"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                className="h-12"
              />
            </div>

            <div className="space-y-2">
              <Select value={deviceType} onValueChange={(v) => setDeviceType(v ?? 'wall_display')}>
                <SelectTrigger className="h-12 w-full">
                  <SelectValue placeholder="Device type" />
                </SelectTrigger>
                <SelectContent>
                  {DEVICE_TYPES.map((dt) => (
                    <SelectItem key={dt.value} value={dt.value}>
                      {dt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <Button
              type="submit"
              className="w-full min-h-[56px] text-lg"
              disabled={loading || code.length !== 6}
            >
              {loading ? 'Pairing...' : 'Pair Device'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
