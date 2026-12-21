/**
 * POST /api/grocery/kroger/token: the Kroger token server for the iPad app's "Sign in with
 * Kroger" mode. It trades a sign-in code or a refresh token for Kroger tokens and nothing else.
 * The rules live in lib/kroger-broker/broker.ts; see docs/specs/kroger-token-broker.md.
 *
 * The session middleware does not run on this path (see the matcher in src/middleware.ts), and
 * nothing here touches the database.
 */
import { handleTokenRoute, methodNotAllowed } from '@/lib/kroger-broker/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
/** Seconds. Covers the body read deadline (3 s) plus the longest upstream wait (25 s, the refresh). */
export const maxDuration = 30

export async function POST(request: Request): Promise<Response> {
  return handleTokenRoute(request)
}

export async function GET(): Promise<Response> {
  return methodNotAllowed()
}

export async function OPTIONS(): Promise<Response> {
  return methodNotAllowed()
}

export async function PUT(): Promise<Response> {
  return methodNotAllowed()
}

export async function DELETE(): Promise<Response> {
  return methodNotAllowed()
}

export async function PATCH(): Promise<Response> {
  return methodNotAllowed()
}
