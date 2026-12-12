# PredictX Frontend Verification Suite

Reproducible verification scripts covering CSV validation / error sanitization unit tests, isolated fixture browser tests across Phases 1–7, and live browser-to-backend integration verification (zero real emails sent, zero database mutations, zero hardcoded machine paths).

For isolated backend setup details, see [docs/VERIFICATION_GUIDE.md](../../docs/VERIFICATION_GUIDE.md) and [backend/tests/verify_isolated_backend.py](../../backend/tests/verify_isolated_backend.py).

## Prerequisites

- Install dependencies (`cd frontend && npm ci`).
- Build the frontend (`cd frontend && npm run build`) or provide a custom build for live-backend verification.
- Google Chrome / Chromium installed (auto-detected on macOS/Linux, or pass `CHROME_BIN=/path/to/chrome`).

## 1. Unit Tests (CSV Validation, Formula Export & Error Sanitizer)

```bash
node frontend/e2e/unit-checks.mjs
```

Runs 13 unit tests directly against [csvValidation.ts](../src/utils/csvValidation.ts) and [errorSanitizer.ts](../src/utils/errorSanitizer.ts) (pandas 2.3.3 `STR_NA_VALUES` parity, malformed quote rejection, 551-row scan completeness, RFC 4180 + formula neutralization with leading newlines/whitespace, and synthetic secret redaction including Digest, `X-API-Key`, and escaped JSON passwords).

## 2. Isolated Fixture Browser Verification (Phases 1–7)

```bash
node frontend/e2e/verify-phases.mjs
```

Optional environment variables:
- `CHROME_BIN`: Override path to Chromium/Chrome binary.
- `PREVIEW_PORT`: Port for local HTTP preview server (default: `4178`).
- `CDP_PORT`: Chrome DevTools remote debugging port (default: `9238`).
- `SCREENSHOT_OUT_DIR`: Directory to store verification screenshots (defaults to an isolated directory under OS `tmpdir`).

## 3. Genuine Browser-to-Backend Integration Verification

Terminal 1 (isolated disposable backend on `127.0.0.1:18001` with SMTP blocked):
```bash
PYTORCH_ENABLE_MPS_FALLBACK=1 /path/to/venv/bin/python backend/tests/verify_isolated_backend.py --keep-running --port 18001
```

Terminal 2 (build against `http://127.0.0.1:18001/api` and run headless browser checks):
```bash
VITE_API_BASE_URL=http://127.0.0.1:18001/api npm --prefix frontend run build
node frontend/e2e/verify-live-backend.mjs
```

Optional environment variables for `verify-live-backend.mjs`:
- `LIVE_BACKEND_URL`: Isolated backend origin (default: `http://127.0.0.1:18001`).
- `LIVE_DIST_DIR`: Built frontend directory (default: `frontend/dist`).
- `LIVE_PREVIEW_PORT`: Preview server port (default: `4179`).
- `LIVE_CDP_PORT`: Chrome DevTools port (default: `9243`).
- `CHROME_BIN`: Override path to Chromium/Chrome binary.
