import { describe, expect, it } from 'vitest'
import type { CslItem } from '../../src/engine/types'
import {
  buildPreprintUpgradeSuggestion,
  detectPreprint,
  extractPublishedVersionLinks,
  validatePublishedCandidate
} from '../../src/engine/tasnif/preprint'

describe('tasnif preprint detection & upgrade suggestions', () => {
  it('detects all standard preprint DOI prefixes and URL hosts', () => {
    expect(
      detectPreprint({ id: '1', type: 'article', DOI: '10.1101/2024.04.01.587654' })
    ).toMatchObject({ isPreprint: true, server: 'bioRxiv/medRxiv' })

    expect(
      detectPreprint({
        id: '2',
        type: 'article',
        DOI: '10.1101/2024.04.01.24305123',
        URL: 'https://www.medrxiv.org/content/10.1101/2024.04.01.24305123v1'
      })
    ).toMatchObject({ isPreprint: true, server: 'medRxiv' })

    expect(
      detectPreprint({ id: '3', type: 'article', DOI: '10.48550/arXiv.2507.19530' })
    ).toMatchObject({ isPreprint: true, server: 'arXiv' })

    expect(
      detectPreprint({ id: '4', type: 'document', URL: 'https://arxiv.org/abs/2501.00001' })
    ).toMatchObject({ isPreprint: true, server: 'arXiv' })

    expect(
      detectPreprint({ id: '5', type: 'article', DOI: '10.21203/rs.3.rs-123456/v1' })
    ).toMatchObject({ isPreprint: true, server: 'Research Square' })

    expect(
      detectPreprint({ id: '6', type: 'article', DOI: '10.2139/ssrn.4567890' })
    ).toMatchObject({ isPreprint: true, server: 'SSRN' })

    expect(
      detectPreprint({ id: '7', type: 'article', DOI: '10.31234/osf.io/abcde' })
    ).toMatchObject({ isPreprint: true, server: 'PsyArXiv' })

    expect(
      detectPreprint({ id: '8', type: 'article', DOI: '10.31219/osf.io/fghij' })
    ).toMatchObject({ isPreprint: true, server: 'OSF Preprints' })

    expect(
      detectPreprint({ id: '9', type: 'article', DOI: '10.26434/chemrxiv-2025-xyz' })
    ).toMatchObject({ isPreprint: true, server: 'ChemRxiv' })
  })

  it('detects Crossref posted-content, OpenAlex preprint, and CSL genre Preprint', () => {
    expect(
      detectPreprint(
        { id: 'cr', type: 'article', DOI: '10.9999/custom-preprint' },
        { crossref: { type: 'posted-content', institution: [{ name: 'bioRxiv' }] } }
      )
    ).toMatchObject({ isPreprint: true, server: 'bioRxiv' })

    expect(
      detectPreprint(
        { id: 'oa', type: 'article', DOI: '10.9999/oa-preprint' },
        { openalex: { type: 'preprint' } }
      )
    ).toMatchObject({ isPreprint: true, matchedBy: ['openalex-type'] })

    expect(
      detectPreprint({ id: 'dc', type: 'article', genre: 'Preprint' })
    ).toMatchObject({ isPreprint: true, matchedBy: ['csl-genre'] })
  })

  it('does not false-positive on CSHL peer-reviewed journal DOIs', () => {
    const det = detectPreprint({
      id: 'gr',
      type: 'article-journal',
      DOI: '10.1101/gr.276543.121',
      'container-title': 'Genome Research'
    })
    expect(det.isPreprint).toBe(false)
  })

  it('extracts published links from Crossref is-preprint-of and OpenAlex journal locations only', () => {
    const links = extractPublishedVersionLinks({
      ownDoi: '10.1101/2024.01.01.111111',
      crossref: {
        relation: {
          'is-preprint-of': [{ 'id-type': 'doi', id: 'https://doi.org/10.1038/s41586-024-00001-1' }]
        }
      },
      openalex: {
        primary_location: {
          doi: '10.1101/2024.01.01.111111',
          source: { type: 'repository', display_name: 'bioRxiv' }
        },
        locations: [
          {
            doi: '10.1038/s41586-024-00001-1',
            version: 'publishedVersion',
            landing_page_url: 'https://www.nature.com/articles/s41586-024-00001-1',
            source: { type: 'journal', display_name: 'Nature' }
          },
          {
            doi: '10.48550/arXiv.2401.00001',
            source: { type: 'repository', display_name: 'arXiv' }
          }
        ]
      }
    })

    expect(links.dois).toEqual(['10.1038/s41586-024-00001-1'])
    expect(links.urls).toEqual(['https://www.nature.com/articles/s41586-024-00001-1'])
  })

  it('validates candidate published versions and always requires confirmation', () => {
    const preprint: CslItem = {
      id: 'pre-1',
      type: 'article',
      title: 'Neural verification of Arabic scholarly citations',
      author: [{ family: 'Al-Ghamdi', given: 'Tariq' }, { family: 'Smith', given: 'Jane' }],
      DOI: '10.48550/arXiv.2501.12345',
      'container-title': 'arXiv'
    }

    const published: CslItem = {
      id: 'pub-1',
      type: 'article-journal',
      title: 'Neural verification of Arabic scholarly citations: a benchmark',
      author: [{ family: 'الغامدي', given: 'طارق' }, { family: 'Smith', given: 'Jane' }],
      DOI: '10.1145/1234567.1234568',
      'container-title': 'Journal of Scholarly Informatics',
      URL: 'https://dl.acm.org/doi/10.1145/1234567.1234568'
    }

    // Also test Latin transliteration prefix normalization (Al-Ghamdi vs Ghamdi).
    const latinPublished: CslItem = {
      ...published,
      author: [{ family: 'Ghamdi', given: 'T.' }, { family: 'Smith', given: 'J.' }]
    }

    const validation = validatePublishedCandidate(preprint, latinPublished)
    expect(validation.passed).toBe(true)
    expect(validation.authorOverlap).toBe(1)
    expect(validation.doiDiffers).toBe(true)
    expect(validation.publishedIsPreprint).toBe(false)

    const suggestion = buildPreprintUpgradeSuggestion(preprint, latinPublished)
    expect(suggestion).not.toBeNull()
    expect(suggestion!.requiresConfirmation).toBe(true)
    expect(suggestion!.kind).toBe('preprint-upgrade')
    expect(suggestion!.publishedDoi).toBe('10.1145/1234567.1234568')
  })

  it('rejects mismatched titles, mismatched authors, and preprint-to-preprint swaps', () => {
    const preprint: CslItem = {
      id: 'pre-2',
      type: 'article',
      title: 'Clinical outcomes in hypertension trials',
      author: [{ family: 'Patel', given: 'Maya' }],
      DOI: '10.1101/2024.05.01.555555'
    }

    const wrongPaper: CslItem = {
      id: 'pub-wrong',
      type: 'article-journal',
      title: 'Quantum algorithms for prime factorization',
      author: [{ family: 'Zhang', given: 'Wei' }],
      DOI: '10.1000/unrelated'
    }
    expect(validatePublishedCandidate(preprint, wrongPaper).passed).toBe(false)
    expect(buildPreprintUpgradeSuggestion(preprint, wrongPaper)).toBeNull()

    const otherPreprint: CslItem = {
      id: 'pre-other',
      type: 'article',
      title: 'Clinical outcomes in hypertension trials',
      author: [{ family: 'Patel', given: 'Maya' }],
      DOI: '10.21203/rs.3.rs-99999/v1'
    }
    const preCheck = validatePublishedCandidate(preprint, otherPreprint)
    expect(preCheck.publishedIsPreprint).toBe(true)
    expect(preCheck.passed).toBe(false)
  })
})
