import { NextResponse } from 'next/server'
import { pairDevice } from '@/app/(dashboard)/devices/actions'

export async function POST(request: Request) {
  try {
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
      const status = result.error.includes('Too many') ? 429 : 400
      return NextResponse.json({ error: result.error }, { status })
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
