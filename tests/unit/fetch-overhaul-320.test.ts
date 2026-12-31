import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanDoi,
  hybridTitleSimilarity,
  normalizeComparableText
} from '../../src/engine/shared/text'
import {
  classifyFetchError,
  fetchJsonDetailed,
  parseRetryAfterMs,
  readTextResponse,
  resetHostRateLimiters
} from '../../src/engine/network/http'
import {
  isOpenAlexSearchBlocked,
  normalizeOpenAlexTypeFilter,
  resetOpenAlexCircuitBreaker,
  resolveOpenAlexDoiWithSignals,
  searchOpenAlexDetailed
} from '../../src/engine/resolver/openalex'
import { resolvePmidsBatch, searchPubMed } from '../../src/engine/resolver/pubmed'
import { cleanIdentifier, detectIdentifierType } from '../../src/engine/resolver/index'
import { parsePlainText } from '../../src/engine/parser/plain-text'
import { bibEntriesFromDocumentIr } from '../../src/engine/manuscript/ir-adapter'
import {
  collectOaPdfCandidates,
  extractBiorxivMedrxivPdfUrls
} from '../../src/engine/manuscript/masdar-auto'
import { looksLikeBotOrPaywallStub } from '../../src/engine/manuscript/audit-runner'
import {
  buildSharhLiteSummary,
  evaluateSubmissionPreflight
} from '../../src/engine/manuscript/sharh-lite'
import { verifyUnifiedRegistryWithPatches } from '../../src/engine/verifier/verify-and-apply'
import * as verifyMod from '../../src/engine/manuscript/verify'
import type { AuditReport, CitationFinding } from '../../src/engine/manuscript/types'
import type { CslItem } from '../../src/engine/types'
import { buildSimpleIr } from '../fixtures/ir-fixture'

function jsonResp(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers }
  })
}

describe('3.2.0 DOI balancing & Unicode/Arabic title similarity', () => {
  it('preserves balanced parentheses in Elsevier/Lancet DOIs while stripping unbalanced punctuation', () => {
    expect(cleanDoi('https://doi.org/10.1016/S0140-6736(20)31180-6')).toBe('10.1016/S0140-6736(20)31180-6')
    expect(cleanDoi('(https://doi.org/10.1016/S0140-6736(15)60266-5).')).toBe('10.1016/S0140-6736(15)60266-5')
    expect(cleanDoi('doi:10.1038/s41586-020-2649-2.')).toBe('10.1038/s41586-020-2649-2')
  })

  it('normalizes Arabic orthographic variants and never returns 1.0 for empty strings', () => {
    expect(hybridTitleSimilarity('', '')).toBe(0)
    expect(hybridTitleSimilarity('!!!', '???')).toBe(0)
    expect(hybridTitleSimilarity('<i>Escherichia coli</i> resistance', 'Escherichia coli resistance')).toBe(1)

    const arA = 'مقررات التعليم الالكتروني بين صناعة المحتوى ودمقرطة المعلومات'
    const arB = 'مقررات التعليم الإلكتروني بين صناعه المحتوى ودمقرطه المعلومات'
    expect(hybridTitleSimilarity(arA, arB)).toBeGreaterThan(0.95)
    expect(normalizeComparableText('الجودة في التعليم الإلكتروني')).toContain('جوده')
  })
})

