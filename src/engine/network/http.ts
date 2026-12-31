const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_BODY_TIMEOUT_MS = 12_000
const DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024
const DEFAULT_MAX_RETRIES = 3
const MAX_RETRY_AFTER_MS = 15_000

export type FetchErrorKind =
  | 'rate_limited'
  | 'timeout'
  | 'transient_http'
  | 'not_found'
  | 'http_error'
  | 'network_error'
  | 'ssrf_blocked'
  | 'http_disallowed'
  | 'invalid_json'
  | 'too_large'
  | 'aborted'

export interface FetchDiagnostic {
  url: string
  host: string
  kind: FetchErrorKind
  status?: number
  retryAfterMs?: number
  message: string
}

export type FetchResult<T> =
  | { ok: true; data: T; status: number }
  | { ok: false; error: FetchDiagnostic }

export interface FetchPolicy {
  timeoutMs?: number
  bodyTimeoutMs?: number
  allowHttp?: boolean
  maxRetries?: number
  respectHostPacing?: boolean
}

export interface ResponseReadPolicy {
  maxBytes?: number
  timeoutMs?: number
}

export interface UrlPolicy {
  allowHttp?: boolean
  allowLocalhost?: boolean
  allowPrivateHosts?: boolean
}

export type FetchTransport = (
  input: string | URL,
  init: RequestInit,
  policy?: FetchPolicy
) => Promise<Response>

let customFetchTransport: FetchTransport | null = null

/** Installs the native Tauri Rust reqwest SSRF-safe proxy transport for policy fetches. */
export function setFetchTransport(transport: FetchTransport | null): void {
  customFetchTransport = transport
}

interface HostLimitRule {
  maxConcurrent: number
  minIntervalMs: number
}

const HOST_LIMIT_RULES: Record<string, HostLimitRule> = {
  'eutils.ncbi.nlm.nih.gov': { maxConcurrent: 2, minIntervalMs: 360 },
  'api.crossref.org': { maxConcurrent: 2, minIntervalMs: 220 },
  'api.openalex.org': { maxConcurrent: 3, minIntervalMs: 120 },
  'www.ebi.ac.uk': { maxConcurrent: 3, minIntervalMs: 100 },
  'api.datacite.org': { maxConcurrent: 3, minIntervalMs: 100 },
  'export.arxiv.org': { maxConcurrent: 1, minIntervalMs: 350 },
  'doi.org': { maxConcurrent: 3, minIntervalMs: 120 }
}

class HostRateLimiter {
  private active = 0
  private nextAllowedAt = 0
  private readonly queue: Array<() => void> = []

  constructor(private readonly rule: HostLimitRule) {}

  async run<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.acquire(signal)
    try {
      const waitMs = this.nextAllowedAt - Date.now()
      if (waitMs > 0) {
        await abortableSleep(waitMs, signal)
      }
      if (signal?.aborted) throw abortError(signal.reason)
      this.nextAllowedAt = Math.max(Date.now(), this.nextAllowedAt) + this.rule.minIntervalMs
      return await operation()
    } finally {
      this.active -= 1
      this.queue.shift()?.()
    }
  }

  private async acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw abortError(signal.reason)
    if (this.active < this.rule.maxConcurrent) {
      this.active += 1
      return
    }
    await new Promise<void>((resolve, reject) => {
      const wake = () => {
        signal?.removeEventListener('abort', onAbort)
        this.active += 1
        resolve()
      }
      const onAbort = () => {
        const idx = this.queue.indexOf(wake)
        if (idx >= 0) this.queue.splice(idx, 1)
        reject(abortError(signal?.reason))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.queue.push(wake)
    })
  }
}

const hostLimiters = new Map<string, HostRateLimiter>()

function getHostLimiter(host: string): HostRateLimiter | null {
  const rule = HOST_LIMIT_RULES[host.toLowerCase()]
  if (!rule) return null
  let limiter = hostLimiters.get(host.toLowerCase())
  if (!limiter) {
    limiter = new HostRateLimiter(rule)
    hostLimiters.set(host.toLowerCase(), limiter)
  }
  return limiter
}

/** Reset per-host pacing state (useful in isolated tests). */
export function resetHostRateLimiters(): void {
  hostLimiters.clear()
}

