import { describe, expect, it, vi } from 'vitest'
import {
  collectOaPdfCandidates,
  extractArxivPdfUrl
} from '../../src/engine/manuscript/masdar-auto'

describe('masdar-auto', () => {
  it('derives direct arXiv PDF URLs from DOIs and landing URLs', () => {
    expect(extractArxivPdfUrl({ DOI: '10.48550/arXiv.2401.12345' })).toBe(
      'https://arxiv.org/pdf/2401.12345.pdf'
    )
    expect(extractArxivPdfUrl({ URL: 'https://arxiv.org/abs/2310.06825v2' })).toBe(
      'https://arxiv.org/pdf/2310.06825v2.pdf'
    )
    expect(extractArxivPdfUrl({ DOI: '10.1038/s41586-021-03819-2' })).toBeNull()
  })

  it('orders candidates OpenAlex -> arXiv -> Unpaywall -> Library proxy and deduplicates', async () => {
    const fetchOpenAlexOa = vi.fn().mockResolvedValue({
      pdfUrl: 'https://oa.example.org/paper.pdf',
      oaUrl: 'https://oa.example.org/paper.pdf',
      landingUrl: 'https://oa.example.org/article'
    })
    const fetchUnpaywall = vi.fn().mockResolvedValue({
      is_oa: true,
      best_oa_location: {
        url_for_pdf: 'https://unpaywall.example.org/paper.pdf',
        url_for_landing_page: 'https://unpaywall.example.org/landing'
      }
    })

    const { candidates, primaryProxyUrl } = await collectOaPdfCandidates(
      { DOI: '10.48550/arXiv.2401.12345' },
      {
        unpaywallEmail: 'user@uni.edu',
        libraryProxyPrefixes: ['https://ezproxy.uni.edu/login?url='],
        signal: new AbortController().signal,
        fetchOpenAlexOa,
        fetchUnpaywall
      }
    )

    expect(candidates.map((c) => c.source)).toEqual([
      'openalex',
      'openalex',
      'arxiv',
      'unpaywall',
      'unpaywall',
      'library_proxy'
    ])
    expect(candidates[0]?.url).toBe('https://oa.example.org/paper.pdf')
    expect(candidates[2]?.url).toBe('https://arxiv.org/pdf/2401.12345.pdf')
    expect(primaryProxyUrl).toBe(
      'https://ezproxy.uni.edu/login?url=https%3A%2F%2Fdoi.org%2F10.48550%2FarXiv.2401.12345'
    )
  })
})
