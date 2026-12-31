export const THRESHOLDS = {
  openalex: {
    titleSimilarityMin: 0.88,
    corroboratedTitleMin: 0.76,
    yearSkewMax: 1
  },
  l3: {
    lowMaxExclusive: 0.25,
    mediumMaxExclusive: 0.5
  },
  http: {
    abstractMaxBytes: 2 * 1024 * 1024,
    fullTextMaxBytes: 8 * 1024 * 1024,
    requestTimeoutMs: 15_000
  }
} as const
