import { create } from 'zustand'
import type { DisciplineProfile } from '../../engine/tasnif/citation-metrics'

const VALID_PROFILES = new Set<DisciplineProfile>(['general', 'stem_clinical', 'humanities_legal'])

function normalizeProfile(value: unknown): DisciplineProfile {
  return typeof value === 'string' && VALID_PROFILES.has(value as DisciplineProfile)
    ? (value as DisciplineProfile)
    : 'general'
}

function normalizeAuthors(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
  }
  return out
}

interface AppSettingsState {
  notifyOnLongTasks: boolean
  disciplineProfile: DisciplineProfile
  manuscriptAuthors: string[]
  hydrated: boolean
  initialize: () => Promise<void>
  setNotifyOnLongTasks: (enabled: boolean) => Promise<void>
  setDisciplineProfile: (profile: DisciplineProfile) => Promise<void>
  setManuscriptAuthors: (authors: string[]) => Promise<void>
}

let initializePromise: Promise<void> | null = null

export const useAppSettingsStore = create<AppSettingsState>((set) => ({
  notifyOnLongTasks: true,
  disciplineProfile: 'general',
  manuscriptAuthors: [],
  hydrated: false,

  initialize: async () => {
    if (initializePromise) return initializePromise

    initializePromise = (async () => {
      try {
        const settings = (await window.api?.loadSettings()) as Record<string, unknown> | undefined
        set({
          notifyOnLongTasks: settings?.notifyOnLongTasks !== false,
          disciplineProfile: normalizeProfile(settings?.disciplineProfile),
          manuscriptAuthors: normalizeAuthors(settings?.manuscriptAuthors),
          hydrated: true
        })
      } catch {
        set({
          notifyOnLongTasks: true,
          disciplineProfile: 'general',
          manuscriptAuthors: [],
          hydrated: true
        })
      }
    })()

    return initializePromise
  },

  setNotifyOnLongTasks: async (enabled) => {
    set({ notifyOnLongTasks: enabled })
    try {
      const prev = ((await window.api?.loadSettings()) ?? {}) as Record<string, unknown>
      await window.api?.saveSettings({ ...prev, notifyOnLongTasks: enabled })
    } catch {
      /* ignore */
    }
  },

  setDisciplineProfile: async (profile) => {
    const normalized = normalizeProfile(profile)
    set({ disciplineProfile: normalized })
    try {
      const prev = ((await window.api?.loadSettings()) ?? {}) as Record<string, unknown>
      await window.api?.saveSettings({ ...prev, disciplineProfile: normalized })
    } catch {
      /* ignore */
    }
  },

  setManuscriptAuthors: async (authors) => {
    const normalized = normalizeAuthors(authors)
    set({ manuscriptAuthors: normalized })
    try {
      const prev = ((await window.api?.loadSettings()) ?? {}) as Record<string, unknown>
      await window.api?.saveSettings({ ...prev, manuscriptAuthors: normalized })
    } catch {
      /* ignore */
    }
  }
}))
