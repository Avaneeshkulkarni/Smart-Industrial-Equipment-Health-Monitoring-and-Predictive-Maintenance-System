// =============================================================================
// RFC 4180 CSV Pre-Upload Validation Utilities
// Matches backend/app/api/ml.py contracts without modifying source files or
// loading arbitrarily large CSV files wholly into browser memory.
// =============================================================================

export const REQUIRED_CSV_COLUMNS = [
  'vibration_rms',
  'temperature_motor',
  'current_phase_avg',
  'pressure_level',
  'rpm',
  'ambient_temp',
  'hours_since_maintenance',
  'operating_mode',
] as const;

export const NUMERIC_CSV_COLUMNS = REQUIRED_CSV_COLUMNS.filter(
  (c) => c !== 'operating_mode',
);

export function resolveCsvMaxMbConfig(rawEnv: unknown = import.meta.env?.VITE_MAX_CSV_SIZE_MB): {
  limitMb: number;
  limitBytes: number;
  configWarning: string | null;
} {
  if (rawEnv === undefined || rawEnv === null || String(rawEnv).trim() === '') {
    return {
      limitMb: 25,
      limitBytes: 25 * 1024 * 1024,
      configWarning: null,
    };
  }
  const parsed = Number(rawEnv);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return {
      limitMb: 25,
      limitBytes: 25 * 1024 * 1024,
      configWarning: `Invalid VITE_MAX_CSV_SIZE_MB setting ("${String(rawEnv)}"); using default 25 MB browser safeguard.`,
    };
  }
  return {
    limitMb: parsed,
    limitBytes: parsed * 1024 * 1024,
    configWarning: null,
  };
}

const CSV_SIZE_CONFIG = resolveCsvMaxMbConfig();
export const MAX_CSV_FILE_MB = CSV_SIZE_CONFIG.limitMb;
export const MAX_CSV_FILE_BYTES = CSV_SIZE_CONFIG.limitBytes;
export const CSV_SIZE_CONFIG_WARNING = CSV_SIZE_CONFIG.configWarning;
export const HEADER_INSPECT_SLICE_BYTES = 512 * 1024;

export interface CsvValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  headers: string[];
  duplicateHeaders: string[];
  ignoredColumns: string[];
  missingColumns: string[];
  encoding: 'utf-8' | 'latin-1' | null;
  bomDetected: boolean;
  scannedDataRows: number;
  missingNumericCellsInScan: number;
  malformedRowNumbers: number[];
  fullyScanned: boolean;
  truncatedMidRecord: boolean;
  truncatedByRecordCap: boolean;
}

export interface ParsedCsvOutput {
  records: string[][];
  truncatedMidRecord: boolean;
  truncatedByRecordCap: boolean;
  unclosedQuote: boolean;
  malformedQuote: boolean;
}

/**
 * State-machine RFC 4180 CSV parser handling quoted fields, escaped quotes
 * (`""`), embedded commas/newlines inside quotes, and CRLF/LF endings.
 * When `dropIncompleteTrailingRecord` is true (used on prefix slices), an
 * unterminated trailing record or open quoted field is safely omitted rather
 * than misclassified as malformed.
 */
export function parseCsvRecordsDetailed(
  text: string,
  maxRecords: number = 1000,
  options?: { dropIncompleteTrailingRecord?: boolean },
): ParsedCsvOutput {
  const dropIncomplete = Boolean(options?.dropIncompleteTrailingRecord);
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let justClosedQuote = false;
  let malformedQuote = false;

  const hasRemainingNonWhitespace = (startIdx: number): boolean => {
    for (let j = startIdx; j < text.length; j++) {
      const c = text[j];
      if (c !== ' ' && c !== '\t' && c !== '\r' && c !== '\n') return true;
    }
    return false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length > 0 || justClosedQuote) {
        malformedQuote = true;
        justClosedQuote = false;
        field += ch;
      } else {
        inQuotes = true;
      }
    } else if (ch === ',') {
      justClosedQuote = false;
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      justClosedQuote = false;
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0) || row.length > 1) {
        records.push(row);
        if (records.length >= maxRecords) {
          return {
            records,
            truncatedMidRecord: false,
            truncatedByRecordCap: hasRemainingNonWhitespace(i + 1),
            unclosedQuote: false,
            malformedQuote,
          };
        }
      }
      row = [];
    } else if (ch === '\n') {
      justClosedQuote = false;
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0) || row.length > 1) {
        records.push(row);
        if (records.length >= maxRecords) {
          return {
            records,
            truncatedMidRecord: false,
            truncatedByRecordCap: hasRemainingNonWhitespace(i + 1),
            unclosedQuote: false,
            malformedQuote,
          };
        }
      }
      row = [];
    } else {
      if (justClosedQuote) {
        malformedQuote = true;
        justClosedQuote = false;
      }
      field += ch;
    }
  }

  const hasTrailingContent = inQuotes || field.length > 0 || row.length > 0;
  if (hasTrailingContent) {
    if (dropIncomplete) {
      return {
        records,
        truncatedMidRecord: true,
        truncatedByRecordCap: false,
        unclosedQuote: false,
        malformedQuote,
      };
    }
    if (inQuotes) {
      return {
        records,
        truncatedMidRecord: false,
        truncatedByRecordCap: false,
        unclosedQuote: true,
        malformedQuote,
      };
    }
    row.push(field);
    if (row.some((c) => c.length > 0) || row.length > 1) {
      records.push(row);
    }
  }

  return {
    records,
    truncatedMidRecord: false,
    truncatedByRecordCap: false,
    unclosedQuote: false,
    malformedQuote,
  };
}

