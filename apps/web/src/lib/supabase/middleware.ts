import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { isE2ETestMode } from '@/lib/e2e-helpers'

export async function updateSession(request: NextRequest) {
  // E2E test mode: skip auth entirely so Playwright tests can access all routes.
  // isE2ETestMode() is inert in production builds -- see lib/e2e-helpers.
  if (isE2ETestMode()) {
    return NextResponse.next({ request })
  }

  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // `/api/cron` is cookie-less by nature: Vercel cron invocations send only an
  // `Authorization: Bearer $CRON_SECRET` header, so the redirect below bounced
  // every invocation to /login and the handlers never ran. Each cron route
  // enforces CRON_SECRET itself with a constant-time compare and fails closed
  // (500 if the secret is unset, 401 if the header is wrong), so that check --
  // not the session cookie -- is the correct gate for these routes.
  const publicPaths = ['/login', '/signup', '/invite', '/auth/callback', '/pair', '/api/devices/pair', '/api/devices/heartbeat']

  // `/api/cron` is matched on a path BOUNDARY, not as a bare prefix. A plain
  // startsWith() would also make a future `/api/cronjobs` or `/api/cronReports`
  // route public by accident -- no such route exists today, which is exactly why
  // this is cheap to tighten now rather than after one is added.
  const pathname = request.nextUrl.pathname
  const isCronPath = pathname === '/api/cron' || pathname.startsWith('/api/cron/')

  const isPublicPath = isCronPath || publicPaths.some(path => pathname.startsWith(path))

  // Check for device token (paired devices can access read-only views)
  const deviceToken = request.cookies.get('skylite-device-token')?.value
  const deviceAllowedPaths = ['/calendar', '/tasks', '/lists']
  const isDeviceAllowedPath = deviceAllowedPaths.some(path =>
    request.nextUrl.pathname.startsWith(path)
  )

  if (!user && !isPublicPath) {
    // Allow paired devices to access certain routes without user auth
    if (deviceToken && isDeviceAllowedPath) {
      // Add device token to request headers for downstream use
      const requestHeaders = new Headers(request.headers)
      requestHeaders.set('x-device-token', deviceToken)
      supabaseResponse = NextResponse.next({
        request: {
          headers: requestHeaders,
        },
      })
      return supabaseResponse
    }

    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  if (user && (request.nextUrl.pathname === '/login' || request.nextUrl.pathname === '/signup')) {
    const url = request.nextUrl.clone()
    url.pathname = '/dashboard'
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}
