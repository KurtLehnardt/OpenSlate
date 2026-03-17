import { NextRequest, NextResponse } from 'next/server'
import { getWeatherData } from '@/lib/weather'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const location = searchParams.get('location')

  if (!location) {
    return NextResponse.json({ error: 'location query parameter is required' }, { status: 400 })
  }

  try {
    const data = await getWeatherData(location)
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800',
      },
    })
  } catch (error) {
    console.error('Weather API route error:', error)
    return NextResponse.json({ error: 'Failed to fetch weather data' }, { status: 500 })
  }
}
