import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  buildWaybackUrl,
  queryWaybackSnapshot,
  resolveWebpageMetadata
} from '@engine/resolver/webpage-metadata'
import * as urlResolver from '@engine/resolver/url'

function archiveResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('Raqim Web metadata resolver (webpage-metadata.ts)', () => {
  it('constructs canonical Wayback Machine archive URLs', () => {
    expect(buildWaybackUrl('https://example.com/article')).toBe(
      'https://web.archive.org/web/*/https://example.com/article'
    )
    expect(buildWaybackUrl('example.com/dead-page')).toBe(
      'https://web.archive.org/web/*/https://example.com/dead-page'
    )
  })

  it('marks HTTP 404/410 as dead, and does not mislabel timeout or 403 bot walls as dead', async () => {
    vi.spyOn(urlResolver, 'fetchUrlMetadataDetailed').mockResolvedValueOnce({
      item: null,
      status: 404,
      diagnostic: {
        url: 'https://invalid-dead-site.com/foo',
        host: 'invalid-dead-site.com',
        kind: 'not_found',
        status: 404,
        message: 'HTTP 404 not found'
      }
    })

    const dead = await resolveWebpageMetadata('https://invalid-dead-site.com/foo')
    expect(dead.url).toBe('https://invalid-dead-site.com/foo')
    expect(dead.item).toBeNull()
    expect(dead.health.isDead).toBe(true)
    expect(dead.health.status).toBe(404)
    expect(dead.health.waybackUrl).toBe(
      'https://web.archive.org/web/*/https://invalid-dead-site.com/foo'
    )

    vi.spyOn(urlResolver, 'fetchUrlMetadataDetailed').mockResolvedValueOnce({
      item: null,
      status: 403,
      diagnostic: {
        url: 'https://bot-walled.example.org/paper',
        host: 'bot-walled.example.org',
        kind: 'http_error',
        status: 403,
        message: 'HTTP 403 fetching webpage metadata'
      }
    })

    const botWalled = await resolveWebpageMetadata('https://bot-walled.example.org/paper')
    expect(botWalled.health.ok).toBe(false)
    expect(botWalled.health.status).toBe(403)
    expect(botWalled.health.isDead).toBe(false)
    expect(botWalled.health.diagnostics?.[0]?.kind).toBe('http_error')
  })

  it('resolves valid webpage HTML metadata into a CslItem and host profile', async () => {
    vi.spyOn(urlResolver, 'fetchUrlMetadataDetailed').mockResolvedValueOnce({
      status: 200,
      item: {
        title: 'Understanding Quantum Computing',
        author: [{ family: 'Smith', given: 'Alice' }],
        publisher: 'techblog.com',
        abstract: 'A deep dive into quantum algorithms.'
      }
    })

    const result = await resolveWebpageMetadata('https://techblog.com/quantum')

    expect(result.item).not.toBeNull()
    expect(result.item?.title).toBe('Understanding Quantum Computing')
    expect(result.item?.type).toBe('webpage')
    expect(result.item?.URL).toBe('https://techblog.com/quantum')
    expect(result.health.isDead).toBe(false)
    expect(result.health.ok).toBe(true)
  })
})

describe('queryWaybackSnapshot availability gating (#18)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns the closest snapshot when one exists', async () => {
    const snapshotUrl = 'https://web.archive.org/web/20201001000000/https://example.com/article'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        archiveResponse({
          archived_snapshots: { closest: { available: true, url: snapshotUrl, timestamp: '20201001000000' } }
        })
      )
    )

    const snapshot = await queryWaybackSnapshot('https://example.com/article')

    expect(snapshot).toEqual({ timestamp: '20201001000000', url: snapshotUrl })
  })

  it('returns null when no snapshot is available', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        archiveResponse({ archived_snapshots: { closest: { available: false } } })
      )
    )

    expect(await queryWaybackSnapshot('https://never-archived.example/page')).toBeNull()
  })

  it('returns null on network failure instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    expect(await queryWaybackSnapshot('https://example.com/article')).toBeNull()
  })

  it('returns null for unparseable targets without calling the API', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    expect(await queryWaybackSnapshot('not a valid url')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
