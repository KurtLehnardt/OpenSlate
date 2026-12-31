/**
 * POST /api/alexa/device: the OpenSlate app of the family that is connected to Alexa. It proves itself with the
 * token that it got for a code from Alexa (src/lib/alexa/server.ts, docs/specs/smart-home.md, 10.5).
 *
 * The session middleware does not run on this path (see the matcher in src/middleware.ts).
 */
import { handleDeviceRoute, methodNotAllowed } from '@/lib/alexa/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
/** Seconds. */
export const maxDuration = 15

export async function POST(request: Request): Promise<Response> {
  return handleDeviceRoute(request)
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
