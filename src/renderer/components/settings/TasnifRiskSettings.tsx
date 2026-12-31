import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DisciplineProfile } from '../../../engine/tasnif/citation-metrics'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { parseManuscriptAuthorsInput } from '../../utils/tasnif-ui'

const PROFILES: DisciplineProfile[] = ['general', 'stem_clinical', 'humanities_legal']

export default function TasnifRiskSettings() {
  const { t } = useTranslation()
  const hydrated = useAppSettingsStore((s) => s.hydrated)
  const initialize = useAppSettingsStore((s) => s.initialize)
  const disciplineProfile = useAppSettingsStore((s) => s.disciplineProfile)
  const manuscriptAuthors = useAppSettingsStore((s) => s.manuscriptAuthors)
  const setDisciplineProfile = useAppSettingsStore((s) => s.setDisciplineProfile)
  const setManuscriptAuthors = useAppSettingsStore((s) => s.setManuscriptAuthors)

  const [authorsDraft, setAuthorsDraft] = useState('')

  useEffect(() => {
    void initialize()
  }, [initialize])

  useEffect(() => {
    setAuthorsDraft(manuscriptAuthors.join('\n'))
  }, [manuscriptAuthors])

  const commitAuthors = () => {
    void setManuscriptAuthors(parseManuscriptAuthorsInput(authorsDraft))
  }

  return (
    <div className="mt-4 rounded-md border border-border bg-muted/20 p-3 text-start">
      <h3 className="text-xs font-semibold text-foreground">{t('settings.tasnif.title')}</h3>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        {t('settings.tasnif.subtitle')}
      </p>

      <label
        className="mt-3 block text-xs font-medium text-foreground"
        htmlFor="tasnif-discipline-profile"
      >
        {t('settings.tasnif.profileLabel')}
      </label>
      <select
        id="tasnif-discipline-profile"
        disabled={!hydrated}
        value={disciplineProfile}
        onChange={(e) => void setDisciplineProfile(e.target.value as DisciplineProfile)}
        className="mt-1 w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        {PROFILES.map((p) => (
          <option key={p} value={p}>
            {t(`settings.tasnif.profiles.${p}`)}
          </option>
        ))}
      </select>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        {t(`settings.tasnif.profileHints.${disciplineProfile}`)}
      </p>

      <label
        className="mt-3 block text-xs font-medium text-foreground"
        htmlFor="tasnif-manuscript-authors"
      >
        {t('settings.tasnif.authorsLabel')}
      </label>
      <textarea
        id="tasnif-manuscript-authors"
        rows={2}
        disabled={!hydrated}
        value={authorsDraft}
        onChange={(e) => setAuthorsDraft(e.target.value)}
        onBlur={commitAuthors}
        placeholder={t('settings.tasnif.authorsPlaceholder')}
        className="mt-1 w-full resize-y rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      />
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        {t('settings.tasnif.authorsHint')}
      </p>
    </div>
  )
}
