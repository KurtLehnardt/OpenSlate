import { describe, expect, it, vi } from 'vitest'
import { ADDRESS_PROBLEMS, readAddress, type AddressProblem } from './address'

const base = (typed: string) => {
  const r = readAddress(typed)
  return r.ok ? r.address.base : r.problem
}

describe('an address that may be used', () => {
  it.each([
    ['https://ai.example.org/v1', 'https://ai.example.org/v1'],
    ['  https://ai.example.org/v1/\n', 'https://ai.example.org/v1'],
    ['HTTPS://AI.Example.ORG/openai/v1', 'https://ai.example.org/openai/v1'],
    ['https://ai.example.org', 'https://ai.example.org/v1'],
    ['https://ai.example.org/', 'https://ai.example.org/v1'],
    ['https://ai.example.org/v1/chat/completions', 'https://ai.example.org/v1'],
    ['https://ai.example.org/openai/v1/models', 'https://ai.example.org/openai/v1'],
    ['https://ai.example.org:443/v1', 'https://ai.example.org/v1'],
    ['https://ai.example.org:8443/v1', 'https://ai.example.org:8443/v1'],
    ['https://8.8.8.8/v1', 'https://8.8.8.8/v1'],
    ['https://[2001:DB8:0:0:0:0:0:1]/v1', 'https://[2001:db8::1]/v1'],
    ['https://192.168.1.20/v1', 'https://192.168.1.20/v1'],
    ['http://192.168.1.20:11434', 'http://192.168.1.20:11434/v1'],
    ['http://192.168.1.20:80/v1', 'http://192.168.1.20/v1'],
    ['http://my-computer.local:11434/v1', 'http://my-computer.local:11434/v1'],
  ])('%j becomes %s', (typed, expected) => {
    expect(base(typed)).toBe(expected)
    // What is stored is read again in the same way.
    expect(base(expected)).toBe(expected)
  })

  it('says who gets the requests', () => {
    expect(readAddress('http://192.168.1.20:11434/v1')).toEqual({
      ok: true,
      address: { provider: 'compatible', base: 'http://192.168.1.20:11434/v1', origin: 'http://192.168.1.20:11434', host: '192.168.1.20:11434', local: true, encrypted: false },
    })
    expect(readAddress('https://ai.example.org/openai/v1')).toMatchObject({ address: { origin: 'https://ai.example.org', host: 'ai.example.org', local: false, encrypted: true } })
  })
})

describe('http, only at home', () => {
  it.each([
    'localhost', '127.0.0.1', '127.255.255.254', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.255.255',
    '169.254.0.1', '169.254.255.255', 'mac.local', 'MAC.LOCAL', 'a.b.local', '[::1]', '[0:0:0:0:0:0:0:1]', '[fc00::1]', '[fdff:ffff::1]', '[fe80::1]', '[febf::1]',
  ])('allows %s', (host) => {
    expect(readAddress(`http://${host}:8080/v1`)).toMatchObject({ ok: true, address: { local: true, encrypted: false } })
  })

  it.each([
    'example.org', '8.8.8.8', '9.255.255.255', '11.0.0.1', '126.0.0.1', '128.0.0.1', '172.15.255.255', '172.32.0.1', '192.167.1.1', '192.169.1.1', '169.253.1.1', '169.255.1.1',
    // Carrier-grade NAT, which some private networks over the internet use too.
    '100.64.0.1', '0.0.0.0', '255.255.255.255', '224.0.0.1',
    // Public names with private-looking text in them.
    '192.168.1.20.example.org', '10.0.0.1.nip.io', 'localhost.example.org', 'mac.local.example.org', 'local', 'notlocal', 'mac-local', 'xlocal.org', 'localhost.localdomain', 'mac', 'mac.home', 'mac.internal', 'mac.lan',
    '[2001:db8::1]', '[fbff::1]', '[fe00::1]', '[fec0::1]', '[ff02::1]', '[64:ff9b::a00:1]', '[2002:c0a8:101::1]',
  ])('refuses %s', (host) => {
    expect(readAddress(`http://${host}/v1`)).toEqual({ ok: false, problem: 'not_home' })
  })
})

