import type { CslItem, CslItemType, CslName } from '../types'
import type { RaqimCandidateKind } from '../../shared/raqim-resolve'
import { fetchJsonOrNull, fetchWithPolicy, readTextResponse } from '../network/http'

const SYSTEM_OWNER_PATHS = new Set([
  'settings',
  'orgs',
  'organizations',
  'topics',
  'explore',
  'search',
  'marketplace',
  'features',
  'pricing',
  'about',
  'login',
  'signup',
  'sponsors',
  'notifications'
])

export interface ParsedGitHubUrl {
  owner: string
  repo: string
  tag?: string
}

export interface ParsedCitationCff {
  title?: string
  version?: string
  doi?: string
  dateReleased?: string
  type?: string
  url?: string
  authors?: CslName[]
}

/** Parse GitHub repository or release URLs while skipping non-repo system pages. */
export function parseGitHubUrl(rawUrl: string): ParsedGitHubUrl | null {
  let url: URL
  try {
    url = new URL(rawUrl.trim())
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  if (host !== 'github.com' && host !== 'www.github.com') return null
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 2) return null
  const owner = segments[0]!
  const rawRepo = segments[1]!.replace(/\.git$/i, '')
  if (!owner || !rawRepo || SYSTEM_OWNER_PATHS.has(owner.toLowerCase())) return null

  const releaseMatch = url.pathname.match(/^\/[^/]+\/[^/]+\/releases\/tag\/([^/?#]+)/i)
  const tag = releaseMatch?.[1] ? decodeURIComponent(releaseMatch[1]) : undefined
  return { owner, repo: rawRepo, ...(tag ? { tag } : {}) }
}

/**
 * Lightweight zero-dependency parser for the core fields of `CITATION.cff`.
 */
export function parseCitationCff(yamlText: string): ParsedCitationCff {
  const out: ParsedCitationCff = {}
  const authors: CslName[] = []
  let inAuthors = false
  let currentAuthor: { family?: string; given?: string; name?: string } | null = null

  const flushAuthor = () => {
    if (!currentAuthor) return
    if (currentAuthor.family || currentAuthor.given) {
      authors.push({
        ...(currentAuthor.family ? { family: currentAuthor.family } : {}),
        ...(currentAuthor.given ? { given: currentAuthor.given } : {})
      })
    } else if (currentAuthor.name) {
      authors.push({ literal: currentAuthor.name })
    }
    currentAuthor = null
  }

  const unquote = (v: string): string =>
    v.trim().replace(/^["']|["']$/g, '').trim()

  for (const rawLine of yamlText.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue
    const indent = rawLine.search(/\S/)
    const line = rawLine.trim()

    if (indent === 0) {
      if (inAuthors) {
        flushAuthor()
        inAuthors = false
      }
      const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i)
      if (!m) continue
      const key = m[1]!.toLowerCase()
      const val = unquote(m[2] ?? '')
      if (key === 'authors') {
        inAuthors = true
      } else if (key === 'title' && val) {
        out.title = val
      } else if (key === 'version' && val) {
        out.version = val
      } else if (key === 'doi' && val) {
        out.doi = val
      } else if (key === 'date-released' && val) {
        out.dateReleased = val
      } else if (key === 'type' && val) {
        out.type = val.toLowerCase()
      } else if (key === 'url' && val) {
        out.url = val
      }
      continue
    }

    if (inAuthors) {
      const bullet = line.match(/^-\s*([a-z-]+)\s*:\s*(.*)$/i)
      if (bullet) {
        flushAuthor()
        currentAuthor = {}
        const k = bullet[1]!.toLowerCase()
        const v = unquote(bullet[2] ?? '')
        if (k === 'family-names' && v) currentAuthor.family = v
        else if (k === 'given-names' && v) currentAuthor.given = v
        else if (k === 'name' && v) currentAuthor.name = v
        continue
      }
      const field = line.match(/^([a-z-]+)\s*:\s*(.*)$/i)
      if (field && currentAuthor) {
        const k = field[1]!.toLowerCase()
        const v = unquote(field[2] ?? '')
        if (k === 'family-names' && v) currentAuthor.family = v
        else if (k === 'given-names' && v) currentAuthor.given = v
        else if (k === 'name' && v) currentAuthor.name = v
      }
    }
  }
  if (inAuthors) flushAuthor()
  if (authors.length > 0) out.authors = authors
  return out
}

export function classifyGitHubKind(
  topics: string[] = [],
  description = '',
  cffType?: string
): { kind: RaqimCandidateKind; itemType: CslItemType } {
  const hay = [...topics, description].join(' ').toLowerCase()
  if (cffType === 'dataset' || /\b(?:dataset|benchmark|corpus)\b/.test(hay)) {
    return { kind: 'dataset', itemType: 'dataset' }
  }
  if (/\b(?:model[- ]card|pretrained|weights|gguf|checkpoint|llm|foundation[- ]model)\b/.test(hay)) {
    return { kind: 'model_card', itemType: 'software' }
  }
  return { kind: 'software_release', itemType: 'software' }
}

interface GitHubRepoApi {
  name?: string
  full_name?: string
  html_url?: string
  description?: string | null
  topics?: string[]
  default_branch?: string
  pushed_at?: string
  owner?: { login?: string }
}

interface GitHubReleaseApi {
  name?: string
  tag_name?: string
  published_at?: string
  html_url?: string
  author?: { login?: string }
}

async function fetchCitationCff(owner: string, repo: string, branch = 'main'): Promise<ParsedCitationCff | null> {
  try {
    const resp = await fetchWithPolicy(
      `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/CITATION.cff`,
      { headers: { Accept: 'text/plain' } },
      { timeoutMs: 4000 }
    )
    if (!resp.ok) return null
    const text = await readTextResponse(resp, { maxBytes: 128 * 1024 })
    if (!text.trim()) return null
    return parseCitationCff(text)
  } catch {
    return null
  }
}

function parseIsoIssued(rawDate?: string): CslItem['issued'] | undefined {
  if (!rawDate?.trim()) return undefined
  const m = rawDate.trim().match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/)
  if (!m) return { raw: rawDate.trim() }
  const parts = [Number.parseInt(m[1]!, 10)]
  if (m[2]) parts.push(Number.parseInt(m[2], 10))
  if (m[3]) parts.push(Number.parseInt(m[3], 10))
  return { 'date-parts': [parts] }
}

function isBotLogin(login?: string): boolean {
  return Boolean(login && /\[bot\]$|^dependabot$/i.test(login.trim()))
}

export async function resolveGitHubRepository(
  owner: string,
  repo: string,
  tag?: string
): Promise<{ item: CslItem; kind: RaqimCandidateKind } | null> {
  const headers = { Accept: 'application/vnd.github+json' }
  const releaseEndpoint = tag
    ? `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`
    : `https://api.github.com/repos/${owner}/${repo}/releases/latest`

  const [repoData, releaseData] = await Promise.all([
    fetchJsonOrNull<GitHubRepoApi>(`https://api.github.com/repos/${owner}/${repo}`, { headers }),
    fetchJsonOrNull<GitHubReleaseApi>(releaseEndpoint, { headers })
  ])
  if (!repoData && !releaseData) return null

  const cff = await fetchCitationCff(owner, repo, tag ?? repoData?.default_branch ?? 'main')
  const { kind, itemType } = classifyGitHubKind(repoData?.topics, repoData?.description ?? '', cff?.type)
  const version = cff?.version ?? releaseData?.tag_name
  const rawDate = cff?.dateReleased ?? releaseData?.published_at ?? repoData?.pushed_at
  const releaseAuthor = !isBotLogin(releaseData?.author?.login) ? releaseData?.author?.login : undefined
  const fallbackAuthor = repoData?.owner?.login ?? releaseAuthor ?? owner
  const authors =
    cff?.authors && cff.authors.length > 0
      ? cff.authors
      : [{ literal: fallbackAuthor }]
  const title = cff?.title ?? repoData?.full_name ?? `${owner}/${repo}`
  const issued = parseIsoIssued(rawDate)

  return {
    kind,
    item: {
      id: `github-${owner}-${repo}${version ? `-${version}` : ''}`,
      type: itemType,
      title,
      author: authors,
      publisher: 'GitHub',
      ...(version ? { version } : {}),
      ...(cff?.doi ? { DOI: cff.doi } : {}),
      ...(repoData?.description ? { abstract: repoData.description } : {}),
      URL: (tag ? releaseData?.html_url : undefined) ?? repoData?.html_url ?? cff?.url ?? `https://github.com/${owner}/${repo}`,
      ...(issued ? { issued } : {})
    }
  }
}

export async function searchGitHubRepositories(
  query: string,
  limit = 3
): Promise<Array<{ item: CslItem; kind: RaqimCandidateKind }>> {
  const trimmed = query.trim()
  if (trimmed.length < 3) return []
  const data = await fetchJsonOrNull<{ items?: GitHubRepoApi[] }>(
    `https://api.github.com/search/repositories?q=${encodeURIComponent(trimmed)}&per_page=${Math.min(limit, 5)}`,
    { headers: { Accept: 'application/vnd.github+json' } }
  )
  return (data?.items ?? []).map((repo) => {
    const { kind, itemType } = classifyGitHubKind(repo.topics, repo.description ?? '')
    return {
      kind,
      item: {
        id: `github-${repo.full_name ?? repo.name ?? 'repo'}`,
        type: itemType,
        title: repo.full_name ?? repo.name ?? trimmed,
        ...(repo.owner?.login ? { author: [{ literal: repo.owner.login }] } : {}),
        publisher: 'GitHub',
        ...(repo.description ? { abstract: repo.description } : {}),
        URL: repo.html_url,
        ...(repo.pushed_at ? { issued: { raw: repo.pushed_at } } : {})
      }
    }
  })
}
