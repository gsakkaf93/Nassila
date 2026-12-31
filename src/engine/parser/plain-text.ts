import type { CslItem, CslItemType, CslName, InputFormat } from '../types'
import type { ParseResult } from './index'
import { normalizeDoiFromMeta } from '../resolver/url'
import { mergeSplitStatuteNumberLines } from '../resolver/legislation-catalogue'
import { cleanDoi, foldArabicIndicDigits, trimBalancedTrailingPunctuation } from '../shared/text'

export async function parsePlainText(raw: string): Promise<ParseResult> {
  const lines = mergeSplitStatuteNumberLines(
    raw
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
  )

  const items: CslItem[] = []
  const errors: string[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    try {
      const item = parseSingleCitation(line, i)
      if (item) {
        items.push(item)
      } else {
        errors.push(`Line ${i + 1}: could not parse citation`)
      }
    } catch (e) {
      errors.push(`Line ${i + 1}: ${(e as Error).message}`)
    }
  }

  return { items, errors, format: 'plain-text' }
}

const GRAY_LIT_INDICATORS: { pattern: RegExp; type: CslItemType; genre?: string; skipIfLineContainsDoi?: boolean }[] = [
  { pattern: /\b(?:ph\.?\s*d\.?|doctoral|master'?s?|m\.?\s*sc\.?|m\.?\s*a\.?)\s*(?:thesis|dissertation)\b/i, type: 'thesis', genre: 'thesis' },
  { pattern: /\b(?:dissertation)\b/i, type: 'thesis', genre: 'dissertation' },
  { pattern: /\b(?:unpublished)\s+(?:thesis|dissertation)\b/i, type: 'thesis' },
  { pattern: /(?:رسالة\s+(?:ماجستير|دكتوراه)|أطروحة\s+(?:دكتوراه|ماجستير))/, type: 'thesis', genre: 'thesis' },
  { pattern: /\b(?:technical\s+report|tech\.?\s+rep\.?|working\s+paper|research\s+report|staff\s+report)\b/i, type: 'report', genre: 'technical report' },
  { pattern: /\b(?:policy\s+brief|issue\s+brief|briefing\s+paper|white\s+paper)\b/i, type: 'report', genre: 'policy brief' },
  { pattern: /\b(?:discussion\s+paper|occasional\s+paper)\b/i, type: 'report', genre: 'discussion paper' },
  { pattern: /\b(?:report\s+no\.?|report\s+number|publication\s+no\.?)\b/i, type: 'report' },
  { pattern: /\bpatent\s*(?:no\.?|number|#)?\s*\d/i, type: 'patent' },
  { pattern: /\b(?:U\.?S\.?\s+patent|patent\s+application|patent\s+granted)\b/i, type: 'patent' },
  { pattern: /\b(?:ISO|ANSI|IEEE\s+Std|BS\s+EN|DIN|ASTM)\s*\d/i, type: 'standard' },
  { pattern: /\b(?:standard|specification)\s+(?:no\.?|number)\b/i, type: 'standard' },
  { pattern: /\b(?:conference|proceedings|symposium|workshop|congress)\b/i, type: 'paper-conference' },
  { pattern: /\bpresented\s+at\b/i, type: 'paper-conference' },
  { pattern: /\b(?:legislation|act|statute|regulation|ordinance|decree|public\s+law)\b/i, type: 'legislation' },
  { pattern: /\b(?:§|section)\s*\d/i, type: 'legislation' },
  { pattern: /\b\d+\s+(?:U\.?S\.?C\.?|C\.?F\.?R\.?|Stat\.?)\s/i, type: 'legislation' },
  { pattern: /\bv\.\s+\w+|plaintiff|defendant|court\s+of\s+appeals?\b/i, type: 'legal_case' },
  { pattern: /\b\d+\s+(?:F\.?\s*(?:2d|3d|4th)|S\.?\s*Ct\.?|U\.?S\.?\s+\d)\b/i, type: 'legal_case' },
  { pattern: /\b(?:dataset|data\s+set|data\s+file)\b/i, type: 'dataset' },
  { pattern: /\[(?:data\s*(?:set|file))\]/i, type: 'dataset' },
  { pattern: /\b(?:computer\s+program|R\s+package|python\s+package|npm\s+package)\b|\[(?:computer\s+)?software\]/i, type: 'software' },
  { pattern: /\b(?:version|ver\.?|v\.?)\s*\d+\.\d+/i, type: 'software' },
  { pattern: /\b(?:GitHub|GitLab|Bitbucket|CRAN|PyPI|npm)\b/i, type: 'software' },
  { pattern: /\b(?:preprint|pre-print|advance\s+online)\b/i, type: 'article' },
  { pattern: /\b(?:arXiv|bioRxiv|medRxiv|SSRN|OSF\s+Preprints|Research\s+Square)\b/i, type: 'article' },
  { pattern: /\b(?:retrieved\s+(?:from|on)|accessed\s+(?:on|at|from)|available\s+(?:at|from|online))\b/i, type: 'webpage', skipIfLineContainsDoi: true },
  { pattern: /\bhttps?:\/\/[^\s]+(?!.*(?:doi\.org|dx\.doi))/i, type: 'webpage', skipIfLineContainsDoi: true },
  { pattern: /\b(?:blog\s+post|web\s*page|website|online)\b/i, type: 'webpage' },
  { pattern: /\b(?:press\s+release|news\s+release|media\s+release)\b/i, type: 'post' },
  { pattern: /\b(?:newspaper|magazine)\b/i, type: 'article-newspaper' },
  { pattern: /\b(?:WHO|UNESCO|UNICEF|World\s+Bank|IMF|OECD|United\s+Nations|European\s+Commission|CDC|NIH|FDA|EPA|USDA)\b/, type: 'report' },
  { pattern: /\b(?:government|gov(?:ernment)?\.?\s+(?:print|publish|account))\b/i, type: 'report', genre: 'government report' },
  { pattern: /\b(?:interview|personal\s+communication)\b/i, type: 'personal_communication' },
  { pattern: /\b(?:documentary|film|motion\s+picture|movie|video)\b/i, type: 'motion_picture' },
  { pattern: /\b(?:podcast|broadcast|television|radio|TV)\b/i, type: 'broadcast' },
  { pattern: /\b(?:speech|lecture|keynote|address|testimony)\b/i, type: 'speech' },
  { pattern: /\b(?:map|atlas|cartographic)\b/i, type: 'map' },
  { pattern: /\b(?:manuscript|unpublished\s+manuscript)\b/i, type: 'manuscript' }
]

// Hosts whose URLs point to scholarly journal articles or preprints, not generic webpages.
const JOURNAL_HOST_PATTERNS: RegExp[] = [
  /pubmed\.ncbi\.nlm\.nih\.gov\/\d+/i,
  /pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC\d+/i,
  /\bpmid:?\s*\d{6,8}\b/i,
  /(?:^|\/\/|\.)mdpi\.com\//i,
  /(?:^|\/\/|\.)frontiersin\.org\/(?:journals|articles)/i,
  /(?:^|\/\/|\.)medrxiv\.org\//i,
  /(?:^|\/\/|\.)biorxiv\.org\//i,
  /(?:^|\/\/|\.)arxiv\.org\//i,
  /(?:^|\/\/|\.)academic\.oup\.com\//i,
  /(?:^|\/\/|\.)journals\.plos\.org\//i,
  /(?:^|\/\/|\.)pubs\.rsc\.org\//i,
  /(?:^|\/\/|\.)link\.springer\.com\/article\//i,
  /(?:^|\/\/|\.)nature\.com\/articles\//i,
  /(?:^|\/\/|\.)sciencedirect\.com\/science\/article\//i,
  /(?:^|\/\/|\.)onlinelibrary\.wiley\.com\/doi\//i,
  /(?:^|\/\/|\.)jmir\.org\//i,
  /(?:^|\/\/|\.)scielo\.br\/j\//i,
  /(?:^|\/\/|\.)europeanreview\.org\//i,
  /(?:^|\/\/|\.)journal-jop\.org\//i,
  /(?:^|\/\/|\.)tandfonline\.com\/doi\//i,
  /(?:^|\/\/|\.)cambridge\.org\/core\/journals\//i,
  /(?:^|\/\/|\.)thelancet\.com\/journals\//i,
  /(?:^|\/\/|\.)bmj\.com\//i,
  /(?:^|\/\/|\.)nejm\.org\//i,
  /(?:^|\/\/|\.)ahajournals\.org\//i,
  /(?:^|\/\/|\.)jamanetwork\.com\//i,
  /(?:^|\/\/|\.)researchgate\.net\/publication\/\d+/i,
  /(?:^|\/\/|\.)ssrn\.com\/abstract=/i,
  /(?:^|\/\/|\.)osf\.io\/preprints\//i,
  /(?:^|\/\/|\.)journals\.ekb\.eg\//i
]

export function isJournalArticleUrl(text: string): boolean {
  return JOURNAL_HOST_PATTERNS.some((re) => re.test(text))
}

/** bioRxiv/medRxiv article pages embed the DOI in the URL path (/content/10.1101/...). */
export function extractDoiFromPreprintUrl(url: string): string | undefined {
  const m = url.match(/(?:medrxiv|biorxiv)\.org\/(?:content|early)\/(10\.\d{4,}\/[^\s?#,]+)/i)
  if (!m?.[1]) return undefined
  return cleanDoi(m[1])
}

/** arXiv versions belong in CSL `version`; the stable DataCite DOI never includes `vN`. */
export function extractArxivIdentity(textOrUrl: string): { DOI: string; version?: string } | undefined {
  const fromUrl = textOrUrl.match(
    /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(v\d+)?(?:\.pdf)?(?:[?#/]|$)/i
  )
  if (fromUrl?.[1]) {
    return {
      DOI: `10.48550/arXiv.${fromUrl[1]}`,
      version: fromUrl[2]?.toLowerCase()
    }
  }
  const fromBare = textOrUrl.match(
    /\barxiv:\s*(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(v\d+)?\b/i
  )
  if (fromBare?.[1]) {
    return {
      DOI: `10.48550/arXiv.${fromBare[1]}`,
      version: fromBare[2]?.toLowerCase()
    }
  }
  return undefined
}

/** Crossref registers 10.1101 preprints without the medRxiv/bioRxiv URL version suffix (`v1`, `v2`). */
export function canonicalize1101PreprintDoi(doi: string): string {
  if (!/^10\.1101\//i.test(doi)) return doi
  return doi.replace(/v\d+$/i, '')
}

function detectItemType(text: string): { type: CslItemType; genre?: string } {
  if (/arxiv\.org\/(?:abs|pdf)\//i.test(text) || /\barxiv:\s*(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})/i.test(text)) {
    return { type: 'article', genre: 'Preprint' }
  }
  if (/link\.springer\.com\/chapter\//i.test(text)) {
    return { type: 'chapter' }
  }

  // Catalogue pages on known journal/preprint hosts are journal articles, not generic webpages.
  if (isJournalArticleUrl(text)) {
    return { type: 'article-journal' }
  }

  // Detect Vancouver / journal-article structure BEFORE applying grey-lit
  // heuristics so that journal refs which merely include a publisher URL
  // (e.g. "Available from: https://...") are not mis-tagged as `webpage`.
  const looksLikeJournal =
    /\b(19|20)\d{2}\b[^;\n]{0,80};\s*\d/.test(text) ||
    /\b\d+\s*\(\d+\)\s*:\s*\d+\b/.test(text) ||
    /\b(?:vol\.?|volume)\s*\d/i.test(text)

  for (const indicator of GRAY_LIT_INDICATORS) {
    if (indicator.pattern.test(text)) {
      if (looksLikeJournal) {
        continue
      }
      if (
        indicator.skipIfLineContainsDoi &&
        /\b10\.\d{4,9}\/[^\s,;]+/i.test(text)
      ) {
        continue
      }
      if (indicator.type === 'webpage' && isJournalArticleUrl(text)) {
        continue
      }
      return { type: indicator.type, genre: indicator.genre }
    }
  }

  if (looksLikeJournal) {
    return { type: 'article-journal' }
  }
  if (/\b(?:ed(?:s|itor)?\.?\s*[,)]|chapter|chap\.)\b/i.test(text) && /\b(?:in:?\s)/i.test(text)) {
    return { type: 'chapter' }
  }
  if (/\b(?:press|publisher|university\s+press|verlag|isbn)\b/i.test(text) && !/\b(?:journal|vol\.?)\b/i.test(text)) {
    return { type: 'book' }
  }

  return { type: 'article-journal' }
}

function parseSingleCitation(text: string, index: number): CslItem | null {
  const foldedText = foldArabicIndicDigits(text)
  const trimmedInput = foldedText.trim()
  const looksLikeBareUrlOnly =
    /^https?:\/\/\S+$/i.test(trimmedInput) ||
    /^\[?\d+[\].)]\s*https?:\/\/\S+$/i.test(trimmedInput)

  const detected = detectItemType(foldedText)

  const item: CslItem = {
    id: `plain-${index}`,
    type: detected.type,
    _original: text,
    _sourceFormat: 'plain-text' as InputFormat,
    _parseConfidence: 0
  }

  if (detected.genre) {
    item.genre = detected.genre
  }

  let confidence = 0
  let remaining = foldedText

  // Do not strip leading `10.` from a bare DOI (`10.1038/...`) as a numbered-list prefix.
  if (!/^\s*10\.\d{4,9}\//.test(remaining)) {
    remaining = remaining.replace(/^\s*\[?\d+[\].)]\s*/, '')
  }

  // URL must come BEFORE inline DOI extraction. Preserve balanced parentheses so DOIs
  // like `https://doi.org/10.1016/S0140-6736(20)31180-6` are never truncated at `)`.
  const urlRegex = /https?:\/\/[^\s,;]+/g
  const urlMatches = [...remaining.matchAll(urlRegex)]
  if (urlMatches.length > 0) {
    const candidates = urlMatches.map((m) => trimBalancedTrailingPunctuation(m[0]))
    const rawUrl =
      candidates.find((u) =>
        /(?:medrxiv|biorxiv)\.org\/(?:content|early)\/10\.1101\//i.test(u)
      ) ?? candidates[0]!
    const matchToStrip =
      urlMatches.find((m) => trimBalancedTrailingPunctuation(m[0]) === rawUrl)?.[0] ?? urlMatches[0]![0]
    item.URL = rawUrl
    const arxiv = extractArxivIdentity(rawUrl)
    const pathDoi = extractDoiFromPreprintUrl(rawUrl)
    if (arxiv) {
      item.DOI = arxiv.DOI
      item.version = arxiv.version
      item.genre = 'Preprint'
      confidence += 0.1
    } else if (pathDoi) {
      item.DOI = canonicalize1101PreprintDoi(pathDoi)
      confidence += 0.1
    } else if (!item.DOI) {
      const fromDoiUrl = normalizeDoiFromMeta(rawUrl)
      if (fromDoiUrl) {
        item.DOI = canonicalize1101PreprintDoi(fromDoiUrl)
        confidence += 0.1
      }
    }
    remaining = remaining.replace(matchToStrip, '')
    if (detected.type === 'webpage' || detected.type === 'software' || detected.type === 'dataset') {
      confidence += 0.1
    }
  }

  // Bare `arXiv:1706.03762` / `arXiv:cs.CL/0101001` identifier extraction.
  const bareArxivMatch = remaining.match(
    /\barxiv:\s*(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(v\d+)?\b/i
  )
  if (bareArxivMatch?.[1]) {
    if (!item.DOI) {
      item.DOI = `10.48550/arXiv.${bareArxivMatch[1]}`
      if (bareArxivMatch[2]) item.version = bareArxivMatch[2].toLowerCase()
      item.genre = item.genre ?? 'Preprint'
      confidence += 0.1
    }
    remaining = remaining.replace(bareArxivMatch[0], '')
  }

  const doiMatch = remaining.match(/\b(?:doi:\s*)?(10\.\d{4,9}\/[^\s,;]+)/i)
  if (doiMatch?.[1]) {
    const extracted = cleanDoi(doiMatch[1])
    if (extracted && !item.DOI) {
      item.DOI = canonicalize1101PreprintDoi(extracted)
      confidence += 0.1
    }
    remaining = remaining.replace(doiMatch[0], '')
  }

  const isbnMatch = remaining.match(/\bISBN(?:-1[03])?[:\s-]*((?:97[89][-\s]?)?(?:\d[-\s]?){9}[\dX])\b/i)
  if (isbnMatch?.[1]) {
    item.ISBN = isbnMatch[1].replace(/[-\s]/g, '').toUpperCase()
    confidence += 0.1
    remaining = remaining.replace(isbnMatch[0], '')
  }

  const pmidFromText =
    foldedText.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i)?.[1] ??
    foldedText.match(/\bpmid:?\s*(\d{6,8})\b/i)?.[1]
  if (pmidFromText) {
    item.PMID = pmidFromText
    confidence += 0.1
    remaining = remaining.replace(/\bpmid:?\s*\d{6,8}\b/gi, '')
  }

  const pmcidFromText =
    foldedText.match(/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)/i)?.[1] ??
    foldedText.match(/\b(PMC\d{4,})\b/i)?.[1]
  if (pmcidFromText) {
    item.PMCID = pmcidFromText.toUpperCase().startsWith('PMC')
      ? pmcidFromText.toUpperCase()
      : `PMC${pmcidFromText}`
    confidence += 0.1
    remaining = remaining.replace(/\bpmcid?:?\s*(?:PMC)?\d{4,}\b/gi, '')
  }

  // Strip Vancouver/web access markers (`[cited 2025 Aug 7]`, `[Internet]`, `(accessed July 29, 2026)`).
  const bracketCited = remaining.match(/\[\s*cited\s+([^\]]+)\]/i)
  if (bracketCited) {
    if (!item.accessed && bracketCited[1]) item.accessed = { literal: bracketCited[1].trim() }
    remaining = remaining.replace(bracketCited[0], '')
  }
  remaining = remaining.replace(/\[\s*internet\s*\]/gi, '')

  const accessedMatch = remaining.match(
    /\(?\s*(?:retrieved|accessed)\s+(?:on\s+)?(\w+\.?\s+\d{1,2},?\s+\d{4}|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}\s+\w+\s+\d{4})\s*\)?/i
  )
  if (accessedMatch) {
    item.accessed = { literal: accessedMatch[1]!.trim() }
    remaining = remaining.replace(accessedMatch[0], '')
  }

  // Prefer the publication year over any year inside a range like "1990-2021".
  const yearRegex = /\(?\b(1[5-9]\d{2}|20[0-3]\d)\b\)?/g
  let pickedYear: { match: RegExpExecArray; year: number } | null = null
  {
    const rangeRegex = /(1[5-9]\d{2}|20[0-3]\d)\s*[-–—]\s*(1[5-9]\d{2}|20[0-3]\d)/g
    const rangePositions = new Set<number>()
    let rm: RegExpExecArray | null
    while ((rm = rangeRegex.exec(remaining)) !== null) {
      rangePositions.add(rm.index)
      rangePositions.add(rm.index + rm[0].length - rm[2]!.length)
    }

    let m: RegExpExecArray | null
    const all: { match: RegExpExecArray; year: number }[] = []
    while ((m = yearRegex.exec(remaining)) !== null) {
      if (rangePositions.has(m.index) || rangePositions.has(m.index + (m[0].startsWith('(') ? 1 : 0))) continue
      all.push({ match: m, year: parseInt(m[1]!, 10) })
    }
    pickedYear = all[0] ?? null
    if (!pickedYear) {
      yearRegex.lastIndex = 0
      const firstAny = yearRegex.exec(remaining)
      if (firstAny) pickedYear = { match: firstAny, year: parseInt(firstAny[1]!, 10) }
    }
  }
  if (pickedYear) {
    item.issued = { 'date-parts': [[pickedYear.year]] }
    confidence += 0.15
    remaining = remaining.replace(pickedYear.match[0], '')
  }

  if (detected.type === 'report' || detected.type === 'standard') {
    const reportNoMatch = remaining.match(/(?:report|publication|paper|doc(?:ument)?|no|number|#|tech\.?\s*rep\.?)\s*(?:no\.?\s*)?(\S+\d+\S*)/i)
    if (reportNoMatch) {
      item['citation-number'] = reportNoMatch[1]
      remaining = remaining.replace(reportNoMatch[0], '')
      confidence += 0.1
    }
  }

  if (detected.type === 'patent') {
    const patentNoMatch = remaining.match(/patent\s*(?:no\.?\s*)?([A-Z]?\d[\d,]+\d)/i)
    if (patentNoMatch) {
      item['citation-number'] = patentNoMatch[1]
      remaining = remaining.replace(patentNoMatch[0], '')
      confidence += 0.1
    }
  }

  if (detected.type === 'software') {
    const versionMatch = remaining.match(/(?:version|ver\.?|v\.?)\s*(\d+(?:\.\d+)*)/i)
    if (versionMatch) {
      item.version = versionMatch[1]
      remaining = remaining.replace(versionMatch[0], '')
      confidence += 0.1
    }
  }

  if (detected.type === 'thesis') {
    const universityMatch = remaining.match(/(?:university\s+of\s+\w+(?:\s+\w+)*|\w+\s+university(?:\s+of\s+\w+)?)/i)
    if (universityMatch) {
      item.publisher = universityMatch[0].trim()
      confidence += 0.1
    }
  }

  if (detected.type === 'paper-conference') {
    const eventMatch = remaining.match(/(?:proceedings?\s+of\s+(?:the\s+)?|presented\s+at\s+(?:the\s+)?)(.+?)(?:\.|,\s*\d|$)/i)
    if (eventMatch?.[1]) {
      item['event-title'] = eventMatch[1].trim()
      confidence += 0.1
    }
  }

  const volIssuePages = remaining.match(
    /(?:vol\.?\s*)?(\d+)\s*(?:\((\d+)\))?\s*[,:،]\s*(?:pp?\.?\s*)?(\d+[\u2013\-–]\d+)/i
  )
  if (volIssuePages) {
    item.volume = volIssuePages[1]
    if (volIssuePages[2]) item.issue = volIssuePages[2]
    item.page = volIssuePages[3]!.replace(/[\u2013–]/g, '-')
    confidence += 0.15
    remaining = remaining.replace(volIssuePages[0], '')
  } else {
    const pagesMatch = remaining.match(/(?:pp?\.?\s*)(\d+[\u2013\-–]\d+)/)
    if (pagesMatch) {
      item.page = pagesMatch[1]!.replace(/[\u2013–]/g, '-')
      remaining = remaining.replace(pagesMatch[0], '')
      confidence += 0.05
    }
  }

  // Handle IEEE-style comma-separated quoted titles (`K. He, X. Zhang, "Deep Residual Learning...", in Proceedings...`).
  const ieeeQuoted = remaining.match(/^([^"“]{3,160}?),\s*["“]([^"”]{8,})["”]\s*,?\s*(.*)$/)
  if (ieeeQuoted?.[1] && ieeeQuoted[2]) {
    const authorPart = ieeeQuoted[1].trim()
    const titlePart = ieeeQuoted[2].replace(/[,.]+$/, '').trim()
    const tailPart = (ieeeQuoted[3] ?? '').replace(/^in\s+/i, '').replace(/[.,;\s]+$/, '').trim()
    item.author = parseAuthors(authorPart)
    if (item.author.length > 0) confidence += 0.2
    item.title = titlePart
    if (item.title) confidence += 0.25
    if (tailPart.length > 2) {
      item['container-title'] = tailPart
      confidence += 0.1
    }
  } else {
    // Protect initial periods (`E. R.`, `K. He`), common abbreviations (`U.S.`),
    // and Arabic honorifics (`أ.د.`, `د.`) before splitting citation parts on `. `.
    // Carefully avoid masking trailing Vancouver initials (`Ponce D. Title`) or `et al. Title`.
    const initialPeriod = '\uE000'
    const protectedRemaining = remaining
      .replace(/أ\.م\.د\./g, `أ${initialPeriod}م${initialPeriod}د${initialPeriod}`)
      .replace(/أ\.د\./g, `أ${initialPeriod}د${initialPeriod}`)
      .replace(/أ\.م\./g, `أ${initialPeriod}م${initialPeriod}`)
      .replace(/(^|\s)(د|م)\.(?=\s)/g, `$1$2${initialPeriod}`)
      .replace(/\b(U\.S|U\.K|E\.U|St|Dr|Prof|Mr|Mrs|Ms|Vol|No|Ed|Eds|Rev|Gen|Capt|Sgt|vs|etc|Inc|Ltd|Co)\./gi, (m) =>
        m.replaceAll('.', initialPeriod)
      )
      .replace(/(^|[,;&]\s*|\band\s+)([A-Z])\.(?=\s+[A-Z][\p{L}'’-]+)/gu, `$1$2${initialPeriod}`)
      .replace(/\b([A-Z])\.(?=\s*[A-Z]\.|,)/g, `$1${initialPeriod}`)

    const parts = protectedRemaining
      .split(/\.\s*(?:\.\s*)+|\.\s+/)
      .map((p) => p.replaceAll(initialPeriod, '.').replace(/^[.,;:\s]+/, '').trim())
      .filter((p) => p.length > 2)

    if (parts.length >= 1) {
      const hasAuthorBlock = parts.length >= 2 && looksLikeAuthorSegment(parts[0]!)
      const titleIdx = hasAuthorBlock ? 1 : 0

      if (hasAuthorBlock) {
        item.author = parseAuthors(parts[0]!)
        if (item.author.length > 0) confidence += 0.2
      }

      item.title = parts[titleIdx]?.replace(/[."]+$/, '').trim() ?? ''
      if (item.title) confidence += 0.2

      if (parts.length > titleIdx + 1) {
        const containerPart = parts[titleIdx + 1]!.replace(/[,;،]+$/, '').trim()
        if (containerPart.length > 2) {
          if (detected.type === 'article-journal' || detected.type === 'chapter' || detected.type === 'paper-conference') {
            item['container-title'] = containerPart
          } else {
            item.publisher = item.publisher ?? containerPart
          }
          confidence += 0.1
        }
      }

      if (parts.length > titleIdx + 2) {
        const publisherPart = parts[titleIdx + 2]!.replace(/[,;،]+$/, '').trim()
        if (publisherPart.length > 2 && !item.publisher) {
          item.publisher = publisherPart
          confidence += 0.05
        }
      }
    }
  }

  item._parseConfidence = Math.min(confidence, 1)

  if (item.URL && detected.type === 'article-journal' && !item['container-title']) {
    if (/medrxiv\.org/i.test(item.URL)) item['container-title'] = 'medRxiv'
    else if (/biorxiv\.org/i.test(item.URL)) item['container-title'] = 'bioRxiv'
  }

  if (!item.title && !item.author?.length) {
    if (item.URL && looksLikeBareUrlOnly) {
      item.title = placeholderWebpageTitleFromUrl(item.URL)
    } else if (item.DOI) {
      item.title = `DOI: ${item.DOI}`
    } else {
      return null
    }
  }

  return item
}

function placeholderWebpageTitleFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '')
    return host || 'Web page'
  } catch {
    return 'Web page'
  }
}

/** True when the first `. `-separated segment looks like a real author list, not a paper title. */
function looksLikeAuthorSegment(text: string): boolean {
  const t = text.trim()
  if (t.length > 140) return false
  if (/^(?:أ\.م\.د\.|أ\.د\.|أ\.م\.|د\.|م\.)\s*\p{Script=Arabic}/u.test(t)) return true
  if (/\p{Script=Arabic}/u.test(t) && t.length < 90 && (t.includes('،') || t.split(/\s+/).length <= 5)) return true
  if (/\bet\s+al\.?\b/i.test(t)) return true
  if (/(?:^|[,;]\s*)[A-Z][\p{L}'’-]+,\s*[A-Z](?:\.[A-Z]\.)?/u.test(t)) return true
  if (/(?:^|[,;]\s*)[A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’-]+)?\s+[A-Z]{1,4}(?:\s*[,;]|$)/u.test(t)) {
    return true
  }
  if (t.length > 80 && /\b(study|review|injury|analysis|cohort|article|disease|predicting|models|mechanisms)\b/i.test(t)) {
    return false
  }
  const segments = t.split(/\s*[,;،]\s*/)
  if (segments.length >= 3) {
    const authorLike = segments.filter((s) =>
      /^[A-Z][\p{L}'’-]+,\s*[A-Z]/u.test(s.trim()) ||
      /^[A-Z][\p{L}'’-]+\s+[A-Z]{1,4}$/u.test(s.trim())
    ).length
    if (authorLike >= 1) return true
    if (segments.every((s) => s.split(/\s+/).length > 3)) return false
  }
  return segments.length <= 4 && t.length < 80 && !/\b(study|injury|cohort|mechanisms)\b/i.test(t)
}

function parseAuthors(text: string): CslName[] {
  const strippedHonorifics = text
    .replace(/^(?:أ\.م\.د\.|أ\.د\.|أ\.م\.|د\.|م\.)\s*/g, '')
    .replace(/^by\s+/i, '')
    .replace(/\s+&\s+|\s+and\s+/gi, ', ')
    .replace(/\s*et\s+al\.?\s*/gi, '')
    .trim()

  if (!strippedHonorifics) return []

  // Handle Arabic multi-author lists (`بوعندل، باسم، وقموح، ناجية` or `إبراهيم، منى طه`).
  if (/\p{Script=Arabic}/u.test(strippedHonorifics)) {
    const arAuthors = strippedHonorifics.split(/\s*،\s*و\s*|\s*;\s*|\s*؛\s*/).filter(Boolean)
    const names: CslName[] = []
    for (const rawAuthor of arAuthors) {
      const cleaned = rawAuthor.replace(/^(?:أ\.م\.د\.|أ\.د\.|أ\.م\.|د\.|م\.)\s*/g, '').trim()
      if (!cleaned) continue
      const commaParts = cleaned.split(/\s*[,،]\s*/).filter(Boolean)
      if (commaParts.length === 2) {
        names.push({ family: commaParts[0]!, given: commaParts[1]! })
      } else {
        const words = cleaned.split(/\s+/)
        if (words.length >= 2) {
          names.push({ given: words.slice(0, -1).join(' '), family: words[words.length - 1]! })
        } else {
          names.push({ literal: cleaned })
        }
      }
    }
    return names
  }

  const authorStrings = strippedHonorifics.split(/\s*[,;]\s*/)
  const names: CslName[] = []
  let i = 0

  while (i < authorStrings.length) {
    const part = authorStrings[i]!.trim()
    if (!part) {
      i++
      continue
    }

    if (isOrganizationalAuthor(part)) {
      names.push({ literal: part })
      i++
      continue
    }

    if (
      i + 1 < authorStrings.length &&
      /^[A-Z]/.test(part) &&
      /^[A-Z]\.?(?:[\s-]*[A-Z]\.?)*$/.test(authorStrings[i + 1]!.trim())
    ) {
      names.push({ family: part, given: authorStrings[i + 1]!.trim() })
      i += 2
      continue
    }

    const NAME_CHARS = "[\\p{L}'’\\-\\u2010\\u2011\\u2012\\u2013\\u2014\\u2015\\u2212]"
    const vancouver = part.match(
      new RegExp(`^(\\p{L}${NAME_CHARS}*(?:\\s+\\p{L}${NAME_CHARS}*)*?)\\s+([A-Z]{1,4})$`, 'u')
    )
    if (vancouver) {
      names.push({ given: vancouver[2]!, family: vancouver[1]! })
      i++
      continue
    }

    const firstLast = part.match(/^(.+?)\s+(\S+)$/)
    if (firstLast) {
      names.push({ given: firstLast[1]!, family: firstLast[2]! })
    } else {
      names.push({ literal: part })
    }
    i++
  }

  return names
}

function isOrganizationalAuthor(text: string): boolean {
  const orgPatterns = [
    /\b(?:WHO|UNESCO|UNICEF|UNDP|OECD|IMF|CDC|NIH|FDA|EPA|USDA|NASA|NIST|GAO)\b/,
    /\b(?:World\s+(?:Health|Bank)|United\s+Nations|European\s+(?:Commission|Union))\b/i,
    /\b(?:Department|Ministry|Bureau|Agency|Commission|Office|Institute|Council|Foundation|Association|Organization|Committee|Board|Authority|Corporation|Centre|Center)\b/i,
    /\b(?:National|Federal|State|Royal|American|British|International)\s+(?:\w+\s+)*(?:of|for|on)\b/i
  ]
  return orgPatterns.some((p) => p.test(text))
}
