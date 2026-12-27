import { validateExternalUrl } from '../network/http'

export const MAX_LIBRARY_PROXY_PREFIXES = 5

export type ProxyPrefixValidationResult =
  | { ok: true; normalized: string }
  | { ok: false; reason: 'empty' | 'https_required' | 'invalid_url' | 'private_host' | 'credentials' }

/**
 * Validate a configurable institutional library proxy prefix (Ladder Step 4).
 * Strictly HTTPS-only, public host only, no embedded credentials or login webview.
 * Supports both `?url=` prefix form (`https://ezproxy.uni.edu/login?url=`)
 * and `{url}` placeholder template form (`https://proxy.uni.edu/go?target={url}`).
 */
export function validateLibraryProxyPrefix(raw: string): ProxyPrefixValidationResult {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, reason: 'empty' }

  const probe = trimmed.includes('{url}')
    ? trimmed.replace('{url}', 'https%3A%2F%2Fdoi.org%2F10.1000%2Fxyz')
    : `${trimmed}https%3A%2F%2Fdoi.org%2F10.1000%2Fxyz`

  try {
    const parsed = new URL(probe)
    if (parsed.protocol !== 'https:') return { ok: false, reason: 'https_required' }
    if (parsed.username || parsed.password) return { ok: false, reason: 'credentials' }
    validateExternalUrl(parsed.toString(), { allowHttp: false, allowLocalhost: false, allowPrivateHosts: false })
    return { ok: true, normalized: trimmed }
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : ''
    if (msg.includes('https')) return { ok: false, reason: 'https_required' }
    if (msg.includes('authenticated')) return { ok: false, reason: 'credentials' }
    if (msg.includes('private') || msg.includes('localhost')) return { ok: false, reason: 'private_host' }
    return { ok: false, reason: 'invalid_url' }
  }
}

/** Build a validated HTTPS proxied URL for a scholarly target URL (DOI landing page or publisher URL). */
export function buildProxiedUrl(prefix: string, targetUrl: string): string | null {
  const check = validateLibraryProxyPrefix(prefix)
  if (!check.ok) return null
  let safeTarget: URL
  try {
    safeTarget = validateExternalUrl(targetUrl, { allowHttp: true, allowLocalhost: false, allowPrivateHosts: false })
  } catch {
    return null
  }
  const encoded = encodeURIComponent(safeTarget.toString())
  if (check.normalized.includes('{url}')) {
    return check.normalized.replaceAll('{url}', encoded)
  }
  if (/[?&][a-z_][a-z0-9_]*=$/i.test(check.normalized)) {
    return `${check.normalized}${encoded}`
  }
  return `${check.normalized}${safeTarget.toString()}`
}

const SSO_HOST_OR_PATH_RE =
  /(?:shibboleth|openathens|ezproxy|cas\/login|\/login\b|\/signin\b|\/sso\b|\/idp\/|saml|oauth2\/auth)/i

const LOGIN_HTML_RE =
  /<input[^>]+type\s*=\s*["']password["']|single sign[- ]on|institutional login|sign in with your (?:institution|university|library)|ezproxy.*login|shibboleth|openathens/i

/**
 * Guard against grounding claims on institutional SSO/login HTML pages.
 * Returns true whenever a proxied response looks like an auth gate instead of an article.
 */
export function looksLikeProxyLoginWall(html: string, finalUrl: string, status?: number): boolean {
  if (status === 401 || status === 403 || status === 407) return true
  if (SSO_HOST_OR_PATH_RE.test(finalUrl)) {
    // Some EZproxy URLs retain `/login` only before redirect; also check for login form/markers
    if (LOGIN_HTML_RE.test(html) || /\/(?:idp|saml|cas\/login|oauth2\/auth)/i.test(finalUrl)) {
      return true
    }
    const titleMatch = html.match(/<title[^>]*>([\s\S]{0,160}?)<\/title>/i)
    if (titleMatch && /login|sign\s*in|authenticate|access\s*denied|shibboleth|openathens|ezproxy/i.test(titleMatch[1]!)) {
      return true
    }
  }
  if (LOGIN_HTML_RE.test(html.slice(0, 20_000))) return true
  return false
}