export function parseCsvRecords(text: string, maxRecords: number = 1000): string[][] {
  return parseCsvRecordsDetailed(text, maxRecords).records;
}

/**
 * Trim only an incomplete trailing UTF-8 multibyte character split across a
 * fixed byte prefix boundary, preserving valid multi-line / quoted records intact.
 */
function trimIncompleteUtf8Tail(bytes: Uint8Array): Uint8Array {
  const len = bytes.length;
  if (len === 0) return bytes;

  // Walk back up to 3 bytes over UTF-8 continuation bytes (10xxxxxx)
  let contCount = 0;
  while (contCount < 3 && len - 1 - contCount >= 0) {
    const b = bytes[len - 1 - contCount];
    if ((b & 0xc0) === 0x80) {
      contCount += 1;
    } else {
      break;
    }
  }

  const starterIdx = len - 1 - contCount;
  if (starterIdx < 0) return bytes;
  const starter = bytes[starterIdx];
  // ASCII byte at end -> complete
  if ((starter & 0x80) === 0) return bytes;

  let expectedTotal = 1;
  if ((starter & 0xe0) === 0xc0) expectedTotal = 2;
  else if ((starter & 0xf0) === 0xe0) expectedTotal = 3;
  else if ((starter & 0xf8) === 0xf0) expectedTotal = 4;

  const actualTotal = len - starterIdx;
  if (actualTotal < expectedTotal) {
    return bytes.slice(0, starterIdx);
  }
  return bytes;
}

function decodeCsvSlice(bytes: Uint8Array, isPrefixSlice: boolean): {
  text: string;
  encoding: 'utf-8' | 'latin-1';
  bomDetected: boolean;
} {
  let working = bytes;
  let bomDetected = false;
  if (working.length >= 3 && working[0] === 0xef && working[1] === 0xbb && working[2] === 0xbf) {
    bomDetected = true;
    working = working.slice(3);
  }

  const utfBytes = isPrefixSlice ? trimIncompleteUtf8Tail(working) : working;

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(utfBytes);
    return { text, encoding: 'utf-8', bomDetected };
  } catch {
    const text = new TextDecoder('iso-8859-1').decode(working);
    return { text, encoding: 'latin-1', bomDetected };
  }
}

// Exact default STR_NA_VALUES from pandas 2.3.3 (`keep_default_na=True`, case-sensitive)
const PANDAS_DEFAULT_NA_VALUES = new Set([
  '',
  '#N/A',
  '#N/A N/A',
  '#NA',
  '-1.#IND',
  '-1.#QNAN',
  '-NaN',
  '-nan',
  '1.#IND',
  '1.#QNAN',
  '<NA>',
  'N/A',
  'NA',
  'NULL',
  'NaN',
  'None',
  'n/a',
  'nan',
  'null',
]);

function isMissingCell(raw: string): boolean {
  return raw.trim() === '' || PANDAS_DEFAULT_NA_VALUES.has(raw);
}

// Matches Python decimal/scientific float literals; rejects 0x/0b/0o prefixes and underscores.
const PYTHON_DECIMAL_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function isValidBackendFloatCell(raw: string): boolean {
  const trimmed = raw.trim();
  if (!PYTHON_DECIMAL_RE.test(trimmed)) return false;
  return Number.isFinite(Number(trimmed));
}