describe('what is refused with both schemes', () => {
  const both = (host: string) => ['http', 'https'].map((s) => base(`${s}://${host}/v1`))

  it.each<[string, string]>([
    ['octal', '010.0.0.1'],
    ['octal in the last part', '10.0.0.01'],
    ['hexadecimal', '0x0a.0.0.1'],
    ['one hexadecimal number', '0x0a000001'],
    ['an empty hexadecimal number', '10.0.0.0x'],
    ['one decimal number', '167772161'],
    ['two parts', '10.1'],
    ['three parts', '192.168.1'],
    ['five parts', '1.10.0.0.1'],
    ['a part above 255', '10.0.0.256'],
    ['a name that ends in a number', 'example.1'],
    ['a dot at the end of a number', '192.168.1.20.'],
    ['a dot at the end of a name', 'mac.local.'],
    ['a dot at the start', '.local'],
    ['two dots', 'mac..local'],
    ['a hyphen at the end', 'mac-.local'],
    ['an underscore', 'my_mac.local'],
    ['a long label', `${'a'.repeat(64)}.local`],
    ['IPv4 in IPv6', '[::ffff:192.168.1.20]'],
    ['IPv4 in IPv6, in hexadecimal', '[::ffff:c0a8:114]'],
    ['IPv4 in IPv6, written out', '[0:0:0:0:0:ffff:a00:1]'],
    ['the unspecified IPv6 address', '[::]'],
    ['an IPv6 zone', '[fe80::1%25en0]'],
    ['two gaps in IPv6', '[fe80::1::2]'],
    ['nine groups', '[1:2:3:4:5:6:7:8:9]'],
    ['seven groups', '[1:2:3:4:5:6:7]'],
    ['a gap for nothing', '[1:2:3:4:5:6:7::8]'],
    ['IPv6 without brackets', 'fe80::1'],
    ['port 0', 'mac.local:0'],
    ['a port that is too high', 'mac.local:65536'],
    ['an empty port', 'mac.local:'],
    ['a port in words', 'mac.local:http'],
    ['two ports', 'mac.local:80:81'],
    ['nothing', ''],
    ['another alphabet', 'mаc.local'],
    ['full-width digits', '１０.0.0.1'],
    ['a full stop of another alphabet', '10。0。0。1'],
    ['a space', 'mac .local'],
    ['percent signs', '%31%30.0.0.1'],
  ])('%s: %s', (_name, host) => {
    expect(both(host)).toEqual(['form', 'form'])
  })

  it.each<[string, AddressProblem]>([
    ['https://user:password@ai.example.org/v1', 'secret'],
    ['https://key@ai.example.org/v1', 'secret'],
    ['http://192.168.1.20@evil.example/v1', 'secret'],
    ['http://192.168.1.20:80@evil.example/v1', 'secret'],
    ['https://ai.example.org/v1?api-key=abc', 'secret'],
    ['https://ai.example.org?key=abc', 'secret'],
    ['https://ai.example.org/v1#key', 'secret'],
    ['http://evil.example#192.168.1.20', 'secret'],
    ['http://evil.example\\@192.168.1.20/v1', 'form'],
    ['http://192.168.1.20\\evil.example/v1', 'form'],
    ['https://ai.example.org/a/../v1', 'form'],
    ['https://ai.example.org/./v1', 'form'],
    ['https://ai.example.org//v1', 'form'],
    ['https://ai.example.org/v1//', 'form'],
    ['https://ai.example.org/%2e%2e/v1', 'form'],
    ['https://ai.example.org/v 1', 'form'],
    ['https://ai.example.org/v1\nx', 'form'],
    [`https://ai.example.org/${'a'.repeat(300)}`, 'form'],
    ['ai.example.org/v1', 'scheme'],
    ['192.168.1.20:11434', 'scheme'],
    ['ftp://192.168.1.20/v1', 'scheme'],
    ['file:///etc/passwd', 'scheme'],
    ['javascript:alert(1)', 'scheme'],
    ['//ai.example.org/v1', 'scheme'],
    ['https:/ai.example.org/v1', 'scheme'],
    ['', 'scheme'],
  ])('%j is %s', (typed, problem) => {
    expect(readAddress(typed)).toEqual({ ok: false, problem })
  })

  it('a number with a zero in front, also when the platform would take it', () => {
    vi.stubGlobal(
      'URL',
      class {
        protocol = 'http:'
        hostname = '010.0.0.1'
        port = ''
        username = ''
        password = ''
        search = ''
        hash = ''
      }
    )
    expect(base('http://010.0.0.1/v1')).toBe('form')
    vi.unstubAllGlobals()
  })

  it('an address that the platform reads in another way, or cannot read', () => {
    for (const hostname of ['evil.example', 'ai.example.org.']) {
      vi.stubGlobal(
        'URL',
        class {
          protocol = 'https:'
          hostname = hostname
          port = ''
          username = ''
          password = ''
          search = ''
          hash = ''
        }
      )
      expect(base('https://ai.example.org/v1')).toBe('form')
    }
    vi.stubGlobal('URL', undefined)
    expect(base('https://ai.example.org/v1')).toBe('form')
    vi.unstubAllGlobals()
    expect(base('https://ai.example.org/v1')).toBe('https://ai.example.org/v1')
  })
})

it('no sentence repeats what was typed', () => {
  for (const text of Object.values(ADDRESS_PROBLEMS)) expect(text).toMatch(/^[A-Z][^<>{}]*\.$/)
})
