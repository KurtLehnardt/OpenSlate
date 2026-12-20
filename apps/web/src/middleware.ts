import { updateSession } from '@/lib/supabase/middleware'
import type { NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - ocr/ (self-hosted OCR engine and language data, public static files)
     * - api/grocery/kroger/token (the iPad app's Kroger token server: no session, no
     *   database; it is called by the native app, which has no cookie, and it enforces its own
     *   rules in lib/kroger-broker/broker.ts)
     */
    '/((?!_next/static|_next/image|favicon.ico|sw\\.js|ocr/.*|manifest\\.json|icons/.*|api/grocery/kroger/token/?$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|json)$).*)',
  ],
}
