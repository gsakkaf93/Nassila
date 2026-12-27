import { describe, expect, it } from 'vitest'
import {
  buildProxiedUrl,
  looksLikeProxyLoginWall,
  validateLibraryProxyPrefix
} from '../../src/engine/manuscript/library-proxy'

describe('library-proxy', () => {
  it('accepts valid HTTPS prefixes and templates', () => {
    expect(validateLibraryProxyPrefix('https://ezproxy.uni.edu/login?url=')).toEqual({
      ok: true,
      normalized: 'https://ezproxy.uni.edu/login?url='
    })
    expect(validateLibraryProxyPrefix('https://proxy.uni.edu/go?target={url}')).toEqual({
      ok: true,
      normalized: 'https://proxy.uni.edu/go?target={url}'
    })
  })

  it('rejects HTTP, localhost, private IPs, and embedded credentials', () => {
    expect(validateLibraryProxyPrefix('http://ezproxy.uni.edu/login?url=').ok).toBe(false)
    expect(validateLibraryProxyPrefix('https://localhost:8443/login?url=').ok).toBe(false)
    expect(validateLibraryProxyPrefix('https://192.168.1.5/login?url=').ok).toBe(false)
    expect(validateLibraryProxyPrefix('https://user:pass@ezproxy.uni.edu/login?url=').ok).toBe(false)
    expect(validateLibraryProxyPrefix('').ok).toBe(false)
  })

  it('encodes target URLs properly for ?url= and {url} templates', () => {
    expect(
      buildProxiedUrl('https://ezproxy.uni.edu/login?url=', 'https://doi.org/10.1000/xyz')
    ).toBe('https://ezproxy.uni.edu/login?url=https%3A%2F%2Fdoi.org%2F10.1000%2Fxyz')
    expect(
      buildProxiedUrl('https://proxy.uni.edu/go?target={url}', 'https://example.org/paper?a=1')
    ).toBe('https://proxy.uni.edu/go?target=https%3A%2F%2Fexample.org%2Fpaper%3Fa%3D1')
    expect(buildProxiedUrl('http://insecure.edu/login?url=', 'https://doi.org/10.1000/xyz')).toBeNull()
  })

  it('detects institutional SSO/login walls and passes real article HTML', () => {
    expect(looksLikeProxyLoginWall('<html></html>', 'https://example.org/paper', 401)).toBe(true)
    expect(looksLikeProxyLoginWall('<html></html>', 'https://example.org/paper', 403)).toBe(true)
    expect(
      looksLikeProxyLoginWall(
        '<html><title>EZproxy Login</title><form><input type="password" /></form></html>',
        'https://ezproxy.uni.edu/login'
      )
    ).toBe(true)
    expect(
      looksLikeProxyLoginWall(
        '<html><title>A Study on Protein Folding</title><body><p>Abstract text...</p></body></html>',
        'https://nature.com/articles/s41586-021-03819-2',
        200
      )
    ).toBe(false)
  })
})
