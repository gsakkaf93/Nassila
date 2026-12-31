import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CslItem } from '../../src/engine/types'

const resolveDoiWithSignals = vi.fn()
const resolveDoiOrgCslJson = vi.fn()
const resolveOpenAlexDoiWithSignals = vi.fn()
const resolveOpenAlexPmidWithSignals = vi.fn()
const resolvePubMedByDoi = vi.fn()
const resolvePmid = vi.fn()
const pmcidToPmid = vi.fn()
const searchPubMed = vi.fn()
const isDataCiteDoi = vi.fn()
const resolveDataCiteDoiWithSignals = vi.fn()
const searchDataCite = vi.fn()
const searchOpenAlexDetailed = vi.fn()
const searchCrossRefDetailed = vi.fn()
const searchEuropePmc = vi.fn()

vi.mock('../../src/engine/resolver/openalex', () => ({
  resolveOpenAlexDoiWithSignals: (...args: unknown[]) => resolveOpenAlexDoiWithSignals(...args),
  resolveOpenAlexPmidWithSignals: (...args: unknown[]) => resolveOpenAlexPmidWithSignals(...args),
  searchOpenAlexDetailed: (...args: unknown[]) => searchOpenAlexDetailed(...args)
}))

vi.mock('../../src/engine/resolver/pubmed', () => ({
  resolvePubMedByDoi: (...args: unknown[]) => resolvePubMedByDoi(...args),
  resolvePmid: (...args: unknown[]) => resolvePmid(...args),
  pmcidToPmid: (...args: unknown[]) => pmcidToPmid(...args),
  searchPubMed: (...args: unknown[]) => searchPubMed(...args)
}))

vi.mock('../../src/engine/resolver/datacite', () => ({
  isDataCiteDoi: (...args: unknown[]) => isDataCiteDoi(...args),
  resolveDataCiteDoiWithSignals: (...args: unknown[]) => resolveDataCiteDoiWithSignals(...args),
  searchDataCite: (...args: unknown[]) => searchDataCite(...args)
}))

vi.mock('../../src/engine/resolver/crossref', () => ({
  resolveDoiWithSignals: (...args: unknown[]) => resolveDoiWithSignals(...args),
  resolveDoiOrgCslJson: (...args: unknown[]) => resolveDoiOrgCslJson(...args),
  searchCrossRefDetailed: (...args: unknown[]) => searchCrossRefDetailed(...args)
}))

vi.mock('../../src/engine/resolver/europepmc', () => ({
  searchEuropePmc: (...args: unknown[]) => searchEuropePmc(...args)
}))

import { alignMetadata, bibliographySupportsRegistryTitle, resolveRegistry } from '../../src/engine/manuscript/verify'

function item(partial: Partial<CslItem> & { id: string }): CslItem {
  return {
    type: 'article-journal',
    id: partial.id,
    title: partial.title ?? 'Example study',
    ...partial
  }
}

