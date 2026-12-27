import { create } from 'zustand'
import type { OutputListFilter } from '../utils/output-filters'

export type AppSurface = 'loop' | 'bibliography'
export type LoopViewTab = 'manuscript' | 'table' | 'visuals'
export type SettingsFocus = 'localModels' | null
export type BibliographyTask = 'idle' | 'verify' | 'autocorrect' | 'doi' | 'clean-verify'
export type BibliographyViewMode = 'cards' | 'preview'
export interface ManuscriptJumpTarget {
  offset: number
  length: number
  nonce: number
}

interface ShellState {
  rawInput: string
  identifierInput: string
  aboutModalOpen: boolean
  checkUpdatesOnAboutOpen: boolean
  sanadSetupOpen: boolean
  settingsModalOpen: boolean
  settingsFocus: SettingsFocus
  /** Primary IA: manuscript loop or bibliography (Raqim). */
  appSurface: AppSurface
  /** Active view inside the Editorial Studio manuscript workspace. */
  loopTab: LoopViewTab
  /** Whether the collapsible Editorial Studio left sidebar is collapsed to icon rail width. */
  sidebarCollapsed: boolean
  /** When set, Raqim OutputPanel applies this list filter (e.g. from Tasnif triage in drawer). */
  raqimListFilter: OutputListFilter | null
  bibliographyDrawerOpen: boolean
  bibliographyTask: BibliographyTask
  bibliographyTaskDetail: string
  bibliographyViewMode: BibliographyViewMode
  focusMode: boolean
  commandPaletteOpen: boolean
  manuscriptJumpTarget: ManuscriptJumpTarget | null
  /** File → Import References feedback (Bibliography tab). */
  bibliographyImportStatus: string
  /** Migrates legacy settings keys on startup. */
  hydrateAppSettings: () => Promise<void>
  setRawInput: (text: string) => void
  setIdentifierInput: (text: string) => void
  setAboutModalOpen: (open: boolean) => void
  openAboutForUpdateCheck: () => void
  clearCheckUpdatesOnAboutOpen: () => void
  setSanadSetupOpen: (open: boolean) => void
  openSanadSetup: () => void
  setSettingsModalOpen: (open: boolean) => void
  openSettingsModal: (focus?: SettingsFocus) => void
  setAppSurface: (surface: AppSurface) => void
  setLoopTab: (tab: LoopViewTab) => void
  setSidebarCollapsed: (collapsed: boolean) => void
  toggleSidebarCollapsed: () => void
  openRaqimWithFilter: (filter: OutputListFilter) => void
  clearRaqimListFilter: () => void
  setBibliographyDrawerOpen: (open: boolean) => void
  toggleBibliographyDrawer: () => void
  setBibliographyTask: (task: BibliographyTask) => void
  setBibliographyTaskDetail: (detail: string) => void
  setBibliographyViewMode: (mode: BibliographyViewMode) => void
  setBibliographyImportStatus: (status: string) => void
  setFocusMode: (open: boolean) => void
  toggleFocusMode: () => void
  setCommandPaletteOpen: (open: boolean) => void
  toggleCommandPalette: () => void
  jumpToManuscriptOffset: (offset: number, length: number) => void
  clearManuscriptJumpTarget: () => void
}

export const useShellStore = create<ShellState>((set) => ({
  rawInput: '',
  identifierInput: '',
  aboutModalOpen: false,
  checkUpdatesOnAboutOpen: false,
  sanadSetupOpen: false,
  settingsModalOpen: false,
  settingsFocus: null,
  appSurface: 'loop',
  loopTab: 'manuscript',
  sidebarCollapsed: false,
  raqimListFilter: null,
  bibliographyDrawerOpen: false,
  bibliographyTask: 'idle',
  bibliographyTaskDetail: '',
  bibliographyViewMode: 'cards',
  focusMode: false,
  commandPaletteOpen: false,
  manuscriptJumpTarget: null,
  bibliographyImportStatus: '',
  hydrateAppSettings: async () => {
    try {
      const prev = (await window.api?.loadSettings()) as Record<string, unknown> | undefined
      if (prev && 'appMode' in prev) {
        const next = { ...prev }
        delete next.appMode
        await window.api?.saveSettings(next)
      }
    } catch {
      /* noop */
    }
  },
  setRawInput: (rawInput) => set({ rawInput }),
  setIdentifierInput: (identifierInput) => set({ identifierInput }),
  setAboutModalOpen: (aboutModalOpen) =>
    set(aboutModalOpen ? { aboutModalOpen } : { aboutModalOpen: false, checkUpdatesOnAboutOpen: false }),
  openAboutForUpdateCheck: () => set({ aboutModalOpen: true, checkUpdatesOnAboutOpen: true }),
  clearCheckUpdatesOnAboutOpen: () => set({ checkUpdatesOnAboutOpen: false }),
  setSanadSetupOpen: (sanadSetupOpen) => set({ sanadSetupOpen }),
  openSanadSetup: () => set({ sanadSetupOpen: true }),
  setSettingsModalOpen: (open) =>
    set(open ? { settingsModalOpen: true } : { settingsModalOpen: false, settingsFocus: null }),
  openSettingsModal: (focus = null) => set({ settingsModalOpen: true, settingsFocus: focus }),
  setAppSurface: (appSurface) => set({ appSurface }),
  setLoopTab: (loopTab) => set({ loopTab, appSurface: 'loop' }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  toggleSidebarCollapsed: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  openRaqimWithFilter: (filter) =>
    set({ appSurface: 'bibliography', raqimListFilter: filter, bibliographyDrawerOpen: true }),
  clearRaqimListFilter: () => set({ raqimListFilter: null }),
  setBibliographyDrawerOpen: (bibliographyDrawerOpen) => set({ bibliographyDrawerOpen }),
  toggleBibliographyDrawer: () =>
    set((s) => ({ bibliographyDrawerOpen: !s.bibliographyDrawerOpen })),
  setBibliographyTask: (bibliographyTask) => set({ bibliographyTask }),
  setBibliographyTaskDetail: (bibliographyTaskDetail) => set({ bibliographyTaskDetail }),
  setBibliographyViewMode: (bibliographyViewMode) => set({ bibliographyViewMode }),
  setBibliographyImportStatus: (bibliographyImportStatus) => set({ bibliographyImportStatus }),
  setFocusMode: (focusMode) => set({ focusMode }),
  toggleFocusMode: () => set((s) => ({ focusMode: !s.focusMode })),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  toggleCommandPalette: () => set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen })),
  jumpToManuscriptOffset: (offset, length) =>
    set({
      appSurface: 'loop',
      loopTab: 'manuscript',
      manuscriptJumpTarget: { offset, length, nonce: Date.now() + Math.random() }
    }),
  clearManuscriptJumpTarget: () => set({ manuscriptJumpTarget: null })
}))
