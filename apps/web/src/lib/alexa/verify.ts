/**
 * Whether a request really comes from Alexa (docs/specs/smart-home.md, source 32). Amazon signs each one. The rules, all
 * of which a skill has to follow:
 * - the certificate is at https://s3.amazonaws.com/echo.api/ and nowhere else;
 * - every certificate of the chain is valid now, each is signed by the next, and the last by a root that is trusted;
 * - the first one is for echo-api.amazon.com;
 * - the signature is for the body as it came, byte for byte;
 * - the request is not older than 150 seconds, so that a recorded one is worth nothing.
 *
 * No network and no clock of its own: both are passed in.
 */
import { createVerify, X509Certificate } from 'node:crypto'

export const CERT_NAME = 'echo-api.amazon.com'
export const MAX_AGE_MS = 150_000
const MAX_CHAIN = 6
const MAX_CACHED = 8

export type Refused = 'cert_url' | 'cert' | 'signature' | 'age'

export interface VerifyDeps {
  /** The text at this address. It must not follow a redirect. */
  fetchCert(url: string): Promise<string>
  /** Milliseconds since 1970. */
  now(): number
  /** The trusted roots, as PEM. */
  roots: readonly string[]
}

/** The address with dots and doubled parts resolved, or null when a certificate may not come from there. */
export function certAddress(value: string | null): string | null {
  if (!value || value.length > 500) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const fine =
    url.protocol === 'https:' && url.hostname === 's3.amazonaws.com' && url.port === '' && url.username === '' && url.password === '' &&
    url.pathname.startsWith('/echo.api/') && url.search === '' && url.hash === ''
  return fine ? url.href : null
}

const PEM = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/g

const validAt = (cert: X509Certificate, now: number): boolean => Date.parse(cert.validFrom) <= now && now <= Date.parse(cert.validTo)
const signedBy = (cert: X509Certificate, by: X509Certificate): boolean => cert.checkIssued(by) && cert.verify(by.publicKey)

function readChain(pem: string): X509Certificate[] | null {
  const found = pem.match(PEM) ?? []
  if (found.length === 0 || found.length > MAX_CHAIN) return null
  try {
    return found.map((text) => new X509Certificate(text))
  } catch {
    return null
  }
}

/** Follows the chain from the first certificate until one that a trusted root has signed. */
export function chainIsTrusted(chain: readonly X509Certificate[], roots: readonly X509Certificate[], now: number): boolean {
  for (let i = 0; i < chain.length; i++) {
    const cert = chain[i]
    if (!validAt(cert, now) || (i > 0 && !cert.ca)) return false
    if (roots.some((root) => validAt(root, now) && signedBy(cert, root))) return true
    const next = chain[i + 1]
    if (!next || !signedBy(cert, next)) return false
  }
  return false
}

export interface SignedRequest {
  /** The header Signature-256. */
  signature: string | null
  /** The header SignatureCertChainUrl. */
  certUrl: string | null
  /** The bytes of the body as they came. */
  body: Uint8Array
}

/** Remembers the few certificates that Amazon uses, so that most requests need none from the network. */
export function createVerifier(deps: VerifyDeps) {
  let roots: X509Certificate[] | null = null
  const chains = new Map<string, X509Certificate[]>()

  async function chainAt(url: string): Promise<X509Certificate[] | null> {
    const known = chains.get(url)
    if (known) return known
    let pem: string
    try {
      pem = await deps.fetchCert(url)
    } catch {
      return null
    }
    return readChain(pem)
  }

  return {
    /** null when it is from Alexa, otherwise why it is not. The age is checked by `isFresh`, after the body was read. */
    async verifySignature({ signature, certUrl, body }: SignedRequest): Promise<Refused | null> {
      const url = certAddress(certUrl)
      if (!url) return 'cert_url'
      if (!signature || !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return 'signature'
      const chain = await chainAt(url)
      roots ??= deps.roots.flatMap((pem) => readChain(pem) ?? [])
      if (!chain || !chain[0].checkHost(CERT_NAME) || !chainIsTrusted(chain, roots, deps.now())) {
        chains.delete(url)
        return 'cert'
      }
      if (chains.size >= MAX_CACHED && !chains.has(url)) chains.clear()
      chains.set(url, chain)
      try {
        return createVerify('RSA-SHA256').update(body).verify(chain[0].publicKey, signature, 'base64') ? null : 'signature'
      } catch {
        return 'signature'
      }
    },
  }
}

export function isFresh(timestamp: unknown, now: number): boolean {
  const at = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN
  return Math.abs(now - at) <= MAX_AGE_MS
}
