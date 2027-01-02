/**
 * POST /api/alexa/skill: the endpoint of the Alexa skill. Amazon signs every request, and one that is not from Amazon is
 * refused before anything is read (src/lib/alexa/server.ts, docs/specs/smart-home.md, 10.5).
 *
 * The session middleware does not run on this path (see the matcher in src/middleware.ts).
 */
import { handleSkillRoute, methodNotAllowed } from '@/lib/alexa/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
/** Seconds. */
export const maxDuration = 15

export async function POST(request: Request): Promise<Response> {
  return handleSkillRoute(request)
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
