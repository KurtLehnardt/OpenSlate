import { NextResponse } from 'next/server'
import { updateDeviceHeartbeat } from '@/app/(dashboard)/devices/actions'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { deviceToken } = body

    if (!deviceToken || typeof deviceToken !== 'string') {
      return NextResponse.json(
        { error: 'Device token is required' },
        { status: 400 }
      )
    }

    const result = await updateDeviceHeartbeat(deviceToken)

    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 404 })
    }

    return NextResponse.json({ settings: result.settings })
  } catch {
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
