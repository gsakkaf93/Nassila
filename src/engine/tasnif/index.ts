export {
  parseCrossrefRetraction,
  parseOpenAlexRetraction,
  mergeRetractionSignals,
  detectRetraction,
  retractionSeverity,
  RETRACTION_SEVERITY,
  type RetractionStatus,
  type RetractionSource,
  type RetractionSignal,
  type CrossrefDateField,
  type CrossrefUpdateEntry,
  type CrossrefRelationEntry,
  type CrossrefRetractionMetadata,
  type OpenAlexRetractionMetadata
} from './retraction'

export {
  detectPreprint,
  extractPublishedVersionLinks,
  validatePublishedCandidate,
  buildPreprintUpgradeSuggestion,
  type PreprintServer,
  type PreprintMatchBasis,
  type CrossrefPreprintMetadata,
  type OpenAlexLocation,
  type OpenAlexPreprintMetadata,
  type PreprintDetection,
  type PreprintValidationDetail,
  type PreprintUpgradeSuggestion
} from './preprint'

export {
  computeCitationAge,
  computeSelfCitationAndConcentration,
  type DisciplineProfile,
  type MetricAdvisorySeverity,
  type CitationMetricAdvisory,
  type AgeBucket,
  type CitationAgeOptions,
  type CitationAgeReport,
  type SelfCitationLevel,
  type AuthorMatchKind,
  type SelfCitationMatch,
  type ConcentrationEntry,
  type SelfCitationOptions,
  type SelfCitationAndConcentrationReport
} from './citation-metrics'

export {
  computePredatoryListCadence,
  PREDATORY_FRESH_MAX_DAYS,
  PREDATORY_DUE_MAX_DAYS,
  type PredatoryCadenceInput,
  type PredatoryListCadence,
  type PredatoryRefreshStatus
} from '../predatory/cadence'
