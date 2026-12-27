import { describe, expect, it } from 'vitest'
import { classifySmartInput, splitSmartIdentifiers } from '../../src/engine/parser/smart-input'

describe('smart-input classifier', () => {
  it('detects empty input', () => {
    expect(classifySmartInput('   \n  ')).toBe('empty')
  })

  it('detects single and multi-line identifiers and URLs', () => {
    expect(classifySmartInput('10.1038/s41586-021-03819-2')).toBe('identifiers')
    expect(classifySmartInput('PMID: 34265844\nPMC123456\nhttps://zenodo.org/records/12345')).toBe(
      'identifiers'
    )
    expect(classifySmartInput('arXiv:2401.12345')).toBe('identifiers')
    expect(splitSmartIdentifiers('10.1/a\n\n10.2/b\n')).toEqual(['10.1/a', '10.2/b'])
  })

  it('detects BibTeX, RIS, and CSL-JSON', () => {
    expect(classifySmartInput('@article{smith2022, title={Test}}')).toBe('structured')
    expect(classifySmartInput('TY  - JOUR\nTI  - Test\nER  - ')).toBe('structured')
    expect(classifySmartInput('[{"type":"article-journal","title":"Test"}]')).toBe('structured')
  })

  it('falls back to plain-text for raw citations', () => {
    expect(
      classifySmartInput('Smith, J. (2022). Clinical findings. Journal of Medicine, 10(2), 1-10.')
    ).toBe('plain-text')
  })
})