describe('3.2.0 plain-text parser & IR adapter repairs', () => {
  it('parses balanced Lancet DOI, bare arXiv ID, IEEE quoted title, ISBN, and Arabic-Indic years/honorifics', async () => {
    const en08 = await parsePlainText(
      'Mehra, M. R., Desai, S. S. (2020). Hydroxychloroquine or chloroquine. The Lancet. https://doi.org/10.1016/S0140-6736(20)31180-6'
    )
    expect(en08.items[0]?.DOI).toBe('10.1016/S0140-6736(20)31180-6')

    const en04 = await parsePlainText(
      'Vaswani, A., Shazeer, N. (2017). Attention Is All You Need. arXiv:1706.03762'
    )
    expect(en04.items[0]?.DOI).toBe('10.48550/arXiv.1706.03762')
    expect(en04.items[0]?.type).toBe('article')
    expect(en04.items[0]?.genre).toBe('Preprint')

    const en03 = await parsePlainText(
      'K. He, X. Zhang, S. Ren, and J. Sun, "Deep Residual Learning for Image Recognition," in Proceedings of CVPR, 2016, pp. 770-778.'
    )
    expect(en03.items[0]?.title).toBe('Deep Residual Learning for Image Recognition')
    expect(en03.items[0]?.author?.length).toBeGreaterThanOrEqual(4)

    const en06 = await parsePlainText(
      'Pearl, J. (2009). Causality: Models, Reasoning, and Inference. Cambridge University Press. ISBN: 9780521895606.'
    )
    expect(en06.items[0]?.ISBN).toBe('9780521895606')

    const ar03 = await parsePlainText(
      'بوعندل، باسم، وقموح، ناجية. (٢٠٢١). مقررات التعليم الالكتروني بين صناعة المحتوى. مجلة المعيار، ٢٥، ٨٣٦-٨٦٣.'
    )
    expect(ar03.items[0]?.issued?.['date-parts']).toEqual([[2021]])
    expect(ar03.items[0]?.title).toContain('مقررات التعليم')

    const ar07 = await parsePlainText(
      'أ.د. ميسون باقر مهدي. (2026). التحديات التربوية والاخلاقية لتطبيقات الذكاء الاصطناعي. التعليم في عصر الذكاء الاصطناعي، 1-16.'
    )
    expect(ar07.items[0]?.title).toContain('التحديات التربوية')

    const ar10 = await parsePlainText(
      'السقاف، سالم عمر. (٢٠٢٣). واقع استخدام المختبرات الافتراضية [رسالة ماجستير غير منشورة]. كلية التربية، جامعة عدن.'
    )
    expect(ar10.items[0]?.type).toBe('thesis')
    expect(ar10.items[0]?.issued?.['date-parts']).toEqual([[2023]])
  })

  it('repairs truncated IR DOI, range-artifact year, and [cited ...] title from raw reference text', async () => {
    const ir = buildSimpleIr({
      references: [
        {
          key: 'ref-20',
          raw: 'Smith J. (2011). Landmark trial in oncology. The Lancet. https://doi.org/10.1016/S0140-6736(11)60266-5',
          title: 'Landmark trial in oncology',
          doi: '10.1016/s0140-6736(11',
          year: '2011'
        },
        {
          key: 'ref-4',
          raw: 'Naghavi M. Global burden of bacterial antimicrobial resistance 1990–2021: a systematic analysis. Lancet. 2024;404:1199-1226.',
          title: 'Global burden of bacterial antimicrobial resistance 1990–2021: a systematic analysis',
          year: '1990'
        },
        {
          key: 'ref-10',
          raw: 'World Health Organization. [cited 2025 Aug 7]. Antimicrobial resistance global factsheet. Geneva: WHO; 2024.',
          title: '[cited 2025 Aug 7]',
          year: '2024'
        }
      ]
    })

    const entries = await bibEntriesFromDocumentIr(ir)
    expect(entries[0]?.item?.DOI).toBe('10.1016/S0140-6736(11)60266-5')
    expect(entries[1]?.item?.issued?.['date-parts']).toEqual([[2024]])
    expect(entries[2]?.item?.title).not.toMatch(/cited/i)
  })
})

