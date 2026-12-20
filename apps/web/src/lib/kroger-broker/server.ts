/**
 * The token route's server wiring: the real fetch, clock, environment and logger, and the
 * conversion between a web Request/Response and the framework-free handler in broker.ts.
 *
 * The broker reads its own variables, KROGER_BROKER_CLIENT_ID and KROGER_BROKER_CLIENT_SECRET, and
 * never the web app's KROGER_CLIENT_ID and KROGER_CLIENT_SECRET. The broker makes its Kroger app's
 * refresh tokens redeemable without the secret, so it must not hold the credentials of the web
 * app's confidential client, and it must stay off (503) wherever only the web app's are set.
 *
 * On a Vercel deployment that is not Production (Preview or Development) the broker is off (503)
 * whatever is set, so a variable scoped to the wrong environment cannot open a token server at a
 * preview address.
 */
import 'server-only'
import {
  MAX_BODY_BYTES,
  type BodyProblem,
  clientKeyFrom,
  createBrokerLimiter,
  handleTokenRequest,
  readBodyLimited,
  type BrokerDeps,
  type BrokerLogLine,
  type BrokerResponse,
  type UpstreamFetch,
} from './broker'

/**
 * How long the body may take to arrive. Together with the longest upstream wait (25 s for the
 * refresh) it stays under the route's maxDuration (30 s).
 */
export const BODY_READ_DEADLINE_MS = 3_000

/** One limiter per server instance (see lib/rate-limit.ts for what that means on Vercel). */
const limiter = createBrokerLimiter()

const upstreamFetch: UpstreamFetch = (url, init) => fetch(url, { ...init, cache: 'no-store' })

/** The log line is already only fixed words and numbers; it is written as one JSON line. */
function log(line: BrokerLogLine): void {
  console.info(JSON.stringify(line))
}

/** A variable's value with surrounding whitespace removed, or undefined when it is unset, empty or only whitespace. */
function envValue(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

/** True when the server runs on Vercel (Vercel sets VERCEL=1 at build and run time). */
function onVercel(): boolean {
  return envValue('VERCEL') === '1'
}

/**
 * The broker's credentials. None (so the route answers 503) on a Vercel deployment whose VERCEL_ENV
 * is not 'production', including one where VERCEL_ENV is unset or empty.
 */
export function brokerEnv(): BrokerDeps['env'] {
  if (onVercel() && envValue('VERCEL_ENV') !== 'production') return {}
  return { clientId: envValue('KROGER_BROKER_CLIENT_ID'), clientSecret: envValue('KROGER_BROKER_CLIENT_SECRET') }
}

function deps(): BrokerDeps {
  return {
    env: brokerEnv(),
    fetchImpl: upstreamFetch,
    limiter,
    log,
    now: Date.now,
  }
}

function toResponse(res: BrokerResponse): Response {
  return new Response(JSON.stringify(res.body), { status: res.status, headers: res.headers })
}

export async function handleTokenRoute(request: Request): Promise<Response> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  const tooLarge: BodyProblem = { problem: 'too_large' }
  // A declared length over the limit is refused without reading a byte of the body.
  const body =
    Number.isFinite(declared) && declared > MAX_BODY_BYTES
      ? tooLarge
      : await readBodyLimited(request.body, MAX_BODY_BYTES, BODY_READ_DEADLINE_MS).catch((): BodyProblem => tooLarge)
  return toResponse(
    await handleTokenRequest(
      {
        method: request.method,
        contentType: request.headers.get('content-type'),
        forwardedProto: request.headers.get('x-forwarded-proto'),
        clientKey: clientKeyFrom(request.headers, onVercel()),
        body,
      },
      deps()
    )
  )
}

/** Every method but POST. No CORS headers: the caller is the native app. */
export function methodNotAllowed(): Response {
  return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Allow: 'POST' },
  })
}
