// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import '../../src/renderer/i18n/config'
import SmartCitationInput from '../../src/renderer/components/bibliography/SmartCitationInput'
import StyleExportBar from '../../src/renderer/components/bibliography/StyleExportBar'
import OutputPanel from '../../src/renderer/components/OutputPanel'
import { useCitationStore } from '../../src/renderer/stores/citation-store'
import { useShellStore } from '../../src/renderer/stores/shell-store'

describe('Bibliography Studio redesign', () => {
  beforeEach(() => {
    useCitationStore.setState({
      citations: [],
      selectedStyleId: 'apa-7th',
      selectedJournal: null,
      issues: [],
      duplicates: [],
      predatoryFlags: [],
      formattedBibliography: ''
    })
    useShellStore.setState({
      rawInput: '',
      raqimListFilter: null,
      bibliographyViewMode: 'cards',
      bibliographyTask: 'idle',
      bibliographyTaskDetail: '',
      bibliographyImportStatus: ''
    })
  })

  it('shows centered smart empty canvas and live mode badge for DOIs', () => {
    render(<SmartCitationInput onImportFiles={vi.fn()} />)
    const textarea = screen.getByRole('textbox')
    fireEvent.change(textarea, { target: { value: '10.1038/s41586-021-03819-2' } })
    expect(screen.getByText(/Identifiers \/ URL/i)).toBeTruthy()
  })

  it('renders sticky StyleExportBar and switches OutputPanel to Formatted Preview', () => {
    useCitationStore.setState({
      citations: [
        {
          id: 'c1',
          type: 'article-journal',
          title: 'Clinical verification study',
          author: [{ family: 'Smith', given: 'Jane' }],
          issued: { 'date-parts': [[2025]] },
          'container-title': 'Journal of Integrity'
        }
      ],
      formattedBibliography: 'Smith, J. (2025). Clinical verification study. Journal of Integrity.'
    })

    render(
      <>
        <OutputPanel />
        <StyleExportBar />
      </>
    )

    expect(screen.getByText('APA 7th')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Preview/i }))
    expect(useShellStore.getState().bibliographyViewMode).toBe('preview')
    expect(
      screen.getByText('Smith, J. (2025). Clinical verification study. Journal of Integrity.')
    ).toBeTruthy()
  })
})
