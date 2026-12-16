import type { SensorReading } from '../types';

// =============================================================================
// Chart Data & Timestamp Utilities
// Preserves chronological UTC ordering, real zero values, null gaps, and
// honest coverage diagnostics without fabricating data or coercing missing values.
// =============================================================================

export type TimeWindow = '1H' | '6H' | '24H' | '7D' | '30D' | 'ALL';

export const BACKEND_SENSOR_ROW_CAP = 500;
export const STALE_READING_THRESHOLD_MS = 5 * 60 * 1000;

export const TIME_WINDOW_OPTIONS: { value: TimeWindow; label: string; shortLabel: string }[] = [
  { value: '1H', label: 'Last 60 minutes', shortLabel: '1H' },
  { value: '6H', label: 'Last 6 hours', shortLabel: '6H' },
  { value: '24H', label: 'Last 24 hours', shortLabel: '24H' },
  { value: '7D', label: 'Last 7 days', shortLabel: '7D' },
  { value: '30D', label: 'Last 30 days', shortLabel: '30D' },
  { value: 'ALL', label: 'All recorded', shortLabel: 'ALL' },
];

export const WINDOW_DURATION_MS: Record<TimeWindow, number> = {
  '1H': 60 * 60 * 1000,
  '6H': 6 * 60 * 60 * 1000,
  '24H': 24 * 60 * 60 * 1000,
  '7D': 7 * 24 * 60 * 60 * 1000,
  '30D': 30 * 24 * 60 * 60 * 1000,
  'ALL': Number.POSITIVE_INFINITY,
};

export interface ParsedTimestamp {
  ok: boolean;
  ms: number;
  raw: string;
  timezoneAssumedUtc: boolean;
  isFuture: boolean;
}

const HAS_EXPLICIT_TZ_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const NAIVE_ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/**
 * Parse backend timestamps safely.
 * Backend SQLite/Python services frequently emit timezone-naive UTC strings
 * (datetime.utcnow().isoformat()). Treating naive timestamps as local browser
 * time causes hours-long offsets; we parse naive ISO strings explicitly as UTC
 * while respecting explicit Z / ±HH:MM offsets and flagging ambiguity.
 */
export function parseSensorTimestamp(
  raw: unknown,
  referenceNowMs: number = Date.now(),
): ParsedTimestamp {
  if (typeof raw !== 'string') {
    return { ok: false, ms: Number.NaN, raw: '', timezoneAssumedUtc: false, isFuture: false };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, ms: Number.NaN, raw: trimmed, timezoneAssumedUtc: false, isFuture: false };
  }

  let normalized = trimmed;
  let timezoneAssumedUtc = false;

  if (!HAS_EXPLICIT_TZ_RE.test(trimmed) && NAIVE_ISO_DATETIME_RE.test(trimmed)) {
    normalized = `${trimmed.replace(' ', 'T')}Z`;
    timezoneAssumedUtc = true;
  }

  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) {
    return { ok: false, ms: Number.NaN, raw: trimmed, timezoneAssumedUtc, isFuture: false };
  }

  const isFuture = ms > referenceNowMs + 60_000;
  return { ok: true, ms, raw: trimmed, timezoneAssumedUtc, isFuture };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Deterministic UTC axis formatter */
export function formatTimestampForAxis(ms: number, window: TimeWindow): string {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const hh = pad2(d.getUTCHours());
  const mm = pad2(d.getUTCMinutes());
  if (window === '1H' || window === '6H' || window === '24H') {
    return `${hh}:${mm}`;
  }
  const mon = pad2(d.getUTCMonth() + 1);
  const day = pad2(d.getUTCDate());
  if (window === '7D' || window === 'ALL') {
    return `${mon}/${day} ${hh}:${mm}`;
  }
  return `${mon}/${day}`;
}

/** Backwards-compatible alias for relative timestamp labels */
export const getRelativeTime = formatRelativeAge;

