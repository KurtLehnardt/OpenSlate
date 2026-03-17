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
      return NextResponse.json({ error: result.error }, { status: 400 })
    }

    return NextResponse.json({
      deviceToken: result.deviceToken,
      householdId: result.householdId,
    })
  } catch {
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
