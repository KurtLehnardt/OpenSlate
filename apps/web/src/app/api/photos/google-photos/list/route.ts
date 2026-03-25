import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getActivePhotosToken, createPickerSession, pollPickerSession, getPickerMediaItems } from '@/lib/google-photos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const householdId = searchParams.get('householdId')
  const mode = searchParams.get('mode') || 'create-session'
  const sessionId = searchParams.get('sessionId') || undefined

  if (!householdId) {
    return NextResponse.json({ error: 'householdId is required' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('id')
    .eq('user_id', user.id)
    .eq('household_id', householdId)
    .single()

  if (!member) {
    return NextResponse.json({ error: 'Member not found' }, { status: 404 })
  }

  const token = await getActivePhotosToken(member.id)
  if (!token) {
    return NextResponse.json({ error: 'Google Photos not connected' }, { status: 401 })
  }

  try {
    if (mode === 'create-session') {
      const session = await createPickerSession(token)
      return NextResponse.json({
        sessionId: session.id,
        pickerUri: session.pickerUri,
        expireTime: session.expireTime,
      })
    } else if (mode === 'poll') {
      if (!sessionId) {
        return NextResponse.json({ error: 'sessionId is required for poll mode' }, { status: 400 })
      }
      const session = await pollPickerSession(token, sessionId)
      console.log('[Photos Picker] Poll result:', JSON.stringify(session))
      return NextResponse.json({
        sessionId: session.id,
        mediaItemsSet: session.mediaItemsSet,
      })
    } else if (mode === 'items') {
      if (!sessionId) {
        return NextResponse.json({ error: 'sessionId is required for items mode' }, { status: 400 })
      }
      const data = await getPickerMediaItems(token, sessionId)
      console.log('[Picker Items] Response:', JSON.stringify(data).slice(0, 500))
      return NextResponse.json(data)
    } else {
      return NextResponse.json({ error: `Unknown mode: ${mode}` }, { status: 400 })
    }
  } catch (err) {
    console.error('Google Photos Picker API error:', err)
    return NextResponse.json({ error: 'Failed to communicate with Google Photos Picker' }, { status: 500 })
  }
}