describe('resolveRegistry multi-registry fallbacks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resolveDoiWithSignals.mockResolvedValue({ item: null })
    resolveDoiOrgCslJson.mockResolvedValue({ item: null })
    resolveOpenAlexDoiWithSignals.mockResolvedValue({ item: null })
    resolveOpenAlexPmidWithSignals.mockResolvedValue({ item: null })
    resolveDataCiteDoiWithSignals.mockResolvedValue({ item: null })
    searchCrossRefDetailed.mockResolvedValue({ items: [], works: [] })
    searchOpenAlexDetailed.mockResolvedValue({ items: [], works: [] })
    searchPubMed.mockResolvedValue([])
    searchDataCite.mockResolvedValue([])
    searchEuropePmc.mockResolvedValue({ items: [] })
    isDataCiteDoi.mockReturnValue(false)
  })

  it('falls back from Crossref miss to OpenAlex DOI lookup', async () => {
    resolveOpenAlexDoiWithSignals.mockResolvedValue({ item: item({ id: 'oa-1', DOI: '10.1234/oa' }) })

    const result = await resolveRegistry(item({ id: 'u1', DOI: '10.1234/oa' }))

    expect(result.l1.status).toBe('pass')
    expect(result.source).toBe('openalex')
    expect(resolveOpenAlexDoiWithSignals).toHaveBeenCalledWith('10.1234/oa')
  })

  it('falls back from Crossref and OpenAlex miss to PubMed DOI lookup', async () => {
    resolvePubMedByDoi.mockResolvedValue(item({ id: 'pm-1', DOI: '10.1234/pm', PMID: '12345678' }))

    const result = await resolveRegistry(item({ id: 'u2', DOI: '10.1234/pm' }))

    expect(result.l1.status).toBe('pass')
    expect(result.source).toBe('pubmed')
    expect(resolvePubMedByDoi).toHaveBeenCalledWith('10.1234/pm')
  })

  it('tries PMID when DOI resolution fails but PMID is present', async () => {
    resolvePubMedByDoi.mockResolvedValue(null)
    resolvePmid.mockResolvedValue(item({ id: 'pm-2', PMID: '87654321' }))

    const result = await resolveRegistry(item({ id: 'u3', DOI: '10.bad/doi', PMID: '87654321' }))

    expect(result.l1.status).toBe('pass')
    expect(result.source).toBe('pubmed')
    expect(resolvePmid).toHaveBeenCalled()
  })

  it('falls back from PubMed miss to OpenAlex PMID lookup', async () => {
    resolvePmid.mockResolvedValue(null)
    resolveOpenAlexPmidWithSignals.mockResolvedValue({ item: item({ id: 'oa-pm', PMID: '11223344' }) })

    const result = await resolveRegistry(item({ id: 'u4', PMID: '11223344' }))

    expect(result.l1.status).toBe('pass')
    expect(result.source).toBe('openalex')
    expect(resolveOpenAlexPmidWithSignals).toHaveBeenCalledWith('11223344')
  })

  it('maps PMCID to PMID and resolves PubMed in L1', async () => {
    pmcidToPmid.mockResolvedValue('41680725')
    resolvePmid.mockResolvedValue(item({
      id: 'pmc-pubmed',
      PMID: '41680725',
      title: 'Canonical PubMed title for PMC12919426'
    }))

    const result = await resolveRegistry(item({
      id: 'pmc-only',
      PMCID: 'PMC12919426',
      URL: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12919426/'
    }))

    expect(result).toMatchObject({ source: 'pubmed', l1: { status: 'pass' } })
    expect(pmcidToPmid).toHaveBeenCalledWith('PMC12919426')
    expect(resolvePmid).toHaveBeenCalledWith('41680725')
  })

  it('uses DataCite for arXiv DOI without upgrading preprint identity', async () => {
    isDataCiteDoi.mockReturnValue(true)
    resolveDataCiteDoiWithSignals.mockResolvedValue({
      item: item({
        id: 'datacite-arxiv',
        type: 'article',
        DOI: '10.48550/arXiv.2507.19530',
        version: 'v2',
        genre: 'Preprint'
      })
    })

    const result = await resolveRegistry(item({
      id: 'arxiv',
      type: 'article',
      DOI: '10.48550/arXiv.2507.19530',
      version: 'v2',
      genre: 'Preprint'
    }))

    expect(result.source).toBe('datacite')
    expect(result.canonical).toMatchObject({
      type: 'article',
      DOI: '10.48550/arXiv.2507.19530',
      version: 'v2'
    })
    expect(resolveDoiWithSignals).not.toHaveBeenCalled()
  })

  it('supports Arabic DOI titles without false doiTitleConflict and detects retraction signals', async () => {
    expect(
      bibliographySupportsRegistryTitle(
        'إبراهيم، منى طه. (2017). الجودة في التعليم الإلكتروني: الخبرات العالمية المعاصرة. https://doi.org/10.21608/jeed.2017.290941',
        'الجودة في التعليم الالكتروني: الخبرات العالمية المعاصره'
      )
    ).toBe(true)

    resolveDoiWithSignals.mockResolvedValue({
      item: item({ id: 'cr-retracted', DOI: '10.1016/S0140-6736(20)31180-6', title: 'Retracted Lancet Study' }),
      crossrefWork: {
        DOI: '10.1016/S0140-6736(20)31180-6',
        type: 'journal-article',
        'updated-by': [{ type: 'retraction', label: 'Retraction', DOI: '10.1016/S0140-6736(20)31324-6' }]
      }
    })
    resolveOpenAlexDoiWithSignals.mockResolvedValue({
      item: item({ id: 'oa-retracted', DOI: '10.1016/S0140-6736(20)31180-6', PMCID: 'PMC7255709' }),
      openalexWork: { is_retracted: true }
    })

    const res = await resolveRegistry(item({ id: 'u-ret', DOI: '10.1016/S0140-6736(20)31180-6' }))
    expect(res.l1.status).toBe('pass')
    expect(res.retraction?.status).toBe('retracted')
    expect(res.retraction?.source).toBe('combined')
    expect(res.canonical?.PMCID).toBe('PMC7255709')
  })

  it('does not warn in alignMetadata when userItem omits volume or page, but flags real mismatches', async () => {
    const canonical = item({
      title: 'Global antimicrobial resistance',
      issued: { 'date-parts': [[2022]] },
      volume: '399',
      page: '629-655'
    })
    const userWithoutVolPage = item({
      title: 'Global antimicrobial resistance',
      issued: { 'date-parts': [[2022]] }
    })
    const clean = await alignMetadata(userWithoutVolPage, canonical, 'openalex')
    expect(clean.l2.status).toBe('pass')

    const userWrongVol = item({
      title: 'Global antimicrobial resistance',
      issued: { 'date-parts': [[2022]] },
      volume: '400',
      page: '629-655'
    })
    const warned = await alignMetadata(userWrongVol, canonical, 'crossref')
    expect(warned.l2.status).toBe('warn')
    expect(warned.mismatchedFields).toContain('volume')

    const vancouverShort = item({
      title: 'Global antimicrobial resistance',
      issued: { 'date-parts': [[2022]] },
      volume: 'Volume 399',
      page: '629–55'
    })
    const shortRes = await alignMetadata(vancouverShort, canonical, 'crossref')
    expect(shortRes.l2.status).toBe('pass')
  })
})
