const SENSITIVE_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  // Embedded credentials in URIs / driver DSNs (e.g. postgresql+psycopg://user:pass@host/db, smtp://user:pass@host)
  {
    regex: /\b(?:https?|ftp|postgres(?:ql)?|mysql|mariadb|mongodb|redis|amqp|smtp(?:s)?)(?:\+[a-z0-9_.-]+)*:\/\/[^:\s/@]+:[^@\s/]+@[^\s"']+/gi,
    replacement: '[redacted-connection-uri]',
  },
  // Database file paths or DSNs (including driver suffixes like sqlite+pysqlite:/// or postgresql+psycopg://)
  {
    regex: /\b(?:sqlite|postgres(?:ql)?|mysql|mariadb|mongodb|redis|amqp|mssql)(?:\+[a-z0-9_.-]+)*:\/\/[^\s"']+/gi,
    replacement: '[redacted-dsn]',
  },
  // HTTP Authorization headers (Digest multi-param, Basic, Bearer, Token) & standalone tokens / JWTs
  {
    regex: /\bAuthorization\s*:\s*Digest\s+(?:[A-Za-z0-9_-]+\s*=\s*(?:"(?:\\.|[^"\\])*"|[^\s,;]+)(?:\s*,\s*)?)+/gi,
    replacement: 'Authorization: [redacted]',
  },
  {
    regex: /\bAuthorization\s*:\s*(?:Bearer|Basic|Digest|Token)\s+[^\s,;]+/gi,
    replacement: 'Authorization: [redacted]',
  },
  {
    regex: /\b(?:Bearer|Basic|Digest)\s+[A-Za-z0-9\-._~+/=]{8,}/gi,
    replacement: '[redacted-auth]',
  },
  {
    regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[redacted-token]',
  },
  // Headers, quoted, unquoted, or JSON-formatted secret fields (supports X-API-Key & escaped quotes)
  {
    regex: /(["']?\b(?:smtp_password|smtp_user(?:name)?|password|passwd|secret|access_token|refresh_token|x-api-key|x_api_key|api-key|api_key|apikey|token)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;'"}\]]+)/gi,
    replacement: '$1[redacted]',
  },
  // Escaped JSON key/value fragments (e.g. {\"password\": \"abc\\\"def\"})
  {
    regex: /(\\"\b(?:smtp_password|smtp_user(?:name)?|password|passwd|secret|access_token|refresh_token|x-api-key|x_api_key|api-key|api_key|apikey|token)\b\\"\s*[:=]\s*)\\"(?:\\\\\\"|\\\\|[^\\"])*\\"/gi,
    replacement: '$1\\"[redacted]\\"',
  },
  // Server / temp filesystem paths (including leading quotes, parens, = or colons)
  {
    regex: /(^|[\s("'=:])(?:\/(?:tmp|srv|home|Users|var|opt|private|app|etc)\/[^\s):,"']+)/g,
    replacement: '$1[redacted-path]',
  },
];

/**
 * Strips multiline tracebacks, internal/tmp paths, driver DSNs, embedded
 * credentials, JSON/quoted secrets, and auth headers on a best-effort basis.
 * Pattern redaction is defense-in-depth and does not replace server-side
 * exception hygiene or predefined safe fallback messages for 5xx responses.
 */
export function sanitizeErrorMessage(
  error: unknown,
  fallback = 'An unexpected error occurred.',
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
      ? error
      : fallback;

  if (!raw || !raw.trim()) return fallback;

  // Discard stack traces / Traceback blocks beyond the primary message line
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const firstMeaningful =
    lines.find(
      (l) =>
        !/^Traceback\s*\(most recent call last\):/i.test(l) &&
        !/^File\s+"[^"]+",\s+line\s+\d+/i.test(l) &&
        !/^at\s+.+\(.+:\d+:\d+\)/i.test(l),
    ) ?? '';

  if (!firstMeaningful) return fallback;

  let sanitized = firstMeaningful;
  for (const { regex, replacement } of SENSITIVE_PATTERNS) {
    sanitized = sanitized.replace(regex, replacement);
  }
  sanitized = sanitized.replace(/\s+/g, ' ').trim();
  if (!sanitized) return fallback;
  return sanitized.length > 240 ? `${sanitized.slice(0, 237)}...` : sanitized;
}

/**
 * Maps unexpected 5xx server failures to a safe predefined message so raw
 * unhandled exceptions cannot leak unrecognised secret formats. Recognised 4xx
 * validation/domain messages remain visible after sanitization.
 */
export async function extractSafeApiErrorMessage(
  res: Response,
  fallback: string,
): Promise<string> {
  if (res.status >= 500) {
    return `${fallback} (HTTP ${res.status} server error)`;
  }

  try {
    const body = await res.json();
    if (typeof body?.detail === 'string' && body.detail.trim()) {
      return sanitizeErrorMessage(body.detail, `${fallback} (${res.status})`);
    }
    if (Array.isArray(body?.detail) && body.detail[0]?.msg) {
      return sanitizeErrorMessage(String(body.detail[0].msg), `${fallback} (${res.status})`);
    }
  } catch {
    // Non-JSON error bodies fall back to status-based message
  }
  return `${fallback} (${res.status})`;
}