/** Deterministic UTC date+time range label (always includes dates across multi-day spans) */
export function formatDateTimeRangeUtc(
  earliestMs: number | null | undefined,
  latestMs: number | null | undefined,
): string {
  if (
    typeof earliestMs !== 'number' ||
    !Number.isFinite(earliestMs) ||
    typeof latestMs !== 'number' ||
    !Number.isFinite(latestMs)
  ) {
    return 'Unavailable';
  }
  const start = new Date(earliestMs);
  const end = new Date(latestMs);
  const startDate = `${start.getUTCFullYear()}-${pad2(start.getUTCMonth() + 1)}-${pad2(
    start.getUTCDate(),
  )}`;
  const endDate = `${end.getUTCFullYear()}-${pad2(end.getUTCMonth() + 1)}-${pad2(end.getUTCDate())}`;
  const startTime = `${pad2(start.getUTCHours())}:${pad2(start.getUTCMinutes())}`;
  const endTime = `${pad2(end.getUTCHours())}:${pad2(end.getUTCMinutes())}`;

  if (startDate === endDate) {
    return `${startDate} ${startTime}–${endTime} UTC`;
  }
  return `${startDate} ${startTime} – ${endDate} ${endTime} UTC`;
}

/** Deterministic UTC tooltip / audit timestamp formatter */
export function formatTimestampUtc(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'Unavailable';
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(
    d.getUTCHours(),
  )}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())} UTC`;
}

export function formatRelativeAge(ms: number | null | undefined, referenceNowMs: number = Date.now()): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const diffSec = Math.round((referenceNowMs - ms) / 1000);
  if (diffSec < -60) return 'Future timestamp';
  if (diffSec < 60) return `${Math.max(0, diffSec)}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export interface ChartDataPoint {
  timestamp: string;
  timestampMs: number;
  displayTime: string;
  value: number | null;
  conflictingValues?: number[];
  timezoneAssumedUtc: boolean;
  isFuture: boolean;
  warningThreshold?: number;
  criticalThreshold?: number;
}

export interface SeriesStats {
  current: number | null;
  avg: number | null;
  min: number | null;
  max: number | null;
  validCount: number;
  missingCount: number;
}

export interface SensorSeriesResult {
  points: ChartDataPoint[];
  stats: SeriesStats;
  rawRowCount: number;
  hitRowCap: boolean;
  coveredSpanMs: number;
  earliestMs: number | null;
  latestMs: number | null;
  invalidTimestampCount: number;
  duplicateTimestampCount: number;
  conflictingDuplicateCount: number;
  futureTimestampCount: number;
  timezoneAssumedUtcCount: number;
  domainMin: number | null;
  domainMax: number | null;
}

