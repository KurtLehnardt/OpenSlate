import { NextResponse } from 'next/server'
import { pairDevice } from '@/app/(dashboard)/devices/actions'

const rateLimitMap = new Map<string, { count: number; resetAt: number }>()

function checkRateLimit(ip: string): boolean {
  const now = Date.now()
  const entry = rateLimitMap.get(ip)
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + 60_000 })
    return true
  }
  entry.count++
  return entry.count <= 10
}

export async function POST(request: Request) {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'

    if (!checkRateLimit(ip)) {
      return NextResponse.json(
        { error: 'Too many pairing attempts. Please try again later.' },
        { status: 429 }
      )
    }

    const body = await request.json()
    const { code, deviceName, deviceType } = body

    if (!code || typeof code !== 'string') {
      return NextResponse.json(
        { error: 'Pairing code is required' },
        { status: 400 }
      )
    }

    const result = await pairDevice(
      code,
      deviceName || 'Unknown Device',
      deviceType || 'wall_display'
    )

    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }

    const response = NextResponse.json({
      success: true,
      householdId: result.householdId,
    })

    response.cookies.set('skylite-device-token', result.deviceToken!, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 365 * 24 * 60 * 60,
    })

    return response
  } catch {
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