function extractHost(input: string | URL): string {
  try {
    return (typeof input === 'string' ? new URL(input) : input).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function abortError(reason?: unknown): Error {
  if (reason instanceof Error) return reason
  const err = new Error(typeof reason === 'string' && reason ? reason : 'Request aborted')
  err.name = 'AbortError'
  return err
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  if (signal?.aborted) return Promise.reject(abortError(signal.reason))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError(signal?.reason))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Parse HTTP `Retry-After` header (seconds or HTTP-date) into bounded milliseconds. */
export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue?.trim()) return undefined
  const trimmed = headerValue.trim()
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number.parseFloat(trimmed)
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.round(seconds * 1000), MAX_RETRY_AFTER_MS)
    }
  }
  const dateMs = Date.parse(trimmed)
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now()
    if (delta > 0) return Math.min(delta, MAX_RETRY_AFTER_MS)
    return 0
  }
  return undefined
}

/** Lightweight client-side URL policy check (authoritative SSRF/DNS-rebinding/redirect enforcement lives in Rust `net_proxy.rs`). */
export function validateExternalUrl(rawUrl: string, policy: UrlPolicy = {}): URL {
  const parsed = new URL(rawUrl.trim())
  const allowHttp = policy.allowHttp === true
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw new Error('http_disallowed: Only HTTP(S) URLs are allowed')
  }
  if (parsed.username || parsed.password) {
    throw new Error('ssrf: Authenticated URLs are not allowed')
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1'
  if (isLocal && !policy.allowLocalhost) throw new Error('ssrf: Localhost URLs are not allowed')
  const isPriv =
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    /^(?:10|127|192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01]))\./.test(host) ||
    /^(?:fc|fd|fe80:)/.test(host)
  if (!isLocal && !policy.allowPrivateHosts && (isPriv || (!host.includes('.') && !host.includes(':')))) {
    throw new Error('ssrf: Private network URLs are not allowed')
  }
  return parsed
}

export function tryValidateExternalUrl(rawUrl: string, policy: UrlPolicy = {}): URL | null {
  try {
    return validateExternalUrl(rawUrl, policy)
  } catch {
    return null
  }
}

export function classifyFetchError(url: string, error: unknown): FetchDiagnostic {
  const host = extractHost(url)
  const rawMessage = error instanceof Error ? error.message : String(error ?? 'Network request failed')
  const lower = rawMessage.toLowerCase()

  if (lower.startsWith('ssrf:') || lower.includes('private network') || lower.includes('localhost') || lower.includes('ssrf policy')) {
    return { url, host, kind: 'ssrf_blocked', message: rawMessage }
  }
  if (lower.startsWith('http_disallowed:') || lower.includes('only http(s)')) {
    return { url, host, kind: 'http_disallowed', message: rawMessage }
  }
  if (lower.startsWith('too_large:') || lower.includes('response exceeded')) {
    return { url, host, kind: 'too_large', message: rawMessage }
  }
  if (lower.startsWith('timeout:') || lower.includes('timed out') || lower.includes('timeout')) {
    return { url, host, kind: 'timeout', message: rawMessage }
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return { url, host, kind: 'aborted', message: rawMessage }
  }
  if (error instanceof SyntaxError || lower.includes('json')) {
    return { url, host, kind: 'invalid_json', message: rawMessage }
  }
  return { url, host, kind: 'network_error', message: rawMessage }
}

function classifyHttpStatus(
  url: string,
  status: number,
  retryAfterMs?: number,
  detail?: string
): FetchDiagnostic {
  const host = extractHost(url)
  const suffix = detail ? `: ${detail.slice(0, 200)}` : ''
  if (status === 429) {
    return {
      url,
      host,
      kind: 'rate_limited',
      status,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      message: `HTTP 429 rate limited${suffix}`
    }
  }
  if (status === 404 || status === 410) {
    return { url, host, kind: 'not_found', status, message: `HTTP ${status} not found${suffix}` }
  }
  if (status === 502 || status === 503 || status === 504) {
    return {
      url,
      host,
      kind: 'transient_http',
      status,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      message: `HTTP ${status} transient error${suffix}`
    }
  }
  return { url, host, kind: 'http_error', status, message: `HTTP ${status}${suffix}` }
}

async function singleFetchWithTimeout(
  input: string | URL,
  init: RequestInit,
  policy: FetchPolicy
): Promise<Response> {
  const timeoutMs = policy.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(new Error('timeout: Request timed out')), timeoutMs)
  const abortExternal = () => controller.abort(init.signal?.reason)
  init.signal?.addEventListener('abort', abortExternal, { once: true })
  try {
    const transport = customFetchTransport
    if (transport) {
      return await transport(input, { ...init, signal: controller.signal }, policy)
    }
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timeoutId)
    init.signal?.removeEventListener('abort', abortExternal)
  }
}