describe('3.2.0 HTTP resilience, OpenAlex circuit breaker, PubMed batching & identifier detection', () => {
  beforeEach(() => {
    resetHostRateLimiters()
    resetOpenAlexCircuitBreaker()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    resetHostRateLimiters()
    resetOpenAlexCircuitBreaker()
  })

  it('parses Retry-After and classifies structured Rust net_proxy prefixes', () => {
    expect(parseRetryAfterMs('2')).toBe(2000)
    expect(parseRetryAfterMs('999')).toBe(15000)
    expect(classifyFetchError('https://x.test', new Error('ssrf: Private network')).kind).toBe('ssrf_blocked')
    expect(classifyFetchError('http://x.test', new Error('http_disallowed: Only HTTP(S)')).kind).toBe('http_disallowed')
    expect(classifyFetchError('https://x.test', new Error('timeout: timed out')).kind).toBe('timeout')
    expect(classifyFetchError('https://x.test', new Error('too_large: Response exceeded 100 bytes')).kind).toBe('too_large')
  })

  it('aborts hung response body reads on timeout', async () => {
    const neverEndingStream = new ReadableStream({
      start() {
        // intentionally never enqueues or closes
      }
    })
    const hangingResponse = new Response(neverEndingStream, { status: 200 })
    await expect(readTextResponse(hangingResponse, { timeoutMs: 30 })).rejects.toThrow(/timed out/i)
  })

  it('trips OpenAlex search 429 budget circuit breaker while keeping singleton DOI lookup active', async () => {
    expect(normalizeOpenAlexTypeFilter('article-journal')).toBe('article')

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('/works?search=')) {
        return jsonResp({ error: 'Insufficient budget: $0 remaining' }, 429)
      }
      if (url.includes('/works/doi:')) {
        return jsonResp({
          id: 'https://openalex.org/W12345',
          doi: 'https://doi.org/10.1016/S0140-6736(20)31180-6',
          title: 'Hydroxychloroquine trial',
          publication_year: 2020,
          is_retracted: true,
          ids: { pmcid: 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7255709' }
        })
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const first = await searchOpenAlexDetailed('covid trial', 'article-journal', 5)
    expect(first.items).toEqual([])
    expect(first.diagnostic?.kind).toBe('rate_limited')
    expect(isOpenAlexSearchBlocked()).toBe(true)

    // Second search must NOT hit network at all.
    const callsBefore = fetchMock.mock.calls.length
    const second = await searchOpenAlexDetailed('another query', undefined, 5)
    expect(second.items).toEqual([])
    expect(fetchMock.mock.calls.length).toBe(callsBefore)

    // Singleton DOI lookup still succeeds and extracts PMCID + retraction flag!
    const singleton = await resolveOpenAlexDoiWithSignals('10.1016/S0140-6736(20)31180-6')
    expect(singleton.item?.PMCID).toBe('PMC7255709')
    expect(singleton.openalexWork?.is_retracted).toBe(true)
  })

  it('batches PubMed esummary calls, splits multi-word surnames, and retries unquoted on 0 exact hits', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('esearch.fcgi')) {
        if (url.includes('%22')) {
          return jsonResp({ esearchresult: { idlist: [] } })
        }
        return jsonResp({ esearchresult: { idlist: ['11111111', '22222222'] } })
      }
      if (url.includes('esummary.fcgi')) {
        return jsonResp({
          result: {
            '11111111': {
              uid: '11111111',
              title: 'Antimicrobial resistance in Yemen',
              authors: [{ name: 'Al Serouri A', authtype: 'Author' }],
              source: 'J Infect',
              fulljournalname: 'Journal of Infection',
              volume: '10',
              issue: '2',
              pages: '1-8',
              pubdate: '2022',
              sortpubdate: '2022/01/01 00:00',
              articleids: [{ idtype: 'doi', value: '10.1000/yemen.1' }]
            },
            '22222222': {
              uid: '22222222',
              title: 'Second batched study',
              authors: [{ name: 'van der Berg JM', authtype: 'Author' }],
              source: 'J Med',
              fulljournalname: 'Journal of Medicine',
              volume: '5',
              issue: '1',
              pages: '9-12',
              pubdate: '2023',
              sortpubdate: '2023/01/01 00:00',
              articleids: []
            }
          }
        })
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const items = await searchPubMed({
      id: 'q1',
      type: 'article-journal',
      title: 'Antimicrobial resistance in Yemen: subtitle',
      issued: { 'date-parts': [[2022]] }
    })

    const esummaryCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('esummary.fcgi'))
    expect(esummaryCalls).toHaveLength(1)
    expect(items).toHaveLength(2)
    expect(items[0]?.author?.[0]).toEqual({ family: 'Al Serouri', given: 'A' })
    expect(items[1]?.author?.[0]).toEqual({ family: 'van der Berg', given: 'JM' })

    const batchDirect = await resolvePmidsBatch(['11111111', '22222222'])
    expect(batchDirect).toHaveLength(2)
  })

  it('detects arXiv identifiers and tightens PMCID/PMID boundaries', () => {
    expect(detectIdentifierType('arXiv:1706.03762')).toBe('arxiv')
    expect(detectIdentifierType('1706.03762v5')).toBe('arxiv')
    expect(cleanIdentifier('arXiv:1706.03762v5', 'arxiv')).toBe('1706.03762v5')
    expect(detectIdentifierType('42')).toBe('unknown')
    expect(detectIdentifierType('my-pmcid-test')).toBe('unknown')
    expect(fetchJsonDetailed).toBeTypeOf('function')
  })
})