export async function validateCsvFileBeforeUpload(
  file: File,
  options?: { sliceBytesOverride?: number; maxRecordsOverride?: number },
): Promise<CsvValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (CSV_SIZE_CONFIG_WARNING) {
    warnings.push(CSV_SIZE_CONFIG_WARNING);
  }

  if (!file.name.toLowerCase().endsWith('.csv')) {
    errors.push(`Invalid file extension for "${file.name}". Only .csv files are accepted.`);
    return {
      valid: false,
      errors,
      warnings,
      headers: [],
      duplicateHeaders: [],
      ignoredColumns: [],
      missingColumns: [...REQUIRED_CSV_COLUMNS],
      encoding: null,
      bomDetected: false,
      scannedDataRows: 0,
      missingNumericCellsInScan: 0,
      malformedRowNumbers: [],
      fullyScanned: false,
      truncatedMidRecord: false,
      truncatedByRecordCap: false,
    };
  }

  if (file.size === 0) {
    errors.push('Selected CSV file is empty (0 bytes).');
    return {
      valid: false,
      errors,
      warnings,
      headers: [],
      duplicateHeaders: [],
      ignoredColumns: [],
      missingColumns: [...REQUIRED_CSV_COLUMNS],
      encoding: null,
      bomDetected: false,
      scannedDataRows: 0,
      missingNumericCellsInScan: 0,
      malformedRowNumbers: [],
      fullyScanned: true,
      truncatedMidRecord: false,
      truncatedByRecordCap: false,
    };
  }

  if (file.size > MAX_CSV_FILE_BYTES) {
    errors.push(
      `File size (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the configurable frontend upload safeguard (${MAX_CSV_FILE_MB} MB; browser guard only).`,
    );
    return {
      valid: false,
      errors,
      warnings,
      headers: [],
      duplicateHeaders: [],
      ignoredColumns: [],
      missingColumns: [],
      encoding: null,
      bomDetected: false,
      scannedDataRows: 0,
      missingNumericCellsInScan: 0,
      malformedRowNumbers: [],
      fullyScanned: false,
      truncatedMidRecord: false,
      truncatedByRecordCap: false,
    };
  }

  const sliceLimit = options?.sliceBytesOverride ?? HEADER_INSPECT_SLICE_BYTES;
  const isPrefixSlice = file.size > sliceLimit;
  const sliceBlob = isPrefixSlice ? file.slice(0, sliceLimit) : file;
  const buffer = await sliceBlob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const decoded = decodeCsvSlice(bytes, isPrefixSlice);

  if (!decoded.text.trim()) {
    errors.push('Selected CSV file contains no readable data.');
    return {
      valid: false,
      errors,
      warnings,
      headers: [],
      duplicateHeaders: [],
      ignoredColumns: [],
      missingColumns: [...REQUIRED_CSV_COLUMNS],
      encoding: decoded.encoding,
      bomDetected: decoded.bomDetected,
      scannedDataRows: 0,
      missingNumericCellsInScan: 0,
      malformedRowNumbers: [],
      fullyScanned: !isPrefixSlice,
      truncatedMidRecord: false,
      truncatedByRecordCap: false,
    };
  }

  const maxRecordsLimit =
    options?.maxRecordsOverride ?? (isPrefixSlice ? 550 : Number.MAX_SAFE_INTEGER);
  const {
    records,
    truncatedMidRecord,
    truncatedByRecordCap,
    unclosedQuote,
    malformedQuote,
  } = parseCsvRecordsDetailed(decoded.text, maxRecordsLimit, {
    dropIncompleteTrailingRecord: isPrefixSlice,
  });

  if (unclosedQuote) {
    errors.push('Malformed CSV: unclosed quoted field reaches end of file.');
  }
  if (malformedQuote) {
    errors.push('Malformed CSV: unexpected quotation mark in unquoted field or characters following closing quote.');
  }

  const fullyScanned = !isPrefixSlice && !truncatedByRecordCap && !truncatedMidRecord;

  if (records.length === 0) {
    errors.push('Unable to parse complete CSV header row within inspected input.');
    return {
      valid: false,
      errors,
      warnings,
      headers: [],
      duplicateHeaders: [],
      ignoredColumns: [],
      missingColumns: [...REQUIRED_CSV_COLUMNS],
      encoding: decoded.encoding,
      bomDetected: decoded.bomDetected,
      scannedDataRows: 0,
      missingNumericCellsInScan: 0,
      malformedRowNumbers: [],
      fullyScanned,
      truncatedMidRecord,
      truncatedByRecordCap,
    };
  }

  const rawHeaders = records[0].map((h) => h.trim());
  const seen = new Map<string, number>();
  const duplicateHeaders: string[] = [];
  for (const h of rawHeaders) {
    if (!h) continue;
    const count = (seen.get(h) ?? 0) + 1;
    seen.set(h, count);
    if (count === 2) duplicateHeaders.push(h);
  }

  const headerSet = new Set(rawHeaders);
  const missingColumns = REQUIRED_CSV_COLUMNS.filter((col) => !headerSet.has(col));
  const requiredSet = new Set<string>(REQUIRED_CSV_COLUMNS);
  const ignoredColumns = rawHeaders.filter((h) => h && !requiredSet.has(h));

  if (duplicateHeaders.length > 0) {
    errors.push(`Duplicate column headers detected: ${duplicateHeaders.join(', ')}.`);
  }

  if (missingColumns.length > 0) {
    errors.push(`Missing required columns: ${missingColumns.join(', ')}.`);
  }

  const dataRows = records.slice(1);
  if (dataRows.length === 0) {
    errors.push('Uploaded CSV contains headers only and 0 data rows.');
  }

  // Validate scanned rows for malformed column counts and non-numeric text (matching ml.py)
  const colIndexByName = new Map<string, number>();
  rawHeaders.forEach((h, idx) => {
    if (!colIndexByName.has(h)) colIndexByName.set(h, idx);
  });

  const malformedRowNumbers: number[] = [];
  let missingNumericCellsInScan = 0;
  const numericErrors: string[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = i + 1;
    if (row.length !== rawHeaders.length) {
      malformedRowNumbers.push(rowNumber);
    }
    for (const col of NUMERIC_CSV_COLUMNS) {
      const idx = colIndexByName.get(col);
      if (idx === undefined) continue;
      const cell = row[idx] ?? '';
      if (isMissingCell(cell)) {
        missingNumericCellsInScan += 1;
        continue;
      }
      if (!isValidBackendFloatCell(cell)) {
        if (numericErrors.length < 3) {
          numericErrors.push(`Row ${rowNumber}, column "${col}" has invalid numeric text ("${cell.trim()}").`);
        }
      }
    }
  }

  if (numericErrors.length > 0) {
    errors.push(...numericErrors);
  }

  if (malformedRowNumbers.length > 0) {
    errors.push(
      `Malformed CSV row length at data row${malformedRowNumbers.length === 1 ? '' : 's'} ${malformedRowNumbers
        .slice(0, 5)
        .join(', ')}${malformedRowNumbers.length > 5 ? '…' : ''} (expected ${rawHeaders.length} columns).`,
    );
  }

  if (isPrefixSlice || truncatedByRecordCap) {
    const scopeReason = isPrefixSlice
      ? `${Math.round(sliceLimit / 1024)} KB preview slice`
      : `client scan limit of ${maxRecordsLimit - 1} data rows`;
    warnings.push(
      `Prefix inspection only: validated the first ${dataRows.length} complete data row${
        dataRows.length === 1 ? '' : 's'
      } (${scopeReason})${
        truncatedMidRecord ? ' (boundary cut inside a trailing quoted/multiline row was skipped safely)' : ''
      }. Rows beyond this subset were NOT client-validated and rely on full server-side validation.`,
    );
  }
  if (missingNumericCellsInScan > 0) {
    warnings.push(
      `Detected ${missingNumericCellsInScan} missing numeric observation${
        missingNumericCellsInScan === 1 ? '' : 's'
      } in scanned rows (backend SimpleImputer will impute missing model inputs).`,
    );
  }
  if (ignoredColumns.length > 0) {
    warnings.push(
      `Additional columns ignored as model inputs: ${ignoredColumns.join(', ')}.`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    headers: rawHeaders,
    duplicateHeaders,
    ignoredColumns,
    missingColumns,
    encoding: decoded.encoding,
    bomDetected: decoded.bomDetected,
    scannedDataRows: dataRows.length,
    missingNumericCellsInScan,
    malformedRowNumbers,
    fullyScanned,
    truncatedMidRecord,
    truncatedByRecordCap,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Serializes a single CSV cell per RFC 4180 with spreadsheet formula-injection
 * neutralization for untrusted string values, while preserving finite numeric
 * values (including negative and zero numbers) and null/undefined as empty.
 */
export function serializeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  let text = String(value);
  if (/^(?:[=+\-@\t\r\n]|\s+[=+\-@])/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function serializeCsvRow(values: unknown[]): string {
  return values.map((v) => serializeCsvCell(v)).join(',');
}