function isOpenAlexBudgetErrorBody(body: string): boolean {
  return /insufficient\s+budget|\$0\s+remaining|api[_\s-]?key/i.test(body)
}

export async function fetchWithPolicy(
  input: string | URL,
  init: RequestInit = {},
  policy: FetchPolicy = {}
): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input.toString()
  const host = extractHost(urlStr)
  const maxRetries = policy.maxRetries ?? DEFAULT_MAX_RETRIES
  const limiter = policy.respectHostPacing === false ? null : getHostLimiter(host)

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const execute = () => singleFetchWithTimeout(input, init, policy)
    const response = limiter ? await limiter.run(execute, init.signal ?? undefined) : await execute()

    if ((response.status === 429 || response.status === 503) && attempt < maxRetries) {
      // Do NOT retry OpenAlex unkeyed search 429 "Insufficient budget" paywall responses.
      if (response.status === 429 && host === 'api.openalex.org') {
        try {
          const text = await readTextResponse(response, { maxBytes: 16_384, timeoutMs: 2_000 })
          const cloned = new Response(text, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
          })
          if (isOpenAlexBudgetErrorBody(text)) {
            return cloned
          }
        } catch {
          // Fall through to bounded retry.
        }
      }
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
      const backoffMs = retryAfterMs ?? Math.min(4_000, 350 * 2 ** attempt + Math.floor(Math.random() * 120))
      await abortableSleep(backoffMs, init.signal ?? undefined)
      continue
    }

    return response
  }

  // Unreachable because loop returns on attempt === maxRetries, kept for TS exhaustiveness.
  return singleFetchWithTimeout(input, init, policy)
}

export async function readTextResponse(response: Response, policy: ResponseReadPolicy = {}): Promise<string> {
  const maxBytes = policy.maxBytes ?? DEFAULT_MAX_RESPONSE_BYTES
  const timeoutMs = policy.timeoutMs ?? DEFAULT_BODY_TIMEOUT_MS
  const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10)
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`too_large: Response exceeded ${maxBytes} bytes`)
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        reject(new Error('timeout: Response body read timed out'))
        void reader.cancel('timeout: Response body read timed out').catch(() => {})
      }, timeoutMs)
    })

    try {
      while (true) {
        const { done, value } = await Promise.race([reader.read(), timeoutPromise])
        if (timedOut) throw new Error('timeout: Response body read timed out')
        if (done) break
        if (value) {
          total += value.byteLength
          if (total > maxBytes) {
            void reader.cancel('too_large').catch(() => {})
            throw new Error(`too_large: Response exceeded ${maxBytes} bytes`)
          }
          chunks.push(value)
        }
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      try {
        reader.releaseLock()
      } catch {
        // Ignore if lock was already released by cancellation.
      }
    }

    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return new TextDecoder().decode(merged)
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout: Response body read timed out')), timeoutMs)
  })
  try {
    const buf = new Uint8Array(await Promise.race([response.arrayBuffer(), timeoutPromise]))
    if (buf.byteLength > maxBytes) throw new Error(`too_large: Response exceeded ${maxBytes} bytes`)
    return new TextDecoder().decode(buf)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function readJsonResponse<T>(response: Response, policy: ResponseReadPolicy = {}): Promise<T> {
  return JSON.parse(await readTextResponse(response, policy)) as T
}

export async function fetchJsonDetailed<T>(
  input: string | URL,
  init: RequestInit = {},
  policy: FetchPolicy = {}
): Promise<FetchResult<T>> {
  const urlStr = typeof input === 'string' ? input : input.toString()
  try {
    const response = await fetchWithPolicy(input, init, policy)
    if (!response.ok) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
      let detail: string | undefined
      if (response.status === 429) {
        try {
          detail = (await readTextResponse(response, { maxBytes: 8_192, timeoutMs: 2_000 })).trim()
        } catch {
          detail = undefined
        }
      }
      return { ok: false, error: classifyHttpStatus(urlStr, response.status, retryAfterMs, detail) }
    }
    const data = await readJsonResponse<T>(response, {
      timeoutMs: policy.bodyTimeoutMs ?? policy.timeoutMs ?? DEFAULT_BODY_TIMEOUT_MS
    })
    return { ok: true, data, status: response.status }
  } catch (error) {
    return { ok: false, error: classifyFetchError(urlStr, error) }
  }
}

export async function fetchJsonOrNull<T>(
  input: string | URL,
  init: RequestInit = {},
  policy: FetchPolicy = {}
): Promise<T | null> {
  const result = await fetchJsonDetailed<T>(input, init, policy)
  return result.ok ? result.data : null
}