describe('3.2.0 verify-and-apply pass-2 efficiency, Masdar Auto & Sharh-lite Tasnif summary', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('re-verifies only modified rows in pass 2 and forwards retraction signals', async () => {
    const spy = vi.spyOn(verifyMod, 'registryCheckOneItem').mockImplementation(async (item: CslItem) => {
      if (item.id === 'c1') {
        return {
          citationId: 'c1',
          l1: { status: 'pass' },
          l2: { status: 'warn', reasons: ['Year mismatch'] },
          source: 'crossref',
          mismatches: item.issued?.['date-parts']?.[0]?.[0] === 2020
            ? []
            : [{ id: 'm1', citationId: 'c1', field: 'year', userValue: '2019', canonicalValue: '2020', source: 'crossref' }],
          retraction: { status: 'retracted', source: 'openalex', label: 'Retracted' }
        }
      }
      return {
        citationId: item.id,
        l1: { status: 'pass' },
        l2: { status: 'pass' },
        source: 'crossref',
        mismatches: []
      }
    })

    const citations: CslItem[] = [
      { id: 'c1', type: 'article-journal', title: 'Study 1', DOI: '10.1000/1', issued: { 'date-parts': [[2019]] } },
      { id: 'c2', type: 'article-journal', title: 'Study 2', DOI: '10.1000/2', issued: { 'date-parts': [[2021]] } },
      { id: 'c3', type: 'article-journal', title: 'Study 3', DOI: '10.1000/3', issued: { 'date-parts': [[2022]] } }
    ]

    const res = await verifyUnifiedRegistryWithPatches(citations, 50)
    // Pass 1 checked 3 rows, pass 2 checked ONLY the 1 modified row (c1) -> total 4 calls (not 6!).
    expect(spy).toHaveBeenCalledTimes(4)
    expect(res.layersByCitationId.c1?.retraction?.status).toBe('retracted')
    expect(res.nextCitations[0]?.issued?.['date-parts']).toEqual([[2020]])
  })

  it('broadens Masdar Auto OA candidates and rejects Springer/BMC bot-challenge HTML stubs', async () => {
    expect(
      extractBiorxivMedrxivPdfUrls({ DOI: '10.1101/2020.04.14.20062463', 'container-title': 'medRxiv' })
    ).toEqual(['https://www.medrxiv.org/content/10.1101/2020.04.14.20062463.full.pdf'])
    expect(extractBiorxivMedrxivPdfUrls({ DOI: '10.1101/gr.276123.121' })).toEqual([])

    const { candidates, discoveredPmcid } = await collectOaPdfCandidates(
      { DOI: '10.1186/s12909-025-07129-3' },
      {
        unpaywallEmail: 'user@uni.edu',
        signal: new AbortController().signal,
        fetchOpenAlexOa: vi.fn().mockResolvedValue({
          pdfUrl: 'https://publisher.example/main.pdf',
          extraPdfUrls: ['https://repo.uni.edu/green-oa.pdf'],
          pmcid: 'PMC11896637'
        }),
        fetchUnpaywall: vi.fn().mockResolvedValue({
          is_oa: true,
          best_oa_location: { url_for_pdf: 'https://publisher.example/main.pdf' },
          oa_locations: [{ host_type: 'repository', url_for_pdf: 'https://europepmc.org/articles/pmc11896637?pdf=render' }]
        })
      }
    )

    expect(discoveredPmcid).toBe('PMC11896637')
    expect(candidates.some((c) => c.url === 'https://repo.uni.edu/green-oa.pdf')).toBe(true)
    expect(candidates.some((c) => c.source === 'europe_pmc' && c.url.includes('PMC11896637'))).toBe(true)
    expect(candidates.some((c) => c.source === 'unpaywall' && c.url.includes('pmc11896637'))).toBe(true)

    const springerStub =
      '<html><head><title>Redirecting</title></head><body><script>window.location="/challenge"</script>Please enable JavaScript and cookies to continue.</body></html>'
    expect(looksLikeBotOrPaywallStub(springerStub, 'Redirecting Please enable JavaScript and cookies to continue.', 'https://link.springer.com/article/10.1186/x', 200)).toBe(true)

    const realArticleHtml =
      `<html><head><title>Antimicrobial Resistance Study</title></head><body><article>${'Clinical microbiology study methods and patient outcomes across participating hospitals. '.repeat(10)}</article></body></html>`
    expect(looksLikeBotOrPaywallStub(realArticleHtml, 'Clinical microbiology study methods and patient outcomes across participating hospitals. '.repeat(10), 'https://europepmc.org/article/PMC123', 200)).toBe(false)
  })

  it('aggregates Tasnif summary in Sharh-lite and warns in preflight when references are retracted', () => {
    const finding: CitationFinding = {
      bibKey: '1',
      inTextSpans: [],
      resolvedItem: {
        id: '1',
        type: 'article-journal',
        title: 'Retracted study',
        DOI: '10.1016/S0140-6736(20)31180-6',
        issued: { 'date-parts': [[2020]] },
        author: [{ family: 'Mehra', given: 'M' }]
      },
      referenceIntegrityRisk: 'locator_ok',
      layers: {
        registry: { status: 'pass' },
        metadata: { status: 'pass' },
        passage: { status: 'pass' }
      },
      l3Coverage: 'abstract_only_closed',
      evidence: [],
      greyTags: [],
      retraction: { status: 'retracted', source: 'combined', label: 'Retracted' },
      userAction: { kind: 'none' }
    }
    const report: AuditReport = {
      manuscript: { wordCount: 500, sourceFormat: 'docx' },
      template: { id: 'imrad', name: 'IMRAD', strict: false },
      grounding: { enabled: false, modelId: 'none', checkpoint: 'none', runner: 'none' },
      citationMapping: { matched: 1, ambiguous: 0, unmatched: 0 },
      findings: [finding],
      checklist: [],
      sources: [],
      generatedAt: '2026-12-30T00:00:00.000Z',
      appVersion: '3.2.0',
      promptContractVersion: 'sanad-grounding-v1',
      networkStatus: 'online'
    }

    const summary = buildSharhLiteSummary(report, {
      disciplineProfile: 'stem_clinical',
      manuscriptAuthors: ['M. Mehra']
    })
    expect(summary.tasnifSummary?.retractedCount).toBe(1)
    expect(summary.tasnifSummary?.citationAge.datedCount).toBe(1)
    expect(summary.tasnifSummary?.citationAge.profile).toBe('stem_clinical')
    expect(summary.tasnifSummary?.selfCitation.manuscriptAuthorsConfigured).toBe(true)
    expect(summary.tasnifSummary?.selfCitation.exactCount).toBe(1)
    expect(summary.nextActions.some((a) => /retracted/i.test(a))).toBe(true)

    const preflight = evaluateSubmissionPreflight(report)
    expect(preflight.warnings.some((w) => /retracted/i.test(w))).toBe(true)
  })

  it('rejects same-year different-author false merges in enhanceCitationsOnline', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('api.crossref.org')) {
        return jsonResp({
          message: {
            items: [
              {
                DOI: '10.1000/wrong-author',
                type: 'journal-article',
                title: ['Clinical outcomes of antimicrobial stewardship programs in tertiary hospitals'],
                author: [{ family: 'Williams', given: 'R' }],
                published: { 'date-parts': [[2023]] }
              }
            ]
          }
        })
      }
      return jsonResp({ results: [], esearchresult: { idlist: [] }, resultList: { result: [] } })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { enhanceCitationsOnline } = await import('../../src/engine/autocorrect/enhance')
    const input: CslItem = {
      id: 'li-2023',
      type: 'article-journal',
      title: 'Clinical outcomes of antimicrobial stewardship programs in community clinics',
      author: [{ family: 'Li', given: 'J' }],
      issued: { 'date-parts': [[2023]] }
    }
    const { enhanced, log } = await enhanceCitationsOnline([input])
    expect(enhanced[0]?.DOI).toBeUndefined()
    expect(log).toEqual([])
    vi.unstubAllGlobals()
  })

  it('rejects readTextResponse timeout even if a hung stream ignores cancel()', async () => {
    const stubbornStream = new ReadableStream({
      start() {},
      cancel() {
        return new Promise(() => {})
      }
    })
    const resp = new Response(stubbornStream, { status: 200 })
    await expect(readTextResponse(resp, { timeoutMs: 25 })).rejects.toThrow(/timed out/i)
  })

  it('prefers matching author/year/journal over different-author or erratum candidates in enhanceCitationsOnline', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('api.crossref.org') && url.includes('Sepsis')) {
        return jsonResp({
          message: {
            items: [
              // Listed FIRST by Crossref, exact same title, different author & journal & ±1y
              {
                DOI: '10.33883/jms.v18i2.269',
                type: 'journal-article',
                title: ['The Third International Consensus Definitions for Sepsis and Septic Shock (Sepsis-3)'],
                author: [{ family: 'Rather', given: 'ZA' }],
                'container-title': ['Journal of Medical Sciences'],
                published: { 'date-parts': [[2015]] }
              },
              {
                DOI: '10.1001/jama.2016.0287',
                type: 'journal-article',
                title: ['The Third International Consensus Definitions for Sepsis and Septic Shock (Sepsis-3)'],
                author: [{ family: 'Singer', given: 'M' }],
                'container-title': ['JAMA'],
                published: { 'date-parts': [[2016]] }
              }
            ]
          }
        })
      }
      if (url.includes('api.crossref.org') && url.includes('TRIPOD')) {
        return jsonResp({
          message: {
            items: [
              {
                DOI: '10.1136/bmj.q902',
                type: 'journal-article',
                title: ['Correction: TRIPOD+AI statement: updated guidance for reporting clinical prediction models'],
                author: [{ family: 'Collins', given: 'GS' }],
                'container-title': ['BMJ'],
                published: { 'date-parts': [[2024]] }
              },
              {
                DOI: '10.1136/bmj-2023-078378',
                type: 'journal-article',
                title: ['TRIPOD+AI statement: updated guidance for reporting clinical prediction models'],
                author: [{ family: 'Collins', given: 'GS' }],
                'container-title': ['BMJ'],
                published: { 'date-parts': [[2024]] }
              }
            ]
          }
        })
      }
      if (url.includes('api.crossref.org') && url.includes('Acute')) {
        return jsonResp({
          message: {
            items: [
              {
                DOI: '10.1016/s0749-0704(21)00004-x',
                type: 'journal-article',
                title: ['Acute kidney injury'],
                author: [{ family: 'Ostermann', given: 'M' }],
                'container-title': ['Critical Care Clinics'],
                published: { 'date-parts': [[2021]] }
              }
            ]
          }
        })
      }
      return jsonResp({ results: [], esearchresult: { idlist: [] }, resultList: { result: [] } })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { enhanceCitationsOnline } = await import('../../src/engine/autocorrect/enhance')
    const sepsis: CslItem = {
      id: 'en-02',
      type: 'article-journal',
      title: 'The Third International Consensus Definitions for Sepsis and Septic Shock (Sepsis-3)',
      author: [{ family: 'Singer', given: 'M' }],
      'container-title': 'JAMA',
      issued: { 'date-parts': [[2016]] }
    }
    const tripod: CslItem = {
      id: 'ref-51',
      type: 'article-journal',
      title: 'TRIPOD+AI statement: updated guidance for reporting clinical prediction models',
      author: [{ family: 'Collins', given: 'GS' }],
      'container-title': 'BMJ',
      issued: { 'date-parts': [[2024]] }
    }
    const aki: CslItem = {
      id: 'ref-33',
      type: 'article-journal',
      title: 'Acute kidney injury',
      author: [{ family: 'Kellum', given: 'JA' }],
      'container-title': 'Nat Rev Dis Primers',
      issued: { 'date-parts': [[2021]] }
    }

    const { enhanced } = await enhanceCitationsOnline([sepsis, tripod, aki])
    expect(enhanced[0]?.DOI).toBe('10.1001/jama.2016.0287')
    expect(enhanced[1]?.DOI).toBe('10.1136/bmj-2023-078378')
    expect(enhanced[2]?.DOI).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('rejects short encyclopedia containment FPs and avoids false rate-limit attribution on unindexed refs in resolveRegistry', async () => {
    resetOpenAlexCircuitBreaker()
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('api.crossref.org') && url.includes('Colorectal')) {
        return jsonResp({
          message: {
            items: [
              {
                DOI: '10.1007/springerreference_183441',
                type: 'book-chapter',
                title: ['National Institutes of Health (NIH)'],
                published: { 'date-parts': [[2024]] }
              }
            ]
          }
        })
      }
      if (url.includes('api.crossref.org')) {
        return jsonResp({ message: { items: [] } })
      }
      if (url.includes('api.openalex.org')) {
        return jsonResp({ error: 'Insufficient budget: $0 remaining' }, 429)
      }
      return jsonResp({ esearchresult: { idlist: [] }, resultList: { result: [] } })
    })
    vi.stubGlobal('fetch', fetchMock)

    const nihRef: CslItem = {
      id: 'ref-57',
      type: 'article-journal',
      title: 'Colorectal Cancer Screening Patient Version National Cancer Institute National Institutes of Health',
      issued: { 'date-parts': [[2024]] },
      _original: 'National Cancer Institute. Colorectal Cancer Screening (PDQ) Patient Version. National Institutes of Health (NIH). 2024.'
    }
    const resNih = await verifyMod.resolveRegistry(nihRef)
    expect(resNih.canonical).toBeNull()
    expect(resNih.l1.status).toBe('insufficient_evidence')

    const unindexed: CslItem = {
      id: 'unindexed-1',
      type: 'article-journal',
      title: 'Yemen National Action Plan for Antimicrobial Resistance Local Ministry Report',
      issued: { 'date-parts': [[2022]] },
      _original: 'Ministry of Public Health and Population. Yemen National Action Plan for Antimicrobial Resistance. 2022.'
    }
    const resUnindexed = await verifyMod.resolveRegistry(unindexed)
    expect(resUnindexed.canonical).toBeNull()
    expect(resUnindexed.l1.status).toBe('insufficient_evidence')
    expect(resUnindexed.diagnostics ?? []).toHaveLength(0)

    vi.unstubAllGlobals()
    resetOpenAlexCircuitBreaker()
  })
})
