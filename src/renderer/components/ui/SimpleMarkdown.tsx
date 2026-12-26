import type { ReactNode } from 'react'

interface SimpleMarkdownProps {
  markdown: string
  onOpenLink?: (url: string) => void
  className?: string
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim())
    return parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Renders inline Markdown tokens (`**bold**`, `*italic*`, `` `code` ``, `[label](https://...)`)
 * purely as React nodes with zero `dangerouslySetInnerHTML`.
 */
function renderInline(text: string, onOpenLink?: (url: string) => void, keyPrefix = 'i'): ReactNode[] {
  const nodes: ReactNode[] = []
  const tokenRe = /`([^`\n]+)`|\*\*([^*\n]+(?:\*(?!\*)[^*\n]*)*)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let idx = 0

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const key = `${keyPrefix}-${idx++}`
    if (match[1] !== undefined) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground"
        >
          {match[1]}
        </code>
      )
    } else if (match[2] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          {renderInline(match[2], onOpenLink, `${key}-b`)}
        </strong>
      )
    } else if (match[3] !== undefined) {
      nodes.push(
        <em key={key} className="italic">
          {renderInline(match[3], onOpenLink, `${key}-e`)}
        </em>
      )
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const label = match[4]
      const href = match[5]
      if (isSafeHttpsUrl(href) && onOpenLink) {
        nodes.push(
          <button
            key={key}
            type="button"
            onClick={() => onOpenLink(href)}
            className="font-medium text-primary underline underline-offset-2 hover:opacity-85"
          >
            {label}
          </button>
        )
      } else {
        nodes.push(label)
      }
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'hr' }
  | { kind: 'p'; text: string }

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0

  while (i < lines.length) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (!trimmed) {
      i += 1
      continue
    }

    if (/^([-*_]){3,}$/.test(trimmed)) {
      blocks.push({ kind: 'hr' })
      i += 1
      continue
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2].trim() })
      i += 1
      continue
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length) {
        const line = lines[i].trim()
        const m = line.match(/^[-*+]\s+(.+)$/)
        if (!m) break
        items.push(m[1].trim())
        i += 1
      }
      blocks.push({ kind: 'ul', items })
      continue
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length) {
        const line = lines[i].trim()
        const m = line.match(/^\d+\.\s+(.+)$/)
        if (!m) break
        items.push(m[1].trim())
        i += 1
      }
      blocks.push({ kind: 'ol', items })
      continue
    }

    const paraLines: string[] = [trimmed]
    i += 1
    while (i < lines.length) {
      const next = lines[i].trim()
      if (
        !next ||
        /^(#{1,4})\s+/.test(next) ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        /^([-*_]){3,}$/.test(next)
      ) {
        break
      }
      paraLines.push(next)
      i += 1
    }
    blocks.push({ kind: 'p', text: paraLines.join(' ') })
  }

  return blocks
}

export function SimpleMarkdown({ markdown, onOpenLink, className }: SimpleMarkdownProps) {
  const blocks = parseBlocks(markdown)
  if (blocks.length === 0) return null

  return (
    <div className={className ? `space-y-2 text-xs leading-relaxed text-muted-foreground ${className}` : 'space-y-2 text-xs leading-relaxed text-muted-foreground'}>
      {blocks.map((block, idx) => {
        if (block.kind === 'hr') {
          return <hr key={idx} className="border-border" />
        }
        if (block.kind === 'heading') {
          const sizeClass = block.level <= 2 ? 'text-xs font-semibold text-foreground' : 'text-[11px] font-semibold text-foreground'
          return (
            <p key={idx} className={`pt-1 first:pt-0 ${sizeClass}`}>
              {renderInline(block.text, onOpenLink, `h-${idx}`)}
            </p>
          )
        }
        if (block.kind === 'ul') {
          return (
            <ul key={idx} className="list-disc space-y-1 ps-4">
              {block.items.map((item, j) => (
                <li key={j}>{renderInline(item, onOpenLink, `ul-${idx}-${j}`)}</li>
              ))}
            </ul>
          )
        }
        if (block.kind === 'ol') {
          return (
            <ol key={idx} className="list-decimal space-y-1 ps-4">
              {block.items.map((item, j) => (
                <li key={j}>{renderInline(item, onOpenLink, `ol-${idx}-${j}`)}</li>
              ))}
            </ol>
          )
        }
        return <p key={idx}>{renderInline(block.text, onOpenLink, `p-${idx}`)}</p>
      })}
    </div>
  )
}
