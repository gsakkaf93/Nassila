// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '../../src/renderer/i18n/config'
import { useAppSettingsStore } from '../../src/renderer/stores/app-settings-store'
import { useCitationStore } from '../../src/renderer/stores/citation-store'
import TasnifRiskSettings from '../../src/renderer/components/settings/TasnifRiskSettings'
import PredatoryListSettings from '../../src/renderer/components/settings/PredatoryListSettings'
import OutputPanel from '../../src/renderer/components/OutputPanel'
import {
  applyPreprintUpgradeToCitation,
  parseManuscriptAuthorsInput,
  summarizeFetchDiagnostics
} from '../../src/renderer/utils/tasnif-ui'
import { matchesOutputFilter } from '../../src/renderer/utils/output-filters'
import type { CslItem } from '../../src/engine/types'
import type { PreprintUpgradeSuggestion } from '../../src/engine/tasnif'

describe('tasnif UI helpers & store', () => {
  beforeEach(() => {
    useAppSettingsStore.setState({
      notifyOnLongTasks: true,
      disciplineProfile: 'general',
      manuscriptAuthors: [],
      hydrated: true
    })
    useCitationStore.getState().clearCitations()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('parses mixed English/Arabic author input and deduplicates', () => {
    expect(parseManuscriptAuthorsInput('Tariq Al-Ghamdi، J. Smith\ntariq al-ghamdi; A. Patel')).toEqual([
      'Tariq Al-Ghamdi',
      'J. Smith',
      'A. Patel'
    ])
  })

  it('upgrades a preprint immutably and strips preprint genre/version for journal articles', () => {
    const preprint: CslItem = {
      id: 'c1',
      type: 'article',
      genre: 'Preprint',
      version: 'v2',
      title: 'Arabic OCR verification',
      DOI: '10.48550/arXiv.2501.12345',
      'container-title': 'arXiv'
    }
    const suggestion: PreprintUpgradeSuggestion = {
      kind: 'preprint-upgrade',
      citationId: 'c1',
      preprintServer: 'arXiv',
      preprintDoi: '10.48550/arXiv.2501.12345',
      publishedDoi: '10.1145/123456.123457',
      publishedItem: {
        id: 'pub',
        type: 'article-journal',
        title: 'Arabic OCR verification',
        DOI: '10.1145/123456.123457',
        'container-title': 'ACM TALLIP',
        volume: '24',
        issue: '2',
        page: '1-18'
      },
      confidence: 0.94,
      requiresConfirmation: true,
      validation: {
        titleSimilarity: 1,
        authorOverlap: 1,
        sharedAuthors: 1,
        totalComparedAuthors: 1,
        doiDiffers: true,
        publishedIsPreprint: false,
        passed: true,
        reasons: []
      },
      summary: 'Match found'
    }

    const upgraded = applyPreprintUpgradeToCitation(preprint, suggestion)
    expect(upgraded.id).toBe('c1')
    expect(upgraded.type).toBe('article-journal')
    expect(upgraded.DOI).toBe('10.1145/123456.123457')
    expect(upgraded['container-title']).toBe('ACM TALLIP')
    expect(upgraded.genre).toBeUndefined()
    expect(upgraded.version).toBeUndefined()
    // Original unchanged
    expect(preprint.DOI).toBe('10.48550/arXiv.2501.12345')
    expect(preprint.genre).toBe('Preprint')
  })

  it('filters risk items and summarizes actionable fetch diagnostics', () => {
    const item: CslItem = { id: 'r1', type: 'article-journal', title: 'Test' }
    const ctx = {
      issues: [],
      citationStatuses: {},
      predatoryByCitation: {},
      duplicateGroupByCitation: {},
      registryLayerByCitationId: {
        r1: {
          l1: { status: 'pass' as const },
          l2: { status: 'pass' as const },
          source: 'crossref' as const,
          updatedAt: Date.now(),
          retraction: { status: 'retracted' as const, source: 'crossref' as const }
        }
      }
    }
    expect(matchesOutputFilter(item, 'risk', ctx)).toBe(true)
    expect(
      matchesOutputFilter({ id: 'r2', type: 'article-journal', title: 'Clean' }, 'risk', ctx)
    ).toBe(false)

    const diag = summarizeFetchDiagnostics([
      { url: 'https://api.crossref.org', host: 'api.crossref.org', kind: 'rate_limited', message: '429' },
      { url: 'https://example.org', host: 'example.org', kind: 'not_found', message: '404' },
      { url: 'https://api.openalex.org', host: 'api.openalex.org', kind: 'timeout', message: 'timeout' }
    ])
    expect(diag.map((d) => d.kind)).toEqual(['rate_limited', 'timeout'])
  })

  it('renders PredatoryListSettings freshness chip from meta', () => {
    useCitationStore.getState().setPredatoryListMeta({
      version: '2026-12-01',
      sourceUrl: 'https://example.invalid',
      fetchedAt: new Date(Date.now() - 45 * 86_400_000).toISOString(),
      lastCheckedAt: null,
      lastNetworkAttemptAt: null,
      etag: null,
      entryCount: 1500,
      origin: 'downloaded'
    })

    render(<PredatoryListSettings />)
    expect(screen.getByText('Refresh due')).toBeTruthy()
    expect(screen.getByText('45 days old')).toBeTruthy()
    expect(screen.getByText('1500')).toBeTruthy()
  })

  it('persists TasnifRiskSettings changes to app settings store', () => {
    render(<TasnifRiskSettings />)
    const select = screen.getByLabelText('Discipline profile') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'stem_clinical' } })
    expect(useAppSettingsStore.getState().disciplineProfile).toBe('stem_clinical')

    const textarea = screen.getByLabelText('Manuscript authors (optional)') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'Tariq Al-Ghamdi, J. Smith' } })
    fireEvent.blur(textarea)
    expect(useAppSettingsStore.getState().manuscriptAuthors).toEqual([
      'Tariq Al-Ghamdi',
      'J. Smith'
    ])
  })

  it('renders retraction chip, diagnostics, and confirm-before-apply preprint upgrade in OutputPanel', () => {
    const items: CslItem[] = [
      {
        id: 'pre-1',
        type: 'article',
        genre: 'Preprint',
        title: 'Study A',
        DOI: '10.48550/arXiv.2501.00001',
        issued: { 'date-parts': [[2025]] }
      }
    ]
    useCitationStore.getState().setNetworkStatus('offline')
    useCitationStore.getState().setCitations(items)
    useCitationStore.getState().setRegistryLayers({
      'pre-1': {
        l1: { status: 'pass' },
        l2: { status: 'pass' },
        source: 'crossref',
        updatedAt: Date.now(),
        retraction: {
          status: 'expression_of_concern',
          source: 'crossref',
          noticeDoi: '10.1000/eoc-notice'
        },
        diagnostics: [
          {
            url: 'https://api.openalex.org/works',
            host: 'api.openalex.org',
            kind: 'rate_limited',
            message: '429'
          }
        ],
        preprintUpgrade: {
          kind: 'preprint-upgrade',
          citationId: 'pre-1',
          preprintServer: 'arXiv',
          preprintDoi: '10.48550/arXiv.2501.00001',
          publishedDoi: '10.1000/published-a',
          publishedItem: {
            id: 'pub-a',
            type: 'article-journal',
            title: 'Study A',
            DOI: '10.1000/published-a',
            'container-title': 'Nature Test'
          },
          confidence: 0.92,
          requiresConfirmation: true,
          validation: {
            titleSimilarity: 1,
            authorOverlap: 1,
            sharedAuthors: 1,
            totalComparedAuthors: 1,
            doiDiffers: true,
            publishedIsPreprint: false,
            passed: true,
            reasons: []
          },
          summary: 'Published version available'
        }
      }
    })

    const openExternalUrl = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: { ...(window.api ?? {}), openExternalUrl }
    })

    render(<OutputPanel />)
    expect(screen.getByText('Expression of concern')).toBeTruthy()
    const noticeLink = screen.getByText('Notice').closest('a')
    expect(noticeLink?.getAttribute('href')).toBe('https://doi.org/10.1000/eoc-notice')
    expect(noticeLink?.getAttribute('title')).toMatch(/Expression of Concern/i)
    expect(noticeLink?.getAttribute('title')).toContain('10.1000/eoc-notice')
    fireEvent.click(noticeLink!)
    expect(openExternalUrl).toHaveBeenCalledWith('https://doi.org/10.1000/eoc-notice')
    expect(screen.getByText('Rate-limited')).toBeTruthy()

    // Confirm-before-apply: click updates DOI and clears upgrade bar
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & update' }))
    const updated = useCitationStore.getState().citations.find((c) => c.id === 'pre-1')
    expect(updated?.DOI).toBe('10.1000/published-a')
    expect(updated?.['container-title']).toBe('Nature Test')
    expect(updated?.type).toBe('article-journal')
  })
})