function roundValue(val: number, decimals: number = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

/**
 * Convert raw SensorReading[] (sorted or unsorted, single- or multi-parameter)
 * into a chronological, null-preserving ChartDataPoint[] series plus data quality
 * and coverage metadata.
 */
export function buildSensorSeries(
  readings: SensorReading[],
  paramKey: string,
  window: TimeWindow,
  options?: {
    warningThreshold?: number;
    criticalThreshold?: number;
    decimalPlaces?: number;
    referenceNowMs?: number;
  },
): SensorSeriesResult {
  const referenceNowMs = options?.referenceNowMs ?? Date.now();
  const decimals = options?.decimalPlaces ?? 2;
  const warningThreshold =
    typeof options?.warningThreshold === 'number' && Number.isFinite(options.warningThreshold)
      ? options.warningThreshold
      : undefined;
  const criticalThreshold =
    typeof options?.criticalThreshold === 'number' && Number.isFinite(options.criticalThreshold)
      ? options.criticalThreshold
      : undefined;

  if (!Array.isArray(readings) || readings.length === 0) {
    return {
      points: [],
      stats: { current: null, avg: null, min: null, max: null, validCount: 0, missingCount: 0 },
      rawRowCount: readings?.length ?? 0,
      hitRowCap: false,
      coveredSpanMs: 0,
      earliestMs: null,
      latestMs: null,
      invalidTimestampCount: 0,
      duplicateTimestampCount: 0,
      conflictingDuplicateCount: 0,
      futureTimestampCount: 0,
      timezoneAssumedUtcCount: 0,
      domainMin: null,
      domainMax: null,
    };
  }

  // Distinguish single-parameter rows (as produced by backend/app/seed.py) from
  // multi-parameter snapshot rows so an unrelated sensor's row is not treated
  // as a missing value for paramKey.
  const isMultiParamDataset = readings.some(
    (r) => r?.values && typeof r.values === 'object' && Object.keys(r.values).length > 1,
  );

  let invalidTimestampCount = 0;
  let duplicateTimestampCount = 0;
  let conflictingDuplicateCount = 0;
  let futureTimestampCount = 0;
  let timezoneAssumedUtcCount = 0;

  const dedupedByMs = new Map<number, ChartDataPoint>();

  for (const reading of readings) {
    if (!reading || typeof reading !== 'object') continue;
    const valuesObj = reading.values && typeof reading.values === 'object' ? reading.values : {};
    const keys = Object.keys(valuesObj);
    const hasParamKey = Object.prototype.hasOwnProperty.call(valuesObj, paramKey);

    if (!isMultiParamDataset && keys.length > 0 && !hasParamKey) {
      continue;
    }

    const parsed = parseSensorTimestamp(reading.timestamp, referenceNowMs);
    if (!parsed.ok) {
      invalidTimestampCount += 1;
      continue;
    }

    if (parsed.timezoneAssumedUtc) timezoneAssumedUtcCount += 1;
    if (parsed.isFuture) futureTimestampCount += 1;

    const rawVal = hasParamKey ? valuesObj[paramKey] : null;
    const numericVal =
      typeof rawVal === 'number' && Number.isFinite(rawVal) ? roundValue(rawVal, decimals) : null;

    const existing = dedupedByMs.get(parsed.ms);
    if (existing) {
      duplicateTimestampCount += 1;
      const priorConflicts = existing.conflictingValues
        ? [...existing.conflictingValues]
        : existing.value !== null
        ? [existing.value]
        : [];
      const hasConflict =
        existing.value !== null &&
        numericVal !== null &&
        Math.abs(existing.value - numericVal) > 1e-9;

      if (hasConflict) {
        conflictingDuplicateCount += 1;
      }

      if (numericVal !== null && !priorConflicts.some((v) => Math.abs(v - numericVal) <= 1e-9)) {
        priorConflicts.push(numericVal);
      }

      // Deterministic rule: plot first-seen (latest-returned) finite value when conflicting,
      // preserve all distinct conflicting observations in `conflictingValues` for tooltip & table.
      const resolvedValue = existing.value !== null ? existing.value : numericVal;

      dedupedByMs.set(parsed.ms, {
        ...existing,
        value: resolvedValue,
        conflictingValues: priorConflicts.length > 1 ? priorConflicts : undefined,
      });
      continue;
    }

    dedupedByMs.set(parsed.ms, {
      timestamp: parsed.raw,
      timestampMs: parsed.ms,
      displayTime: formatTimestampForAxis(parsed.ms, window),
      value: numericVal,
      timezoneAssumedUtc: parsed.timezoneAssumedUtc,
      isFuture: parsed.isFuture,
      warningThreshold,
      criticalThreshold,
    });
  }

  const points = Array.from(dedupedByMs.values()).sort((a, b) => a.timestampMs - b.timestampMs);

  let validSum = 0;
  let validCount = 0;
  let missingCount = 0;
  let minVal: number | null = null;
  let maxVal: number | null = null;
  let currentVal: number | null = null;
  let earliestMs: number | null = null;
  let latestMs: number | null = null;

  for (const pt of points) {
    if (earliestMs === null) earliestMs = pt.timestampMs;
    latestMs = pt.timestampMs;

    if (pt.value === null) {
      missingCount += 1;
    } else {
      validCount += 1;
      validSum += pt.value;
      // Do not treat future timestamps as valid current observations
      if (!pt.isFuture) {
        currentVal = pt.value;
      }
      if (minVal === null || pt.value < minVal) minVal = pt.value;
      if (maxVal === null || pt.value > maxVal) maxVal = pt.value;
    }
  }

  const rawRowCount = readings.length;
  const hitRowCap = rawRowCount >= BACKEND_SENSOR_ROW_CAP;
  const coveredSpanMs = earliestMs !== null && latestMs !== null ? latestMs - earliestMs : 0;

  return {
    points,
    stats: {
      current: currentVal,
      avg: validCount > 0 ? roundValue(validSum / validCount, decimals) : null,
      min: minVal,
      max: maxVal,
      validCount,
      missingCount,
    },
    rawRowCount,
    hitRowCap,
    coveredSpanMs,
    earliestMs,
    latestMs,
    invalidTimestampCount,
    duplicateTimestampCount,
    conflictingDuplicateCount,
    futureTimestampCount,
    timezoneAssumedUtcCount,
    domainMin: earliestMs,
    domainMax: latestMs,
  };
}

export interface LatestParameterObservation {
  value: number | null;
  timestampMs: number | null;
  timestampProvenance: 'observed' | 'merged' | 'unavailable';
  timezoneAssumedUtc: boolean;
  isFuture: boolean;
  isStale: boolean;
}

/**
 * Resolve the latest valid observation for a single sensor parameter without
 * misrepresenting a merged `latest=true` snapshot timestamp as the exact
 * collection time of every individual sensor when historical rows differ.
 */
export function resolveLatestParameterObservation(
  paramKey: string,
  latestMergedReading: SensorReading | null | undefined,
  historicalReadings: SensorReading[] | undefined,
  options?: { decimalPlaces?: number; referenceNowMs?: number },
): LatestParameterObservation {
  const referenceNowMs = options?.referenceNowMs ?? Date.now();
  const decimals = options?.decimalPlaces ?? 2;

  // 1. Find most recent valid non-future individual observation in chronological history
  let latestHistValue: number | null = null;
  let latestHistParsed: ParsedTimestamp | null = null;

  if (Array.isArray(historicalReadings)) {
    for (const row of historicalReadings) {
      if (!row?.values || !Object.prototype.hasOwnProperty.call(row.values, paramKey)) continue;
      const rawVal = row.values[paramKey];
      if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
      const parsed = parseSensorTimestamp(row.timestamp, referenceNowMs);
      if (!parsed.ok || parsed.isFuture) continue;
      if (!latestHistParsed || parsed.ms > latestHistParsed.ms) {
        latestHistParsed = parsed;
        latestHistValue = roundValue(rawVal, decimals);
      }
    }
  }

  // 2. Inspect merged `?latest=true` payload
  const mergedRawVal =
    latestMergedReading?.values &&
    Object.prototype.hasOwnProperty.call(latestMergedReading.values, paramKey)
      ? latestMergedReading.values[paramKey]
      : undefined;
  const mergedVal =
    typeof mergedRawVal === 'number' && Number.isFinite(mergedRawVal)
      ? roundValue(mergedRawVal, decimals)
      : null;
  const mergedParsed = latestMergedReading
    ? parseSensorTimestamp(latestMergedReading.timestamp, referenceNowMs)
    : null;

  if (mergedVal !== null && mergedParsed?.ok && !mergedParsed.isFuture) {
    // Check if an individual historical observation confirms the merged timestamp & value
    const histMatchesMerged =
      latestHistParsed !== null &&
      latestHistValue !== null &&
      Math.abs(latestHistValue - mergedVal) < 1e-6 &&
      Math.abs(latestHistParsed.ms - mergedParsed.ms) <= 2000;

    if (histMatchesMerged && latestHistParsed) {
      return {
        value: mergedVal,
        timestampMs: latestHistParsed.ms,
        timestampProvenance: 'observed',
        timezoneAssumedUtc: latestHistParsed.timezoneAssumedUtc,
        isFuture: latestHistParsed.isFuture,
        isStale:
          !latestHistParsed.isFuture &&
          referenceNowMs - latestHistParsed.ms > STALE_READING_THRESHOLD_MS,
      };
    }

    // If history exists and has the same reading at an earlier individual time (because
    // backend latest=true merged multiple recent single-param rows onto recent_rows[0].timestamp),
    // report the actual individual observation timestamp when matched, else disclose 'merged'.
    if (
      latestHistParsed !== null &&
      latestHistValue !== null &&
      Math.abs(latestHistValue - mergedVal) < 1e-6 &&
      latestHistParsed.ms < mergedParsed.ms
    ) {
      return {
        value: latestHistValue,
        timestampMs: latestHistParsed.ms,
        timestampProvenance: 'observed',
        timezoneAssumedUtc: latestHistParsed.timezoneAssumedUtc,
        isFuture: latestHistParsed.isFuture,
        isStale:
          !latestHistParsed.isFuture &&
          referenceNowMs - latestHistParsed.ms > STALE_READING_THRESHOLD_MS,
      };
    }

    return {
      value: mergedVal,
      timestampMs: mergedParsed.ms,
      timestampProvenance: 'merged',
      timezoneAssumedUtc: mergedParsed.timezoneAssumedUtc,
      isFuture: mergedParsed.isFuture,
      isStale:
        !mergedParsed.isFuture &&
        referenceNowMs - mergedParsed.ms > STALE_READING_THRESHOLD_MS,
    };
  }

  if (latestHistValue !== null && latestHistParsed?.ok) {
    return {
      value: latestHistValue,
      timestampMs: latestHistParsed.ms,
      timestampProvenance: 'observed',
      timezoneAssumedUtc: latestHistParsed.timezoneAssumedUtc,
      isFuture: false,
      isStale: referenceNowMs - latestHistParsed.ms > STALE_READING_THRESHOLD_MS,
    };
  }

  // Future or invalid merged timestamp cannot be treated as a fresh current observation
  if (mergedParsed?.ok && mergedParsed.isFuture) {
    return {
      value: null,
      timestampMs: mergedParsed.ms,
      timestampProvenance: 'unavailable',
      timezoneAssumedUtc: mergedParsed.timezoneAssumedUtc,
      isFuture: true,
      isStale: true,
    };
  }

  return {
    value: null,
    timestampMs: null,
    timestampProvenance: 'unavailable',
    timezoneAssumedUtc: false,
    isFuture: false,
    isStale: false,
  };
}

/**
 * Backwards-compatible wrapper that returns chronological points using buildSensorSeries.
 */
export function getChartDataFromReadings(
  readings: SensorReading[],
  paramKey: string,
  window: TimeWindow,
  warningThreshold?: number,
  criticalThreshold?: number,
): ChartDataPoint[] {
  return buildSensorSeries(readings, paramKey, window, {
    warningThreshold,
    criticalThreshold,
  }).points;
}

/**
 * Compute statistics solely from valid non-null observations. Returns null when
 * zero valid samples exist (never coerces missing series to 0).
 */
export function computeSeriesStats(data: ChartDataPoint[]): SeriesStats {
  let sum = 0;
  let validCount = 0;
  let missingCount = 0;
  let min: number | null = null;
  let max: number | null = null;
  let current: number | null = null;

  for (const pt of data) {
    if (typeof pt.value !== 'number' || !Number.isFinite(pt.value)) {
      missingCount += 1;
      continue;
    }
    validCount += 1;
    sum += pt.value;
    current = pt.value;
    if (min === null || pt.value < min) min = pt.value;
    if (max === null || pt.value > max) max = pt.value;
  }

  return {
    current: current !== null ? roundValue(current, 2) : null,
    avg: validCount > 0 ? roundValue(sum / validCount, 2) : null,
    min: min !== null ? roundValue(min, 2) : null,
    max: max !== null ? roundValue(max, 2) : null,
    validCount,
    missingCount,
  };
}

/** Get finite sparkline values cleanly (nulls preserved as null, never coerced to 0) */
export function getSparklineDataFromReadings(
  readings: SensorReading[],
  paramKey: string,
): Array<number | null> {
  return buildSensorSeries(readings, paramKey, '1H').points.map((p) => p.value);
}
