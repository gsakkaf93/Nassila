// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { SimpleMarkdown } from '../../src/renderer/components/ui/SimpleMarkdown'

describe('SimpleMarkdown', () => {
  it('renders headings, nested bold + inline code, and bullet lists cleanly', () => {
    const md = [
      'App version **3.0.2**. Wires **`maktab-cite`** and **`maktab-embed`** (`-12.1%`).',
      '',
      '### Added',
      '- **Native Rust:** exact UTF-16 spans.',
      '- *Optional* local `EmbeddingGemma-2` retrieval.'
    ].join('\n')

    render(<SimpleMarkdown markdown={md} />)
    expect(screen.getByText('3.0.2').tagName).toBe('STRONG')
    expect(screen.getByText('maktab-cite').tagName).toBe('CODE')
    expect(screen.getByText('maktab-embed').tagName).toBe('CODE')
    expect(screen.getByText('Added')).toBeTruthy()
    expect(screen.getByText('Native Rust:').tagName).toBe('STRONG')
    expect(screen.getByText('Optional').tagName).toBe('EM')
  })

  it('invokes onOpenLink only for https URLs and strips unsafe schemes', () => {
    const onOpenLink = vi.fn()
    const md = 'See [GitHub](https://github.com/gsakkaf93/Nassila) and [Bad](javascript:alert(1)).'
    render(<SimpleMarkdown markdown={md} onOpenLink={onOpenLink} />)

    const safeBtn = screen.getByRole('button', { name: 'GitHub' })
    fireEvent.click(safeBtn)
    expect(onOpenLink).toHaveBeenCalledWith('https://github.com/gsakkaf93/Nassila')
    expect(screen.queryByRole('button', { name: 'Bad' })).toBeNull()
    expect(screen.getByText(/and Bad\./)).toBeTruthy()
  })
})
