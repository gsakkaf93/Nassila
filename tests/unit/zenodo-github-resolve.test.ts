import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseZenodoUrlOrDoi } from '../../src/engine/resolver/zenodo'
import {
  classifyGitHubKind,
  parseCitationCff,
  parseGitHubUrl
} from '../../src/engine/resolver/github'
import { resolveIdentifier } from '../../src/engine/resolver/index'
import { setFetchTransport } from '../../src/engine/network/http'

describe('zenodo and github resolve helpers', () => {
  it('extracts Zenodo record IDs from URLs and DOIs', () => {
    expect(parseZenodoUrlOrDoi('https://zenodo.org/records/1234567')).toBe('1234567')
    expect(parseZenodoUrlOrDoi('https://zenodo.org/record/987654/files/data.zip')).toBe('987654')
    expect(parseZenodoUrlOrDoi('10.5281/zenodo.5551234')).toBe('5551234')
    expect(parseZenodoUrlOrDoi('https://doi.org/10.5281/zenodo.5551234')).toBe('5551234')
    expect(parseZenodoUrlOrDoi('https://example.org/records/123')).toBeNull()
  })

  it('parses GitHub repository and release URLs while rejecting system pages', () => {
    expect(parseGitHubUrl('https://github.com/owner/repo')).toEqual({
      owner: 'owner',
      repo: 'repo'
    })
    expect(parseGitHubUrl('https://github.com/owner/repo/releases/tag/v1.2.3')).toEqual({
      owner: 'owner',
      repo: 'repo',
      tag: 'v1.2.3'
    })
    expect(parseGitHubUrl('https://github.com/settings/tokens')).toBeNull()
    expect(parseGitHubUrl('https://github.com/topics/rust')).toBeNull()
  })

  it('parses CITATION.cff core metadata and authors', () => {
    const cff = [
      'cff-version: 1.2.0',
      'title: "Nassila Corpus"',
      'type: dataset',
      'version: 2.0.0',
      'doi: 10.5281/zenodo.9999999',
      'date-released: 2026-11-01',
      'authors:',
      '  - family-names: Sakkaf',
      '    given-names: Jamal',
      '  - name: Nassila Contributors'
    ].join('\n')

    expect(parseCitationCff(cff)).toEqual({
      title: 'Nassila Corpus',
      type: 'dataset',
      version: '2.0.0',
      doi: '10.5281/zenodo.9999999',
      dateReleased: '2026-11-01',
      authors: [
        { family: 'Sakkaf', given: 'Jamal' },
        { literal: 'Nassila Contributors' }
      ]
    })
  })

  it('classifies GitHub repos into dataset, model_card, or software_release', () => {
    expect(classifyGitHubKind(['nlp', 'benchmark'], 'Evaluation corpus').kind).toBe('dataset')
    expect(classifyGitHubKind(['gguf', 'llm'], 'Model weights for inference').kind).toBe('model_card')
    expect(classifyGitHubKind(['rust', 'cli'], 'Citation formatter').kind).toBe('software_release')
    expect(classifyGitHubKind([], 'Code repo', 'dataset').kind).toBe('dataset')
  })

  afterEach(() => {
    setFetchTransport(null)
    vi.restoreAllMocks()
  })

  it('routes GitHub and Zenodo URLs directly through dedicated resolvers in resolveIdentifier', async () => {
    setFetchTransport(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === 'https://api.github.com/repos/ggml-org/llama.cpp') {
        return new Response(
          JSON.stringify({
            full_name: 'ggml-org/llama.cpp',
            name: 'llama.cpp',
            description: 'LLM inference in C/C++',
            html_url: 'https://github.com/ggml-org/llama.cpp',
            topics: ['llm', 'gguf'],
            owner: { login: 'ggml-org' },
            pushed_at: '2026-12-01T00:00:00Z'
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url === 'https://zenodo.org/api/records/1234567') {
        return new Response(
          JSON.stringify({
            id: 1234567,
            doi: '10.5281/zenodo.1234567',
            links: { self_html: 'https://zenodo.org/records/1234567' },
            metadata: {
              title: 'Bilingual Citation Benchmark Dataset',
              creators: [{ name: 'Sakkaf, Jamal' }],
              publication_date: '2026-12-15',
              version: '1.0.0',
              resource_type: { type: 'dataset' }
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response('', { status: 404 })
    })

    const ghItem = await resolveIdentifier('https://github.com/ggml-org/llama.cpp')
    expect(ghItem?.type).toBe('software')
    expect(ghItem?.publisher).toBe('GitHub')

    const zenodoItem = await resolveIdentifier('https://zenodo.org/records/1234567')
    expect(zenodoItem?.type).toBe('dataset')
    expect(zenodoItem?.DOI).toBe('10.5281/zenodo.1234567')
    expect(zenodoItem?.title).toBe('Bilingual Citation Benchmark Dataset')
  })
})
