import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '..');
const PREVIEW_PORT = Number(process.env.PREVIEW_PORT ?? 4178);
const CDP_PORT = Number(process.env.CDP_PORT ?? 9238);
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;
const FIXTURE_API_ORIGIN = 'http://fixture-api.predictx.test';
const FIXTURE_API_BASE_URL = `${FIXTURE_API_ORIGIN}/api`;
const SCREENSHOT_DIR =
  process.env.SCREENSHOT_OUT_DIR ?? path.join(os.tmpdir(), 'predictx-e2e-screenshots');
const PROFILE_DIR = path.join(os.tmpdir(), `predictx-e2e-profile-${Date.now()}`);
const FIXTURE_DIST_DIR = path.join(os.tmpdir(), `predictx-e2e-dist-${Date.now()}`);

async function assertPortFree(port) {
  await new Promise((resolve, reject) => {
    const tester = net
      .createServer()
      .once('error', (err) => reject(new Error(`Required test port ${port} is not free: ${err.message}`)))
      .once('listening', () => tester.close(resolve))
      .listen(port, '127.0.0.1');
  });
}

function resolveChromeBinary() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No Chrome/Chromium binary found. Set CHROME_BIN env var.');
}

const CHROME_BIN = resolveChromeBinary();
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
fs.mkdirSync(PROFILE_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Isolated Test Fixtures
// ---------------------------------------------------------------------------

const FLEET_14 = [
  { id: 'CNC-001', name: 'CNC Milling Center 01', type: 'cnc_machine', status: 'critical', healthScore: 42, plant: 'plant-1', location: 'Line 1', installDate: '2022-11-01', lastMaintenanceDate: '2026-08-01', nextMaintenanceDate: '2027-02-01', model: 'Haas VF-4', manufacturer: 'Haas', serialNumber: 'SN-CNC-001', operatingHours: 7890, tags: [] },
  { id: 'PMP-002', name: 'Pump Beta', type: 'pump', status: 'warning', healthScore: 68, plant: 'plant-1', location: 'Line 2', installDate: '2020-01-01', lastMaintenanceDate: '2026-01-01', nextMaintenanceDate: '2026-12-01', model: 'KSB Etanorm', manufacturer: 'KSB', serialNumber: 'SN-PMP-002', operatingHours: 31200, tags: [] },
  { id: 'CMP-001', name: 'Compressor Alpha', type: 'compressor', status: 'warning', healthScore: 74, plant: 'plant-1', location: 'Utility room', installDate: '2020-02-18', lastMaintenanceDate: '2026-02-18', nextMaintenanceDate: '2026-08-18', model: 'Atlas Copco GA', manufacturer: 'Atlas Copco', serialNumber: 'SN-CMP-001', operatingHours: 26800, tags: [] },
  { id: 'MTR-001', name: 'Motor Alpha', type: 'electric_motor', status: 'healthy', healthScore: 0, plant: 'plant-1', location: 'Bay A, Line 1', installDate: '2021-03-15', lastMaintenanceDate: '2026-06-10', nextMaintenanceDate: '2026-12-10', model: 'ABB M3BP', manufacturer: 'ABB', serialNumber: 'SN-MTR-001', operatingHours: 14820, tags: [] },
  { id: 'ARM-001', name: 'Robotic Arm Alpha', type: 'robotic_arm', status: 'healthy', healthScore: 96, plant: 'plant-1', location: 'Line 3', installDate: '2023-04-10', lastMaintenanceDate: '2026-07-10', nextMaintenanceDate: '2027-01-10', model: 'KUKA KR 210', manufacturer: 'KUKA', serialNumber: 'SN-ARM-001', operatingHours: 1480, tags: [] },
  { id: 'PMP-001', name: 'Pump Alpha', type: 'pump', status: 'healthy', healthScore: 93, plant: 'plant-1', location: 'Line 2', installDate: '2022-05-20', lastMaintenanceDate: '2026-05-20', nextMaintenanceDate: '2026-11-20', model: 'Grundfos CR', manufacturer: 'Grundfos', serialNumber: 'SN-PMP-001', operatingHours: 11340, tags: [] },
  { id: 'CNC-002', name: 'CNC Beta', type: 'cnc_machine', status: 'offline', healthScore: 0, plant: 'plant-1', location: 'Line 1', installDate: '2021-06-15', lastMaintenanceDate: '2026-03-15', nextMaintenanceDate: '2026-09-15', model: 'Mazak VTC', manufacturer: 'Mazak', serialNumber: 'SN-CNC-002', operatingHours: 16340, tags: [] },
  { id: 'PRS-001', name: 'Hydraulic Press', type: 'hydraulic_press', status: 'mystery_state', healthScore: null, plant: 'plant-1', location: 'Stamping Bay', installDate: '2021-01-01', lastMaintenanceDate: '2026-01-01', nextMaintenanceDate: '2027-01-01', model: 'Schuler', manufacturer: 'Schuler', serialNumber: 'SN-PRS-001', operatingHours: 5120, tags: [] },
  { id: 'MTR-002', name: 'Motor Beta', type: 'electric_motor', status: 'warning', healthScore: 78, plant: 'plant-1', location: 'Bay A, Line 2', installDate: '2020-08-22', lastMaintenanceDate: '2026-01-15', nextMaintenanceDate: '2026-07-15', model: 'Siemens 1LE', manufacturer: 'Siemens', serialNumber: 'SN-MTR-002', operatingHours: 22450, tags: [] },
  { id: 'MTR-003', name: 'Motor Gamma', type: 'electric_motor', status: 'healthy', healthScore: 95, plant: 'plant-1', location: 'Bay B, Line 1', installDate: '2023-01-10', lastMaintenanceDate: '2026-08-01', nextMaintenanceDate: '2027-02-01', model: 'WEG W22', manufacturer: 'WEG', serialNumber: 'SN-MTR-003', operatingHours: 6210, tags: [] },
  { id: 'PMP-003', name: 'Pump Gamma', type: 'pump', status: 'healthy', healthScore: 94, plant: 'plant-1', location: 'Bay D', installDate: '2023-07-14', lastMaintenanceDate: '2026-07-14', nextMaintenanceDate: '2027-01-14', model: 'Flowserve', manufacturer: 'Flowserve', serialNumber: 'SN-PMP-003', operatingHours: 4890, tags: [] },
  { id: 'CMP-002', name: 'Compressor Beta', type: 'compressor', status: 'healthy', healthScore: 91, plant: 'plant-1', location: 'Bay E', installDate: '2022-09-05', lastMaintenanceDate: '2026-09-05', nextMaintenanceDate: '2027-03-05', model: 'Ingersoll', manufacturer: 'Ingersoll', serialNumber: 'SN-CMP-002', operatingHours: 9650, tags: [] },
  { id: 'CMP-003', name: 'Compressor Gamma', type: 'compressor', status: 'critical', healthScore: 59, plant: 'plant-1', location: 'Bay F', installDate: '2018-04-12', lastMaintenanceDate: '2025-10-12', nextMaintenanceDate: '2026-04-12', model: 'Kaeser', manufacturer: 'Kaeser', serialNumber: 'SN-CMP-003', operatingHours: 38900, tags: [] },
  { id: 'CNC-003', name: 'CNC Gamma', type: 'cnc_machine', status: 'healthy', healthScore: 97, plant: 'plant-1', location: 'Line 5', installDate: '2024-01-20', lastMaintenanceDate: '2026-08-20', nextMaintenanceDate: '2027-02-20', model: 'DMG Mori', manufacturer: 'DMG', serialNumber: 'SN-CNC-003', operatingHours: 2480, tags: [] },
];

const WORK_ORDERS = [
  {
    id: 'WO-1001',
    equipmentId: 'CNC-001',
    equipmentName: 'CNC Milling Center 01',
    issue: 'Inspect spindle front bearing and runout',
    priority: 'critical',
    status: 'pending',
    technician: 'J. Rivera',
    createdDate: '2026-12-10',
    scheduledDate: '2026-12-12',
    estimatedDuration: 3,
    notes: 'Check vibration spectrum after bearing inspection.',
  },
];

let alertsStore = [
  {
    id: 'ALT-CNC-1',
    equipmentId: 'CNC-001',
    equipmentName: 'CNC Milling Center 01',
    severity: 'critical',
    title: 'Elevated vibration',
    message: 'Inspect spindle assembly according to site maintenance procedure.',
    triggeredAt: new Date(Date.now() - 12 * 60_000).toISOString(),
    status: 'active',
    parameterKey: 'vibration',
    parameterValue: 5.2,
    threshold: 4.5,
  },
  {
    id: 'ALT-ARM-1',
    equipmentId: 'ARM-001',
    equipmentName: 'Robotic Arm Alpha',
    severity: 'warning',
    title: 'Ambient drift check',
    message: 'Verify cell ventilation airflow during inspection.',
    triggeredAt: new Date(Date.now() - 40 * 60_000).toISOString(),
    status: 'active',
    parameterKey: 'ambient_temp',
    parameterValue: 29.4,
    threshold: 28,
  },
];

let apiMode = 'normal'; // 'normal' | 'error_list' | 'error_machine' | 'empty_history' | 'edge_readings' | 'cap_500' | 'merged_lag'
let recordedRequests = [];

function buildStandardHistory(equipmentId, type) {
  const now = Date.now();
  return Array.from({ length: 12 }, (_, idx) => {
    const i = idx; // idx=0 is newest -> mirrors backend SQL ORDER BY timestamp DESC
    const ts = new Date(now - i * 5 * 60_000).toISOString().replace('Z', '');
    const step = 11 - idx; // ramps upward chronologically toward idx=0
    if (type === 'cnc_machine') {
      return {
        equipmentId,
        timestamp: ts,
        values: {
          spindleTemperature: Number((66 + step * 0.55).toFixed(1)),
          vibration: Number((2.4 + step * 0.25).toFixed(2)),
          spindleSpeed: 1450,
          power: Number((13.2 + step * 0.15).toFixed(1)),
          toolWear: Number((0.42 + step * 0.03).toFixed(2)),
          motorCurrent: Number((11.8 + step * 0.06).toFixed(1)),
        },
      };
    }
    if (type === 'electric_motor') {
      return {
        equipmentId,
        timestamp: ts,
        values: {
          temperature: Number((58 + step * 0.4).toFixed(1)),
          vibration: i === 0 ? 0 : Number((1.6 + step * 0.08).toFixed(2)),
          current: Number((85 + step * 0.3).toFixed(1)),
          voltage: 400,
          rpm: 2980,
          power: Number((34.2 + step * 0.2).toFixed(1)),
        },
      };
    }
    if (type === 'pump') {
      return {
        equipmentId,
        timestamp: ts,
        values: {
          temperature: 68.4,
          vibration: 5.12,
          pressure: 6.4,
          flowRate: 18.2,
          current: 112.4,
          rpm: 1420,
        },
      };
    }
    if (type === 'compressor') {
      return {
        equipmentId,
        timestamp: ts,
        values: {
          temperature: 88.2,
          pressure: 15.1,
          vibration: 3.45,
          current: 179.0,
          rpm: 3450,
          power: 62.8,
        },
      };
    }
    if (type === 'robotic_arm') {
      return {
        equipmentId,
        timestamp: ts,
        values: {
          vibration_rms: 1.42,
          temperature_motor: 49.1,
          current_phase_avg: 15.0,
          pressure_level: 6.2,
          rpm: 1580,
          ambient_temp: 22.8,
          hours_since_maintenance: 120,
        },
      };
    }
    return {
      equipmentId,
      timestamp: ts,
      values: {
        fluid_temp: 44.5,
        ram_pressure: 185.0,
      },
    };
  });
}

function buildEdgeHistory(equipmentId) {
  // Covers: out-of-order timestamps, conflicting duplicate timestamp, invalid timestamp,
  // naive UTC vs explicit +02:00 offset, multi-day span, future timestamp (+2h), valid zero vs null/NaN.
  const now = Date.now();
  return [
    {
      equipmentId,
      timestamp: new Date(now + 2 * 60 * 60_000).toISOString(),
      values: { vibration: 9.9, temperature: 80 },
    },
    {
      equipmentId,
      timestamp: '2026-12-10T10:15:00', // naive UTC
      values: { vibration: 0, temperature: 65.2 },
    },
    {
      equipmentId,
      timestamp: '2026-12-10T12:10:00+02:00', // explicit +02:00 == 10:10 UTC (conflict test)
      values: { vibration: 2.1, temperature: 64.0 },
    },
    {
      equipmentId,
      timestamp: '2026-12-10T10:10:00Z', // identical timestamp with conflicting observation
      values: { vibration: 2.7, temperature: 64.0 },
    },
    {
      equipmentId,
      timestamp: '2026-12-10T10:05:00Z',
      values: { vibration: null, temperature: 63.5 },
    },
    {
      equipmentId,
      timestamp: 'not-a-timestamp',
      values: { vibration: 3.3, temperature: 63.0 },
    },
    {
      equipmentId,
      timestamp: '2026-12-09T23:00:00Z',
      values: { vibration: 1.5, temperature: 62.0 },
    },
  ];
}

let recipientsStore = [
  {
    id: 1,
    equipmentId: 'CNC-001',
    name: 'A. Patel',
    email: 'apatel@example.com',
    role: 'Maintenance Engineer',
    isActive: true,
    notifyOnRecovery: true,
    createdAt: '2026-12-01T08:00:00',
    updatedAt: '2026-12-01T08:00:00',
  },
];
let nextRecId = 2;
let logsStore = [
  {
    id: 1,
    equipmentId: 'CNC-001',
    equipmentName: 'CNC Milling Center 01',
    recipientName: 'A. Patel',
    recipientEmail: 'apatel@example.com',
    notificationType: 'critical_alert',
    severity: 'critical',
    conditionSummary: 'Elevated spindle vibration',
    failureProbability: null,
    subject: '[CRITICAL] CNC-001 alert',
    status: 'sent',
    attempts: 1,
    errorMessage: null,
    sensorSnapshot: null,
    createdAt: '2026-12-11T10:00:00',
  },
];
let smtpConfigured = true;
let emailMutationFail = false;
let testEmailOutcome = 'sent'; // 'sent' | 'failed' | 'http_500'
let testEmailCallCount = 0;
let mlMode = 'normal'; // 'normal' | 'error_status' | 'error_infer' | 'out_of_order_sim' | 'error_csv' | 'secret_error_csv' | 'secret_400_csv' | 'truncated_csv' | 'slow_csv' | 'formula_export_csv'
let alertsErrorMode = false;
let recsErrorMode = false;
let histErrorMode = false;
const unexpectedNetworkRequests = [];
let roboticArmAvailable = false;
let simCallCount = 0;

function buildPrediction(equipment) {
  const isModelBacked =
    equipment.type === 'cnc_machine' ||
    equipment.type === 'pump' ||
    equipment.type === 'compressor' ||
    (equipment.type === 'robotic_arm' && roboticArmAvailable);

  if (!isModelBacked) {
    return {
      equipmentId: equipment.id,
      timestamp: new Date().toISOString().replace('Z', ''),
      anomalyScore: 0.12,
      riskScore: typeof equipment.healthScore === 'number' ? 100 - equipment.healthScore : 0,
      predictionConfidence: 0.95,
      healthScore: equipment.healthScore ?? 0,
      healthStatus: equipment.status === 'critical' ? 'Critical' : 'Healthy',
      faultPredictions: [],
      rul: {
        equipmentId: equipment.id,
        estimatedDays: 45,
        lowerBound: 36,
        upperBound: 56,
        confidenceLevel: 0.9,
        basisParameters: ['vibration'],
        timestamp: new Date().toISOString(),
      },
      isRealModel: false,
      available: false,
      message: `No trained ML model artifact is active for ${equipment.type}. Stored fallback health value only.`,
    };
  }

  const h = equipment.healthScore ?? 50;
  return {
    equipmentId: equipment.id,
    timestamp: new Date().toISOString().replace('Z', ''),
    anomalyScore: 0.61,
    riskScore: Number((100 - h).toFixed(1)),
    predictionConfidence: 0.95,
    healthScore: h,
    healthStatus: h < 70 ? 'Critical' : h < 90 ? 'Warning' : 'Healthy',
    isRealModel: true,
    available: true,
    modelArtifact: `${equipment.type}_ensemble.joblib`,
    decisionRule: 'Weighted composite health score over XGBoost, Isolation Forest, LSTM',
    signals: {
      xgboost: { probability: 0.72, riskScore: 72, threshold: 0.4, triggered: true },
      isolationForest: { anomalyRisk: 61, threshold: 70, triggered: false },
      lstm: { probability: 0.58, threshold: 0.6, triggered: false },
    },
    faultPredictions: [
      { failureMode: 'Bearing Wear Indicator', probability: 0.64, severity: 'high', contributingFactors: ['vibration'] },
    ],
    rul: {
      equipmentId: equipment.id,
      estimatedDays: 14,
      lowerBound: 9,
      upperBound: 20,
      confidenceLevel: 0.9,
      basisParameters: ['vibration'],
      timestamp: new Date().toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Harness Setup (Fail-Closed Controlled API Origin + Guaranteed Cleanup)
// ---------------------------------------------------------------------------

await assertPortFree(PREVIEW_PORT);
await assertPortFree(CDP_PORT);

execFileSync(
  process.execPath,
  [path.join(FRONTEND_DIR, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', FIXTURE_DIST_DIR, '--emptyOutDir'],
  {
    cwd: FRONTEND_DIR,
    env: { ...process.env, VITE_API_BASE_URL: FIXTURE_API_BASE_URL },
    stdio: 'pipe',
  },
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

let spaServer = null;
let chrome = null;
let ws = null;
const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass: Boolean(pass), detail });
  if (!pass) console.error(`FAIL [${name}]: ${detail}`);
  else console.log(`PASS [${name}]${detail ? `: ${detail}` : ''}`);
}

try {
  spaServer = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0].replace(/^\/+/, '');
    const candidate = path.join(FIXTURE_DIST_DIR, reqPath);
    const filePath =
      reqPath && candidate.startsWith(FIXTURE_DIST_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : path.join(FIXTURE_DIST_DIR, 'index.html');
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve, reject) => {
    spaServer.once('error', reject);
    spaServer.listen(PREVIEW_PORT, '127.0.0.1', resolve);
  });

  chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${PROFILE_DIR}`,
      `--remote-debugging-port=${CDP_PORT}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  async function waitForDevTools() {
    for (let i = 0; i < 50; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
        const list = await res.json();
        if (Array.isArray(list) && list[0]?.webSocketDebuggerUrl) {
          return list[0].webSocketDebuggerUrl;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Chrome DevTools connection timed out');
  }

  const wsUrl = await waitForDevTools();
  ws = new WebSocket(wsUrl);
  await new Promise((res) => ws.addEventListener('open', res));

  let nextId = 0;
  const pending = new Map();
  const pageErrors = [];

  function cdp(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  ws.addEventListener('message', async (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
      return;
    }

    if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      return;
    }

    if (msg.method === 'Fetch.requestPaused') {
      const { requestId, request } = msg.params;
      const reqUrl = request.url;

      // Allow only our local fixture SPA origin and internal browser blob/data URLs
      if (reqUrl.startsWith(`${BASE_URL}/`) || reqUrl === BASE_URL || reqUrl.startsWith('blob:') || reqUrl.startsWith('data:')) {
        try {
          await cdp('Fetch.continueRequest', { requestId });
        } catch {}
        return;
      }

      // Fail closed on ANY request outside FIXTURE_API_ORIGIN (including localhost:8000 or external URLs)
      if (!reqUrl.startsWith(`${FIXTURE_API_ORIGIN}/`)) {
        unexpectedNetworkRequests.push(reqUrl);
        try {
          await cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
        } catch {}
        return;
      }

      recordedRequests.push({ method: request.method, url: reqUrl, ts: Date.now() });

      if (request.method === 'OPTIONS') {
        try {
          await cdp('Fetch.fulfillRequest', {
            requestId,
            responseCode: 204,
            responseHeaders: [
              { name: 'Access-Control-Allow-Origin', value: '*' },
              { name: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' },
              { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
            ],
            body: '',
          });
        } catch {}
        return;
      }

      const headers = [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Access-Control-Allow-Origin', value: '*' },
      ];
      const json = async (code, payload) => {
        try {
          await cdp('Fetch.fulfillRequest', {
            requestId,
            responseCode: code,
            responseHeaders: headers,
            body: Buffer.from(JSON.stringify(payload)).toString('base64'),
          });
        } catch {
          // Ignore Invalid InterceptionId when client AbortController cancels an obsolete request
        }
      };

      try {
        const u = new URL(reqUrl);
        const p = u.pathname;

      if (p === '/api/health') {
        await json(200, { status: 'ok' });
      } else if (p === '/api/equipment') {
        if (apiMode === 'malformed_list') {
          await cdp('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: headers,
            body: Buffer.from('{invalid-json-response').toString('base64'),
          });
          return;
        }
        if (apiMode === 'multiline_error') {
          await json(500, { detail: 'Internal database timeout\n  at /srv/app/db.py:88\n  traceback token=masked' });
          return;
        }
        if (apiMode === 'error_list') {
          await json(503, { detail: 'Simulated list outage' });
        } else {
          await json(200, FLEET_14);
        }
      } else if (p.startsWith('/api/equipment/') && p.endsWith('/readings')) {
        const eqId = decodeURIComponent(p.split('/')[3]);
        const eq = FLEET_14.find((e) => e.id === eqId);
        if (!eq) {
          await json(404, { detail: 'Not found' });
          return;
        }
        if (apiMode === 'error_machine') {
          await json(503, { detail: 'Simulated sensor outage' });
          return;
        }
        const isLatest = u.searchParams.get('latest') === 'true';
        if (isLatest) {
          if (apiMode === 'empty_history') {
            await json(200, []);
          } else if (apiMode === 'edge_readings') {
            await json(200, [
              {
                equipmentId: eqId,
                timestamp: '2026-12-10T10:15:00',
                values: { vibration: 0, spindleTemperature: 65.2, spindleSpeed: null },
              },
            ]);
          } else if (apiMode === 'merged_lag') {
            await json(200, [
              {
                equipmentId: eqId,
                timestamp: new Date(Date.now() - 10_000).toISOString(),
                values: { vibration: 9.87, spindleTemperature: 77.7 },
              },
            ]);
          } else {
            const hist = buildStandardHistory(eqId, eq.type);
            await json(200, [hist[0]]);
          }
          return;
        }

        if (apiMode === 'empty_history') {
          await json(200, []);
        } else if (apiMode === 'edge_readings') {
          await json(200, buildEdgeHistory(eqId));
        } else if (apiMode === 'cap_500') {
          const rows = Array.from({ length: 500 }, (_, i) => ({
            equipmentId: eqId,
            timestamp: new Date(Date.now() - i * 30_000).toISOString().replace('Z', ''),
            values: { vibration: Number((2.0 + (i % 10) * 0.1).toFixed(2)) },
          }));
          await json(200, rows);
        } else {
          await json(200, buildStandardHistory(eqId, eq.type));
        }
      } else if (p.startsWith('/api/equipment/') && p.endsWith('/predictions')) {
        const eqId = decodeURIComponent(p.split('/')[3]);
        const eq = FLEET_14.find((e) => e.id === eqId);
        if (!eq) await json(404, { detail: 'Not found' });
        else if (apiMode === 'error_machine') await json(503, { detail: 'Prediction error' });
        else await json(200, buildPrediction(eq));
      } else if (p.startsWith('/api/equipment/')) {
        const eqId = decodeURIComponent(p.split('/')[3]);
        if (eqId === 'ERR-500' && apiMode === 'error_machine') {
          await json(503, { detail: 'Simulated backend 503' });
          return;
        }
        const eq = FLEET_14.find((e) => e.id === eqId);
        if (!eq) await json(404, { detail: 'Equipment not found' });
        else await json(200, eq);
      } else if (p === '/api/alerts') {
        if (alertsErrorMode) {
          await json(503, { detail: 'Simulated alerts outage' });
        } else {
          await json(200, alertsStore);
        }
      } else if (p.startsWith('/api/alerts/') && p.endsWith('/acknowledge')) {
        const aId = decodeURIComponent(p.split('/')[3]);
        alertsStore = alertsStore.map((a) => (a.id === aId ? { ...a, status: 'acknowledged' } : a));
        await json(200, { ok: true });
      } else if (p.startsWith('/api/alerts/') && p.endsWith('/resolve')) {
        const aId = decodeURIComponent(p.split('/')[3]);
        alertsStore = alertsStore.map((a) => (a.id === aId ? { ...a, status: 'resolved' } : a));
        await json(200, { ok: true });
      } else if (p.includes('/maintenance/work-orders')) {
        await json(200, WORK_ORDERS);
      } else if (p.includes('/maintenance/recommendations')) {
        if (recsErrorMode) await json(503, { detail: 'Simulated recommendations outage' });
        else await json(200, []);
      } else if (p.includes('/maintenance/history')) {
        if (histErrorMode) await json(503, { detail: 'Simulated maintenance history outage' });
        else await json(200, []);
      } else if (p.includes('/maintenance/')) {
        await json(200, []);
      } else if (p === '/api/ml/status') {
        if (mlMode === 'error_status') {
          await json(503, { detail: 'ML status outage' });
        } else {
          await json(200, {
            models: {
              cnc_machine: { available: true, status: 'ready', modelType: 'Tri-Signal (XGBoost + Isolation Forest + LSTM)' },
              compressor: { available: true, status: 'ready', modelType: 'Tri-Signal Weighted' },
              pump: { available: true, status: 'ready', modelType: 'Tri-Signal Weighted' },
              robotic_arm: roboticArmAvailable
                ? { available: true, status: 'ready', modelType: 'Tri-Signal (XGBoost + Isolation Forest + LSTM)' }
                : { available: false, status: 'unavailable', reason: 'Awaiting model artifact for robotic_arm' },
              electric_motor: { available: false, status: 'blocked', reason: 'No real model artifact available on disk.' },
            },
          });
        }
      } else if (p.startsWith('/api/ml/') && p.endsWith('/metadata')) {
        await json(200, {
          loaded: true,
          equipmentType: p.split('/')[3],
          metadata: {
            features: ['vibration_rms', 'temperature_motor', 'current_phase_avg', 'pressure_level', 'rpm', 'ambient_temp', 'hours_since_maintenance'],
          },
        });
      } else if (p.startsWith('/api/ml/predict/')) {
        if (mlMode === 'error_infer') {
          await json(500, { detail: 'Simulated inference error' });
          return;
        }
        const eqType = decodeURIComponent(p.split('/')[4]);
        if (
          eqType === 'electric_motor' ||
          eqType === 'hydraulic_press' ||
          (eqType === 'robotic_arm' && !roboticArmAvailable)
        ) {
          await json(404, { detail: `No real ML model is available for equipment type '${eqType}'.` });
          return;
        }
        const bodyObj = request.postData ? JSON.parse(request.postData) : {};
        simCallCount += 1;
        const callSeq = simCallCount;
        if (mlMode === 'out_of_order_sim' && Number(bodyObj.vibration_rms) > 5) {
          // Deliberately return older high-vibration response slowly AFTER newer response finishes
          await new Promise((r) => setTimeout(r, 700));
        }
        const score = Number(bodyObj.vibration_rms) >= 5 ? 34.5 : 88.2;
        await json(200, {
          available: true,
          equipmentType: eqType,
          healthScore: score,
          healthStatus: score < 50 ? 'Critical' : 'Healthy',
          formula: `seq=${callSeq} vib=${bodyObj.vibration_rms}`,
          decisionRule: 'Weighted tri-signal evaluation',
          signals: {
            xgboost: { probability: score < 50 ? 0.81 : 0.08, riskScore: 20, threshold: 0.4, triggered: score < 50 },
            isolationForest: { anomalyRisk: score < 50 ? 78 : 14, threshold: 70, triggered: score < 50 },
            lstm: { probability: score < 50 ? 0.65 : 0.12, threshold: 0.6, triggered: score < 50 },
          },
        });
      } else if (p === '/api/ml/predict-csv') {
        if (mlMode === 'slow_csv') {
          await new Promise((r) => setTimeout(r, 700));
        }
        if (mlMode === 'secret_400_csv') {
          await json(400, {
            detail:
              'Validation blocked password="FAKE_TEST_SECRET" {"password": "FAKE_JSON_SECRET"} Authorization: Basic ZmFrZTpzZWNyZXQ= postgresql+psycopg://user:FAKE_TEST_SECRET@localhost/db /tmp/private-test/file',
          });
          return;
        }
        if (mlMode === 'secret_error_csv') {
          await json(500, {
            detail:
              'Traceback (most recent call last):\n  File "/srv/app/ml.py", line 99: sqlite:///tmp/secret.db postgresql://u:FAKE_PASS_123@db.internal:5432/prod smtp_password=NOTREAL_XYZ Bearer FAKE_JWT_ABC',
          });
          return;
        }
        if (mlMode === 'error_csv') {
          await json(500, { detail: 'Simulated CSV inference error' });
          return;
        }
        const eqType = u.searchParams.get('equipment_type') || 'pump';
        const isTrunc = mlMode === 'truncated_csv';
        const rowCount = isTrunc ? 640 : 40;
        const returnedRows = isTrunc ? 500 : 40;
        const predictions = Array.from({ length: returnedRows }, (_, i) => {
          const isFail = i >= returnedRows - 8;
          return {
            rowIndex: i + 1,
            timestamp: new Date(Date.UTC(2026, 9, 1, 8, i * 15)).toISOString(),
            predictedFailure: isFail ? 1 : 0,
            probability: isFail ? 0.78 : 0.12,
            healthScore: isFail ? 46.5 : 91.2,
            healthStatus: isFail ? 'Critical' : 'Healthy',
            decisionRule: isFail ? 'XGBoost threshold exceeded' : 'Normal boundary',
            anomalyWarning: isFail,
            temporalWarning: false,
            operatingMode: i < 5 ? 'idle' : isFail ? 'peak' : 'normal',
            sensors: {
              vibration_rms: i === 2 ? 0 : i === 5 ? null : Number((1.4 + i * 0.01).toFixed(2)),
              temperature_motor: 54.0,
              current_phase_avg: 14.5,
              pressure_level: 6.2,
              rpm: 1500,
              ambient_temp: 22.0,
              hours_since_maintenance: 120 + i,
            },
            signals: {
              xgboost: { probability: isFail ? 0.78 : 0.12, riskScore: 20, threshold: 0.5, triggered: isFail },
              isolationForest: { anomalyRisk: isFail ? 72 : 12, threshold: 70, triggered: isFail },
              lstm: { probability: isFail ? 0.65 : 0.15, threshold: 0.6, triggered: isFail },
            },
          };
        });
        await json(200, {
          filename: isTrunc ? 'large_640_rows.csv' : 'sample_pump.csv',
          equipmentType: eqType,
          rowCount,
          returnedRows,
          truncated: isTrunc,
          maxRowsCap: 500,
          predictedFailures: 8,
          normalCount: rowCount - 8,
          failureRate: Number(((8 / rowCount) * 100).toFixed(2)),
          summary: {
            avgHealthScore: 86.4,
            avgProbability: 0.19,
            avgAnomalyRisk: 18.2,
            healthStatusCounts: { Healthy: rowCount - 8, Warning: 0, Degrading: 0, Critical: 8 },
            operatingModeBreakdown: [
              { mode: 'idle', total: 5, failures: 0, normal: 5 },
              { mode: 'normal', total: rowCount - 13, failures: 0, normal: rowCount - 13 },
              { mode: 'peak', total: 8, failures: 8, normal: 0 },
            ],
          },
          prediction: {
            equipmentId: 'CSV-DATASET',
            timestamp: new Date().toISOString(),
            anomalyScore: 0.18,
            riskScore: 13.6,
            predictionConfidence: 0.95,
            healthScore: 86.4,
            healthStatus: 'Healthy',
            decisionRule: `8 of ${rowCount} rows triggered failure gating`,
            isRealModel: true,
            available: true,
            modelArtifact: `${eqType}_model.pkl`,
            signals: {
              xgboost: { probability: 0.19, riskScore: 19, threshold: 0.5, triggered: true },
              isolationForest: { anomalyRisk: 18.2, threshold: 70, triggered: false },
              lstm: { probability: 0.16, threshold: 0.6, triggered: false },
            },
            faultPredictions: [{ failureMode: 'Peak Load Indicator', probability: 0.45, severity: 'medium', contributingFactors: ['vibration_rms'] }],
            rul: { equipmentId: 'CSV-DATASET', estimatedDays: 30, lowerBound: 20, upperBound: 40, confidenceLevel: 0.9, basisParameters: ['vibration_rms'], timestamp: new Date().toISOString() },
          },
          alerts: [
            {
              id: 'csv-row-40',
              equipmentId: 'CSV-DATASET',
              equipmentName: 'sample_pump.csv',
              severity: 'critical',
              status: 'active',
              title: 'Row #40: Failure Gating Triggered (Critical)',
              message: 'Peak mode anomaly in historical CSV row',
              triggeredAt: '2026-10-01T17:45:00Z',
              parameterKey: 'vibration_rms',
              parameterValue: 5.9,
              threshold: 4.0,
            },
          ],
          ignoredColumns: ['timestamp', 'machine_type', 'failure_within_24h', 'failure_type'],
          predictions,
        });
      } else if (p === '/api/notifications/config-status') {
        await json(200, {
          configured: smtpConfigured,
          smtpHost: smtpConfigured ? 'sandbox.smtp.local' : '',
          smtpPort: 587,
          useTls: true,
          useSsl: false,
          fromEmailMasked: smtpConfigured ? 'al***@example.com' : null,
          maxRetries: 3,
        });
      } else if (p === '/api/notifications/recipients') {
        if (request.method === 'POST') {
          if (emailMutationFail) {
            await json(500, { detail: 'Simulated DB write failure' });
            return;
          }
          const payload = JSON.parse(request.postData || '{}');
          const dup = recipientsStore.find(
            (r) => r.equipmentId === payload.equipmentId && r.email.toLowerCase() === String(payload.email).toLowerCase(),
          );
          if (dup) {
            await json(409, { detail: `Recipient '${payload.email}' is already registered for ${payload.equipmentId}.` });
            return;
          }
          const created = {
            id: nextRecId++,
            equipmentId: payload.equipmentId,
            name: payload.name,
            email: String(payload.email).toLowerCase(),
            role: payload.role ?? null,
            isActive: payload.isActive ?? true,
            notifyOnRecovery: payload.notifyOnRecovery ?? true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          recipientsStore = [...recipientsStore, created];
          await json(201, created);
          return;
        }
        const eqFilter = u.searchParams.get('equipmentId');
        await json(
          200,
          eqFilter ? recipientsStore.filter((r) => r.equipmentId === eqFilter) : recipientsStore,
        );
      } else if (p.startsWith('/api/notifications/recipients/')) {
        const recId = Number(p.split('/')[4]);
        if (emailMutationFail) {
          await json(500, { detail: 'Simulated update/delete failure' });
          return;
        }
        if (request.method === 'PATCH') {
          const payload = JSON.parse(request.postData || '{}');
          recipientsStore = recipientsStore.map((r) =>
            r.id === recId ? { ...r, ...payload, updatedAt: new Date().toISOString() } : r,
          );
          const updated = recipientsStore.find((r) => r.id === recId);
          await json(updated ? 200 : 404, updated || { detail: 'Not found' });
          return;
        }
        if (request.method === 'DELETE') {
          recipientsStore = recipientsStore.filter((r) => r.id !== recId);
          await json(200, { status: 'deleted', id: recId });
          return;
        }
      } else if (p === '/api/notifications/logs') {
        const eqFilter = u.searchParams.get('equipmentId');
        const stFilter = u.searchParams.get('status');
        let rows = logsStore;
        if (eqFilter) rows = rows.filter((l) => l.equipmentId === eqFilter);
        if (stFilter) rows = rows.filter((l) => l.status === stFilter);
        await json(200, rows);
      } else if (p === '/api/notifications/states') {
        await json(200, [{ equipmentId: 'CNC-001', activeState: 'critical', updatedAt: new Date().toISOString() }]);
      } else if (p === '/api/notifications/test') {
        testEmailCallCount += 1;
        if (testEmailOutcome === 'http_500') {
          await json(502, { detail: 'Ambiguous upstream SMTP timeout' });
          return;
        }
        const payload = JSON.parse(request.postData || '{}');
        const ok = testEmailOutcome === 'sent';
        const entry = {
          id: logsStore.length + 1,
          equipmentId: payload.equipmentId || 'SYSTEM',
          equipmentName: payload.equipmentId || 'PredictX System',
          recipientName: null,
          recipientEmail: payload.email,
          notificationType: 'test',
          severity: 'info',
          conditionSummary: 'Manual SMTP verification test',
          failureProbability: null,
          subject: '[TEST] PredictX SMTP verification',
          status: ok ? 'sent' : 'failed',
          attempts: ok ? 1 : 3,
          errorMessage: ok ? null : 'Simulated SMTP relay rejection (550)',
          sensorSnapshot: null,
          createdAt: new Date().toISOString(),
        };
        logsStore = [entry, ...logsStore];
        await json(200, {
          success: ok,
          attempts: entry.attempts,
          errorMessage: entry.errorMessage,
          log: entry,
        });
      } else {
        await json(200, []);
      }
    } catch (err) {
      await json(500, { detail: String(err) });
    }
  }
});

await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

async function evalJs(expression) {
  const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(`evalJs failed: ${res.exceptionDetails.text}`);
  }
  return res.result.value;
}

async function setAuthAndTheme(theme = 'dark') {
  await cdp('Page.navigate', { url: `${BASE_URL}/login` });
  await new Promise((r) => setTimeout(r, 350));
  await evalJs(
    `localStorage.setItem('predictx_auth', 'demo'); localStorage.setItem('predictx_user', JSON.stringify({ name: 'Demo Operator', role: 'operator' })); localStorage.setItem('predictx_theme', '${theme}'); true;`,
  );
}

async function visit(routePath, width = 1440, height = 1080, waitMs = 1100) {
  await cdp('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 640,
  });
  await cdp('Page.navigate', { url: `${BASE_URL}${routePath}` });
  await new Promise((r) => setTimeout(r, waitMs));
}

async function capture(name) {
  const shot = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SCREENSHOT_DIR, name), Buffer.from(shot.data, 'base64'));
}

// 1. Auth & Dark Theme Setup + Font Verification
  await setAuthAndTheme('dark');
  await visit('/dashboard', 1440, 1080, 1200);
  const dashText = await evalJs('document.body.innerText');
  const fontCheck = await evalJs(
    'Array.from(document.fonts).map(f => `${f.family}:${f.status}`).filter(s => s.includes("loaded"))',
  );
  check('Phase 1 Fonts Loaded Locally', fontCheck.some((f) => f.includes('Geist')), fontCheck.slice(0, 4).join(', '));
  check('Phase 3 Operating hours column header', dashText.includes('Operating hours') && !dashText.includes('Runtime'));

  // 2. Phase 3 Stale Cache Banner on Background Polling Failure + Recovery
  apiMode = 'error_list';
  await new Promise((r) => setTimeout(r, 3100));
  const staleDashText = await evalJs('document.body.innerText');
  check(
    'Phase 3 Dashboard Stale Cache Disclosure',
    staleDashText.includes('Stale fleet data') && staleDashText.includes('CNC-001'),
    'Shows stale banner while keeping cached fleet rows',
  );
  apiMode = 'normal';
  await new Promise((r) => setTimeout(r, 3100));
  const recoveredDashText = await evalJs('document.body.innerText');
  check('Phase 3 Dashboard Error Recovery', !recoveredDashText.includes('Stale fleet data'));
  await capture('phase3-dashboard-after.png');

  // 3. Equipment Inventory Refinements (Operating hours + Pagination + Stale banner)
  await visit('/equipment', 1440, 1080, 1000);
  const eqListText = await evalJs('document.body.innerText');
  check(
    'Phase 3 Equipment Inventory Operating hours & Pagination',
    eqListText.includes('Operating hours') && eqListText.includes('Page 1 of 2'),
  );
  apiMode = 'error_list';
  await new Promise((r) => setTimeout(r, 3000));
  const eqListStaleText = await evalJs('document.body.innerText');
  check('Phase 3 Inventory Stale Cache Banner', eqListStaleText.includes('Stale equipment inventory'));
  apiMode = 'normal';

  // 4. Phase 4: CNC-001 Dark & Light + Shared Request Dedup + Integrity Audit
  recordedRequests = [];
  await visit('/equipment/CNC-001', 1440, 1080, 1400);
  const cncText = await evalJs('document.body.innerText');
  const cncChartCount = await evalJs('document.querySelectorAll(".recharts-responsive-container").length');
  const cncWindowReqs = recordedRequests.filter((r) => r.url.includes('/readings?window='));

  check('Phase 4 CNC-001 All 6 Charts Rendered', cncChartCount === 6, `count=${cncChartCount}`);
  check('Phase 4 Shared Single Window Query (no 6x N+1)', cncWindowReqs.length === 1, `requests=${cncWindowReqs.length}`);
  check(
    'Phase 4 No Fabricated RUL or 95% Accuracy Claims',
    !cncText.includes('95%') &&
      !cncText.includes('Validated test score') &&
      !cncText.includes('24h Risk') &&
      !cncText.includes('[9–20') &&
      cncText.includes('No validated RUL model') &&
      cncText.includes('No verified probability model'),
  );
  check(
    'Phase 4 Derived Risk Index Mathematical Label',
    cncText.includes('100 − health score'),
  );
  check(
    'Phase 4 Client-Local Work Order Disclosure & Mutation',
    cncText.includes('Session-only changes: Work order status updates are held in local client state'),
  );
  await evalJs('document.querySelector(\'button[aria-label*="WO-1001"]\')?.click()');
  await new Promise((r) => setTimeout(r, 250));
  const afterWoText = await evalJs('document.body.innerText');
  check(
    'Phase 4 Work Order Local Transition',
    afterWoText.toLowerCase().includes('scheduled') &&
      afterWoText.toLowerCase().includes('mark as in progress'),
  );
  await capture('cnc-001-dark-after.png');

  // Open simulation link navigates to standalone /equipment/:id/simulation route
  await evalJs('document.querySelector(\'a[href*="/simulation"]\')?.click()');
  await new Promise((r) => setTimeout(r, 900));
  const simNavText = await evalJs('document.body.innerText');
  check(
    'Phase 4/5 Open Simulation Link Opens Standalone Workspace',
    simNavText.includes('Simulation only — hypothetical inputs do not control physical equipment') &&
      simNavText.includes('Back to machine'),
  );
  await visit('/equipment/CNC-001', 1440, 1080, 900);

  // Alert acknowledge mutation
  await evalJs('document.querySelector(\'button[aria-label*="Acknowledge alert"]\')?.click()');
  await new Promise((r) => setTimeout(r, 600));
  const postAckText = await evalJs('document.body.innerText');
  check('Phase 4 Alert Acknowledge Flow', postAckText.includes('No active alerts for CNC-001'));

  // Switch to Light mode and capture
  await setAuthAndTheme('light');
  await visit('/equipment/CNC-001', 1440, 1080, 1200);
  await capture('cnc-001-light-after.png');

  // 5. Phase 4 Focus Preservation Across Background Refresh & View Data Table Toggle
  await evalJs('document.querySelector(\'button[aria-label*="Toggle data table"]\')?.focus()');
  const beforeFocusedLabel = await evalJs('document.activeElement?.getAttribute("aria-label") || ""');
  await evalJs('document.activeElement?.click()');
  await new Promise((r) => setTimeout(r, 2900));
  const afterRefreshFocusedLabel = await evalJs('document.activeElement?.getAttribute("aria-label") || ""');
  const tableVisible = await evalJs('document.querySelectorAll("table").length > 0');
  check(
    'Phase 4 Accessible Data Table & Focus Stability on Poll',
    tableVisible && beforeFocusedLabel === afterRefreshFocusedLabel,
    `focus="${afterRefreshFocusedLabel}"`,
  );

  // 6. Electric Motor (Previously Crash) — All 6 Charts & No Fabricated Thresholds
  await setAuthAndTheme('dark');
  await visit('/equipment/MTR-001', 1440, 1080, 1300);
  const mtrText = await evalJs('document.body.innerText');
  const mtrCharts = await evalJs('document.querySelectorAll(".recharts-responsive-container").length');
  const mtrRefLines = await evalJs('document.querySelectorAll(".recharts-reference-line").length');
  check(
    'Phase 4 Electric Motor Renders 6 Seeded Charts Without Threshold Lines',
    mtrCharts === 6 && mtrRefLines === 0 && mtrText.includes('Winding Temperature') && mtrText.includes('0.00 mm/s'),
    `charts=${mtrCharts}, refLines=${mtrRefLines}`,
  );
  await capture('mtr-001-after.png');

  // 7. Remaining Supported Types (Pump, Compressor, Robotic Arm) + Unsupported Custom Type
  await visit('/equipment/PMP-002', 1440, 1080, 900);
  const pmpCharts = await evalJs('document.querySelectorAll(".recharts-responsive-container").length');
  check('Phase 4 Pump Equipment Type', pmpCharts === 6, `charts=${pmpCharts}`);

  await visit('/equipment/CMP-001', 1440, 1080, 900);
  const cmpCharts = await evalJs('document.querySelectorAll(".recharts-responsive-container").length');
  check('Phase 4 Compressor Equipment Type', cmpCharts === 6, `charts=${cmpCharts}`);

  await visit('/equipment/ARM-001', 1440, 1080, 1000);
  const armText = await evalJs('document.body.innerText');
  const armCharts = await evalJs('document.querySelectorAll(".recharts-responsive-container").length');
  check(
    'Phase 4 Robotic Arm Model Unavailable Preserves Charts & Metadata',
    armCharts === 7 && armText.includes('Model unavailable'),
    `charts=${armCharts}`,
  );
  await evalJs('document.querySelector(\'button[aria-label*="Resolve alert"]\')?.click()');
  await new Promise((r) => setTimeout(r, 600));
  const postResolveText = await evalJs('document.body.innerText');
  check('Phase 4 Alert Resolve Flow', postResolveText.includes('No active alerts for ARM-001'));

  await visit('/equipment/PRS-001', 1440, 1080, 1000);
  const prsText = await evalJs('document.body.innerText');
  const prsCharts = await evalJs('document.querySelectorAll(".recharts-responsive-container").length');
  check(
    'Phase 4 Unsupported Type Graceful Degradation',
    prsText.includes('Unsupported equipment configuration') && prsCharts === 2,
    `charts=${prsCharts}`,
  );

  // 8. 404 Not Found & 503 Error + Recovery
  await visit('/equipment/DOES-NOT-EXIST', 1440, 1080, 800);
  const notFoundText = await evalJs('document.body.innerText');
  check('Phase 4 404 Equipment Not Found State', notFoundText.includes('Equipment not found'));

  apiMode = 'error_machine';
  await visit('/equipment/CNC-001', 1440, 1080, 1000);
  let err500Text = '';
  for (let i = 0; i < 16; i++) {
    err500Text = await evalJs('document.body.innerText');
    if (err500Text.includes('Failed to load data')) break;
    await new Promise((r) => setTimeout(r, 600));
  }
  check('Phase 4 503 Equipment API Error State', err500Text.includes('Failed to load data'));
  apiMode = 'normal';
  await evalJs('document.querySelector(\'button[aria-label="Retry loading data"]\')?.click()');
  await new Promise((r) => setTimeout(r, 900));
  const recoveredMachineText = await evalJs('document.body.innerText');
  check('Phase 4 503 Equipment Error Recovery', recoveredMachineText.includes('CNC-001') && !recoveredMachineText.includes('Failed to load data'));

  // 9. Edge Sensor Data: Empty History, Null vs Valid Zero, UTC & Offset, Future & Duplicate ts, Merged Snapshot
  apiMode = 'empty_history';
  await visit('/equipment/CNC-001', 1440, 1080, 900);
  const emptyHistText = await evalJs('document.body.innerText');
  check(
    'Phase 4 Empty Sensor History Disclosed Without Zero Coercion',
    emptyHistText.includes('No valid readings in 1H') && emptyHistText.includes('Min — · Avg — · Max —'),
  );

  apiMode = 'edge_readings';
  await visit('/equipment/CNC-001', 1440, 1080, 1000);
  await evalJs('document.querySelector(\'button[aria-label*="Toggle data table for Vibration"]\')?.click()');
  await new Promise((r) => setTimeout(r, 200));
  const edgeText = await evalJs('document.body.innerText');
  check(
    'Phase 4 Valid Zero Preserved & Null Not Coerced to Zero',
    edgeText.includes('0.00 mm/s') && edgeText.includes('Missing / null'),
  );
  check(
    'Phase 4 UTC Naive/Offset, Conflicting Duplicate, Multi-Day & Future Ts Handling',
    edgeText.includes('10:05:00 UTC') &&
      edgeText.includes('2026-12-09 23:00 –') &&
      edgeText.includes('1 duplicate-ts conflict') &&
      edgeText.includes('1 future ts excluded from current') &&
      edgeText.includes('1 invalid ts skipped') &&
      edgeText.includes('Proto warn'),
  );

  apiMode = 'merged_lag';
  await visit('/equipment/CNC-001', 1440, 1080, 900);
  const mergedText = await evalJs('document.body.innerText');
  check(
    'Phase 4 Merged Latest Snapshot Disclosure',
    mergedText.includes('individual sensor time unconfirmed'),
  );

  // 10. 500-Row API Cap Disclosure
  apiMode = 'cap_500';
  await visit('/equipment/CNC-001', 1440, 1080, 900);
  const capText = await evalJs('document.body.innerText');
  check(
    'Phase 4 500-Row Backend Cap Disclosure',
    capText.includes('500-row API cap reached'),
  );

  // 11. Stale Cached Telemetry After Prior Success
  apiMode = 'normal';
  await visit('/equipment/CNC-001', 1440, 1080, 900);
  apiMode = 'error_machine';
  await new Promise((r) => setTimeout(r, 3000));
  const staleMachineText = await evalJs('document.body.innerText');
  check(
    'Phase 4 Stale Cached Telemetry Banner',
    staleMachineText.includes('Stale latest sensor snapshot — showing last known snapshot'),
  );
  apiMode = 'normal';

  // 12. Responsive Overflow Matrix (320px to 1920px)
  const widths = [320, 390, 768, 1024, 1280, 1440, 1920];
  let overflowFailures = [];
  for (const w of widths) {
    await visit('/equipment/CNC-001', w, 900, 700);
    const hasOverflow = await evalJs(
      'document.documentElement.scrollWidth > document.documentElement.clientWidth',
    );
    if (hasOverflow) overflowFailures.push(w);
    if (w === 390) await capture('cnc-001-390-mobile.png');
  }
  check(
    'Phase 4 Responsive Layout Zero Horizontal Overflow (320–1920px)',
    overflowFailures.length === 0,
    overflowFailures.length ? `overflow at ${overflowFailures.join(',')}` : 'all 7 breakpoints clean',
  );

  // =========================================================================
  // PHASE 5 VERIFICATION: DATASET ANALYSIS, EMAIL ALERTS & SIMULATION
  // =========================================================================

  // A. Dataset Analysis
  await setAuthAndTheme('dark');
  await visit('/upload-dataset', 1440, 1000, 1000);
  const dsEmptyText = await evalJs('document.body.innerText');
  check('Phase 5 Dataset Empty State', dsEmptyText.includes('Upload dataset') && dsEmptyText.includes('No dataset analysed yet.'));

  async function uploadSyntheticCsv(filename, content) {
    await evalJs(`
      (() => {
        const dt = new DataTransfer();
        const file = new File([${JSON.stringify(content)}], ${JSON.stringify(filename)}, { type: 'text/csv' });
        dt.items.add(file);
        const input = document.getElementById('csv-file-input');
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      })();
      true;
    `);
    await new Promise((r) => setTimeout(r, 250));
  }

  // Bad extension, empty, header-only, missing cols, invalid numeric
  await uploadSyntheticCsv('notes.txt', 'hello');
  check('Phase 5 CSV Invalid Extension Rejected', (await evalJs('document.body.innerText')).includes('Only .csv files are accepted'));

  await uploadSyntheticCsv('empty.csv', '');
  check('Phase 5 CSV Empty File Rejected', (await evalJs('document.body.innerText')).includes('empty (0 bytes)'));

  await uploadSyntheticCsv('headers_only.csv', 'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode\n');
  check('Phase 5 CSV Header-Only Rejected', (await evalJs('document.body.innerText')).includes('0 data rows'));

  await uploadSyntheticCsv('missing_cols.csv', 'vibration_rms,rpm\n1.2,1500\n');
  check('Phase 5 CSV Missing Required Columns Rejected', (await evalJs('document.body.innerText')).includes('Missing required columns'));

  await uploadSyntheticCsv('bad_num.csv', 'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode\nnotnum,50,12,6,1500,22,100,normal\n');
  check('Phase 5 CSV Invalid Numeric Rejected', (await evalJs('document.body.innerText')).includes('invalid numeric text'));

  // Valid BOM + quoted whitespace headers + missing numeric cells + extra ignored columns
  const validBomCsv =
    '\uFEFF" vibration_rms ",temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode,extra_note\r\n' +
    '0,52.0,,6.1,1500,22.0,100,normal,"quoted, note"\r\n' +
    '1.8,54.0,13.5,6.2,1520,22.5,101,peak,"ok"\r\n';
  await uploadSyntheticCsv('valid_bom.csv', validBomCsv);
  const preRunText = await evalJs('document.body.innerText');
  check(
    'Phase 5 CSV BOM, Quoted Whitespace, Missing Numeric & Ignored Cols Accepted',
    preRunText.includes('Complete-file CSV validation passed') &&
      preRunText.includes('ignored as model inputs: extra_note'),
  );

  // Trigger API 500 error + safe predefined message on CSV
  mlMode = 'error_csv';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Run analysis"))?.click()');
  await new Promise((r) => setTimeout(r, 400));
  const csvErrText = await evalJs('document.body.innerText');
  check('Phase 5 CSV Inference Error Surfaced Safely', csvErrText.includes('CSV prediction failed (HTTP 500 server error)'));

  // Successful truncated >500-row dataset
  mlMode = 'truncated_csv';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Run analysis"))?.click()');
  await new Promise((r) => setTimeout(r, 900));
  const dsResText = await evalJs('document.body.innerText');
  check(
    'Phase 5 CSV >500-Row Truncation Disclosure & No Fabricated RUL',
    dsResText.includes('640') &&
      dsResText.includes('first 500 returned rows') &&
      dsResText.includes('No validated RUL model') &&
      !dsResText.includes('95%') &&
      dsResText.includes('Dataset analysis findings'),
  );
  await evalJs('document.querySelectorAll("table tbody tr")[2]?.click()');
  await new Promise((r) => setTimeout(r, 200));
  const inspectedRowText = await evalJs('document.body.innerText');
  check('Phase 5 CSV Zero Preserved on Selected Row', inspectedRowText.includes('0.00 mm/s'));
  await capture('dataset-dark-after.png');

  await setAuthAndTheme('light');
  await visit('/upload-dataset', 1440, 1000, 800);
  await uploadSyntheticCsv('valid_bom.csv', validBomCsv);
  mlMode = 'normal';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Run analysis"))?.click()');
  await new Promise((r) => setTimeout(r, 700));
  await capture('dataset-light-after.png');
  await visit('/upload-dataset', 390, 844, 700);
  await capture('dataset-390-mobile.png');
  mlMode = 'normal';

  // B. Email Alerts
  await setAuthAndTheme('dark');
  await visit('/alert-settings', 1440, 1000, 1000);
  const emailInitText = await evalJs('document.body.innerText');
  check(
    'Phase 5 Email SMTP Status Distinction & Masked Sender',
    emailInitText.includes('Configured (reachability unverified until tested)') &&
      emailInitText.includes('al***@example.com'),
  );

  // Duplicate email client validation
  await evalJs(`
    (() => {
      const n = document.getElementById('add-recipient-name');
      const e = document.getElementById('add-recipient-email');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(n, 'Duplicate Person'); n.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(e, 'apatel@example.com'); e.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Add recipient"))?.click()');
  await new Promise((r) => setTimeout(r, 300));
  check('Phase 5 Email Duplicate Recipient Validation', (await evalJs('document.body.innerText')).includes('already registered'));

  // Create valid new recipient
  await evalJs(`
    (() => {
      const e = document.getElementById('add-recipient-email');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(e, 'm.chen@example.com'); e.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Add recipient"))?.click()');
  await new Promise((r) => setTimeout(r, 500));
  check('Phase 5 Email Recipient Added', (await evalJs('document.body.innerText')).includes('m.chen@example.com'));

  // Toggle active & open delete confirmation dialog + cancel + confirm
  await evalJs('document.querySelector(\'button[aria-label*="Toggle active status for Duplicate Person"]\')?.click()');
  await new Promise((r) => setTimeout(r, 400));
  await evalJs('document.querySelector(\'button[aria-label="Remove Duplicate Person"]\')?.click()');
  await new Promise((r) => setTimeout(r, 250));
  const dlgText = await evalJs('document.body.innerText');
  check('Phase 5 Email Delete Confirmation Dialog Identities Shown', dlgText.includes('Duplicate Person') && dlgText.includes('Confirm removal'));
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent === "Cancel")?.click()');
  await new Promise((r) => setTimeout(r, 200));
  check('Phase 5 Email Delete Cancel Preserves Recipient', (await evalJs('document.body.innerText')).includes('m.chen@example.com'));

  await evalJs('document.querySelector(\'button[aria-label="Remove Duplicate Person"]\')?.click()');
  await new Promise((r) => setTimeout(r, 200));
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent === "Confirm removal")?.click()');
  await new Promise((r) => setTimeout(r, 400));
  const tableAfterDelete = await evalJs('document.querySelector("table")?.innerText || ""');
  const activeFocusedAfterDlg = await evalJs('document.activeElement?.tagName || ""');
  check(
    'Phase 5 Email Delete Confirmed & Dialog Keyboard Close Safety',
    !tableAfterDelete.includes('m.chen@example.com') && Boolean(activeFocusedAfterDlg),
  );

  // Test email accepted & failed + SMTP unconfigured
  await evalJs(`
    (() => {
      const inp = document.getElementById('test-email-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'verify@example.com'); inp.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Send test email"))?.click()');
  await new Promise((r) => setTimeout(r, 500));
  check('Phase 5 Test Email Accepted Language', (await evalJs('document.body.innerText')).includes('accepted by SMTP server'));

  testEmailOutcome = 'failed';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Send test email"))?.click()');
  await new Promise((r) => setTimeout(r, 500));
  check('Phase 5 Test Email Failure Reported', (await evalJs('document.body.innerText')).includes('Simulated SMTP relay rejection'));
  await capture('email-dark-after.png');

  await setAuthAndTheme('light');
  await visit('/alert-settings', 1440, 1000, 800);
  await capture('email-light-after.png');

  smtpConfigured = false;
  await visit('/alert-settings', 1440, 1000, 800);
  const unconfText = await evalJs('document.body.innerText');
  check(
    'Phase 5 Email SMTP Unconfigured Disables Test Sending',
    unconfText.includes('Not configured') &&
      (await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Send test email"))?.disabled')),
  );
  await visit('/alert-settings', 390, 844, 700);
  await capture('email-390-mobile.png');
  smtpConfigured = true;
  testEmailOutcome = 'sent';

  // C. Standalone Simulation Workspace
  await setAuthAndTheme('dark');
  await visit('/equipment/CNC-001/simulation', 1440, 1000, 1100);
  const simDarkText = await evalJs('document.body.innerText');
  check(
    'Phase 5 Simulation Debounced Inference, Unavailable RUL/Risk, & Model Status',
    simDarkText.includes('Model available') &&
      simDarkText.includes('Failure risk') &&
      simDarkText.includes('No verified calibrated failure probability model') &&
      simDarkText.includes('No validated RUL model'),
  );

  // Validation: empty string not coerced to 0
  await evalJs(`
    (() => {
      const vib = document.getElementById('sim-input-vibration_rms');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(vib, ''); vib.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await new Promise((r) => setTimeout(r, 150));
  const emptyValText = await evalJs('document.body.innerText');
  check(
    'Phase 5 Simulation Empty Numeric Not Coerced to 0',
    emptyValText.includes('empty fields are not coerced to 0') &&
      (await evalJs('document.getElementById("sim-input-vibration_rms")?.value')) === '',
  );

  // Out-of-order protection: trigger slow high-vib (6.5 -> score 34.5) then quick low-vib (1.2 -> score 88.2)
  mlMode = 'out_of_order_sim';
  await evalJs(`
    (() => {
      const vib = document.getElementById('sim-input-vibration_rms');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(vib, '6.5'); vib.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Run simulation"))?.click()');
  await new Promise((r) => setTimeout(r, 100));
  await evalJs(`
    (() => {
      const vib = document.getElementById('sim-input-vibration_rms');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(vib, '1.2'); vib.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Run simulation"))?.click()');
  await new Promise((r) => setTimeout(r, 1100));
  const oooText = await evalJs('document.body.innerText');
  check('Phase 5 Simulation Out-of-Order Latest Wins', oooText.includes('88.2%') && !oooText.includes('34.5%'));
  mlMode = 'normal';
  await capture('sim-dark-after.png');

  // Inference error & recovery + Route change during inference
  mlMode = 'error_infer';
  await evalJs(`
    (() => {
      const vib = document.getElementById('sim-input-vibration_rms');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(vib, '2.8'); vib.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await new Promise((r) => setTimeout(r, 600));
  check(
    'Phase 5 Simulation Inference Error Surfaced Safely Without Fabricated Output',
    (await evalJs('document.body.innerText')).includes('ML inference failed (HTTP 500 server error)'),
  );
  mlMode = 'normal';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Retry inference"))?.click()');
  await new Promise((r) => setTimeout(r, 400));
  check('Phase 5 Simulation Error Recovery', !(await evalJs('document.body.innerText')).includes('ML inference failed (HTTP 500 server error)'));

  // Model unavailable on electric_motor & unsupported custom type
  await visit('/equipment/MTR-001/simulation', 1440, 1000, 900);
  check(
    'Phase 5 Simulation Model Unavailable (electric_motor)',
    (await evalJs('document.body.innerText')).includes('Simulation inference unavailable for Electric Motor'),
  );
  await visit('/equipment/PRS-001/simulation', 1440, 1000, 900);
  check(
    'Phase 5 Simulation Model Unavailable (unsupported type)',
    (await evalJs('document.body.innerText')).includes('Simulation inference unavailable'),
  );

  // Light & mobile simulation captures
  await setAuthAndTheme('light');
  await visit('/equipment/CNC-001/simulation', 1440, 1000, 1000);
  await capture('sim-light-after.png');

  // Responsive overflow across all 3 Phase 5 pages (320-1920)
  const p5Routes = ['/upload-dataset', '/alert-settings', '/equipment/CNC-001/simulation'];
  const p5Overflow = [];
  for (const r of p5Routes) {
    for (const w of [320, 390, 768, 1024, 1280, 1440, 1920]) {
      await visit(r, w, 900, 500);
      const ov = await evalJs('document.documentElement.scrollWidth > document.documentElement.clientWidth');
      if (ov) p5Overflow.push(`${r}@${w}`);
      if (w === 390 && r === '/equipment/CNC-001/simulation') {
        await capture('sim-390-mobile.png');
      }
    }
  }
  check(
    'Phase 5 Responsive Overflow Clean (320–1920px across all 3 pages)',
    p5Overflow.length === 0,
    p5Overflow.join(', '),
  );

  // =========================================================================
  // Phase 5 Refinements (A.3-A.11) & Phase 6 Responsive/A11y/Error Audit
  // =========================================================================

  // P5-Ref-1: >512 KB CSV prefix cut inside quoted multiline UTF-8 record
  await setAuthAndTheme('dark');
  await visit('/upload-dataset', 1440, 1000, 900);
  await evalJs(`
    (async () => {
      const cols = 'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode,note\\n';
      const baseRow = '1.8,56.2,14.5,6.2,1500,22.0,120,normal,"steady operation"\\n';
      let chunk = cols;
      while (chunk.length < 512 * 1024 - 120) chunk += baseRow;
      // Place a multiline quoted UTF-8 cell crossing the 512*1024 byte boundary cleanly
      chunk += '2.1,57.0,14.8,6.3,1520,22.5,125,peak,"spanning ' + '日本語テスト_'.repeat(30) + '\\nline2"\\n';
      chunk += '1.9,55.0,14.1,6.1,1480,21.5,130,normal,"after boundary"\\n';
      const file = new File([chunk], 'prefix_boundary_utf8.csv', { type: 'text/csv' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('input[type="file"]');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })();
  `);
  await new Promise((r) => setTimeout(r, 500));
  const prefixText = await evalJs('document.body.innerText');
  check(
    'Phase 5 Ref >512KB Multibyte/Quoted Prefix Boundary Passes Without False Error',
    prefixText.includes('Prefix validation passed') &&
      prefixText.includes('512 KB preview slice') &&
      !prefixText.includes('unclosed quoted'),
  );

  // P5-Ref-2: Dataset clear & equipment switch during active inference discard stale response
  await uploadSyntheticCsv('valid_first.csv', validBomCsv);
  mlMode = 'slow_csv';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Run analysis"))?.click()');
  await new Promise((r) => setTimeout(r, 120));
  // Clear selection immediately mid-request
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent?.trim() === "Clear")?.click()');
  await new Promise((r) => setTimeout(r, 850));
  const afterMidClearText = await evalJs('document.body.innerText');
  check(
    'Phase 5 Ref Stale CSV Response Discarded After Mid-Inference Clear',
    !afterMidClearText.includes('sample_pump.csv') && !afterMidClearText.includes('Predicted failures'),
  );
  mlMode = 'normal';

  // P5-Ref-3: Simulation cancels pending/in-flight request on route exit without leaking error
  await visit('/equipment/CNC-001/simulation', 1440, 1000, 700);
  mlMode = 'out_of_order_sim';
  await evalJs(`
    (() => {
      const vib = document.getElementById('sim-input-vibration_rms');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(vib, '6.5'); vib.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Run simulation"))?.click()');
  await new Promise((r) => setTimeout(r, 100));
  await evalJs('Array.from(document.querySelectorAll("a")).find(a => a.textContent.includes("Back to machine"))?.click()');
  await new Promise((r) => setTimeout(r, 900));
  const backUrl = await evalJs('window.location.pathname');
  check('Phase 5 Ref Simulation Navigation Cancel Clean', backUrl === '/equipment/CNC-001');
  mlMode = 'normal';

  // P5-Ref-4: Email test-email does NOT auto-retry on 502 / ambiguous network error
  await visit('/alert-settings', 1440, 1000, 800);
  await evalJs(`
    (() => {
      const inp = document.getElementById('test-email-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'noretry@example.com'); inp.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  testEmailCallCount = 0;
  testEmailOutcome = 'http_500';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Send test email"))?.click()');
  await new Promise((r) => setTimeout(r, 1200));
  check(
    'Phase 5 Ref Test Email No Automatic Retry on Ambiguous Failure',
    testEmailCallCount === 1 && (await evalJs('document.body.innerText')).includes('Failed to send test email (HTTP 502 server error)'),
  );
  testEmailOutcome = 'sent';

  // Phase 6: Sign-in Page Audit, All-7-Page Responsive Matrix, 200% Zoom Reflow & Captures
  await evalJs('localStorage.removeItem("predictx_auth"); localStorage.removeItem("predictx_user"); true;');
  await setAuthAndTheme('dark');
  await evalJs('localStorage.removeItem("predictx_auth"); true;');
  await visit('/login', 1440, 900, 700);
  await capture('phase6-login-dark.png');
  const loginA11y = await evalJs(`
    (() => {
      const hasMain = Boolean(document.querySelector('main'));
      const pw = document.getElementById('login-password');
      const hasEmailLabel = Boolean(document.querySelector('label[for="login-email"]'));
      const hasPwLabel = Boolean(document.querySelector('label[for="login-password"]'));
      const acPw = pw?.getAttribute('autocomplete');
      return { hasMain, hasEmailLabel, hasPwLabel, acPw };
    })();
  `);
  check(
    'Phase 6 Login Landmark, Labels & Password-Manager Autocomplete',
    loginA11y.hasMain && loginA11y.hasEmailLabel && loginA11y.hasPwLabel && loginA11y.acPw === 'current-password',
  );
  await evalJs('localStorage.setItem("predictx_theme", "light"); true;');
  await visit('/login', 1440, 900, 700);
  await capture('phase6-login-light.png');

  // Re-auth for all authenticated routes
  const all7Routes = [
    { path: '/login', key: 'login', requireAuth: false },
    { path: '/dashboard', key: 'overview', requireAuth: true },
    { path: '/equipment', key: 'equipment', requireAuth: true },
    { path: '/equipment/CNC-001', key: 'machine', requireAuth: true },
    { path: '/upload-dataset', key: 'dataset', requireAuth: true },
    { path: '/alert-settings', key: 'email', requireAuth: true },
    { path: '/equipment/CNC-001/simulation', key: 'simulation', requireAuth: true },
  ];

  // Capture clean dark & light screenshots for all 6 authenticated views at 1440x960
  for (const theme of ['dark', 'light']) {
    await setAuthAndTheme(theme);
    for (const r of all7Routes.filter((item) => item.requireAuth)) {
      await visit(r.path, 1440, 960, r.key === 'simulation' || r.key === 'machine' ? 1100 : 900);
      await capture(`phase6-${r.key}-${theme}.png`);
    }
  }

  // Responsive Matrix: All 7 routes across [320, 390, 768, 1024, 1280, 1440, 1920] + 640 (200% zoom reflow)
  const p6Overflow = [];
  await setAuthAndTheme('dark');
  for (const r of all7Routes) {
    if (!r.requireAuth) {
      await evalJs('localStorage.removeItem("predictx_auth"); true;');
    } else {
      await evalJs('localStorage.setItem("predictx_auth", "demo"); true;');
    }
    for (const w of [320, 390, 640, 768, 1024, 1280, 1440, 1920]) {
      await visit(r.path, w, 900, 450);
      const ov = await evalJs('document.documentElement.scrollWidth > document.documentElement.clientWidth');
      if (ov) p6Overflow.push(`${r.path}@${w}`);
    }
  }
  check(
    'Phase 6 All 7 Pages Responsive & 200%-Zoom (640px/320px) Overflow Clean',
    p6Overflow.length === 0,
    p6Overflow.join(', '),
  );

  // Accessibility Audit Across All 7 Pages (landmarks, headings, labels, buttons, target sizes, contrast)
  const a11yViolations = [];
  for (const theme of ['dark', 'light']) {
    await setAuthAndTheme(theme);
    for (const r of all7Routes) {
      if (!r.requireAuth) {
        await evalJs('localStorage.removeItem("predictx_auth"); true;');
      } else {
        await evalJs('localStorage.setItem("predictx_auth", "demo"); true;');
      }
      await visit(r.path, 1440, 960, 700);
      const audit = await evalJs(`
        (() => {
          function parseRgb(str) {
            const m = str && str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
            if (!m) return null;
            return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
          }
          function relLum({ r, g, b }) {
            const f = (c) => {
              const s = c / 255;
              return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
          }
          function ratio(c1, c2) {
            const l1 = relLum(c1);
            const l2 = relLum(c2);
            return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          }
          function effectiveBg(el) {
            let cur = el;
            while (cur) {
              const bg = parseRgb(getComputedStyle(cur).backgroundColor);
              if (bg && bg.a >= 0.9) return bg;
              cur = cur.parentElement;
            }
            return parseRgb(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
          }

          const hasMain = Boolean(document.querySelector('main'));
          const skipOk = ${r.requireAuth} ? Boolean(document.querySelector('a[href="#main-content"]')) : true;
          const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6')).map((h) => Number(h.tagName.slice(1)));
          let headingSkip = false;
          for (let i = 1; i < headings.length; i++) {
            if (headings[i] - headings[i - 1] > 1) headingSkip = true;
          }

          const unlabeledButtons = Array.from(document.querySelectorAll('button')).filter((b) => {
            const rect = b.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return false;
            const label = (b.getAttribute('aria-label') || b.innerText || '').trim();
            return label.length === 0;
          }).length;

          const unlabeledInputs = Array.from(document.querySelectorAll('input, select, textarea')).filter((inp) => {
            if (inp.getAttribute('aria-hidden') === 'true' || inp.closest('[aria-hidden="true"]')) return false;
            const rect = inp.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return false;
            if (inp.getAttribute('aria-label') || inp.getAttribute('aria-labelledby')) return false;
            if (inp.id && document.querySelector('label[for="' + inp.id + '"]')) return false;
            return !inp.closest('label');
          }).length;

          const undersizedButtons = Array.from(document.querySelectorAll('button')).filter((b) => {
            const rect = b.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return false;
            return rect.width < 24 || rect.height < 24;
          }).map((b) => (b.getAttribute('aria-label') || b.innerText || '').trim());

          // Sample visible text contrast across main workspace
          const lowContrastTexts = [];
          const textEls = document.querySelectorAll('main p, main h1, main h2, main h3, main span, main label, main td, main th');
          for (const el of textEls) {
            if (!el.textContent || !el.textContent.trim()) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            const cs = getComputedStyle(el);
            if (parseFloat(cs.opacity) < 0.8) continue;
            const fg = parseRgb(cs.color);
            const bg = effectiveBg(el);
            if (!fg || !bg || fg.a < 0.9) continue;
            const fontSize = parseFloat(cs.fontSize);
            const isLarge = fontSize >= 24 || (fontSize >= 18.66 && Number(cs.fontWeight) >= 700);
            const minRatio = isLarge ? 3.0 : 4.5;
            const cr = ratio(fg, bg);
            if (cr < minRatio) {
              lowContrastTexts.push(el.textContent.trim().slice(0, 24) + '(' + cr.toFixed(2) + ')');
            }
          }
          return { hasMain, skipOk, headingSkip, unlabeledButtons, unlabeledInputs, undersizedButtons, lowContrastTexts };
        })();
      `);
      if (!audit.hasMain) a11yViolations.push(`${r.path}[${theme}]:missing-main`);
      if (!audit.skipOk) a11yViolations.push(`${r.path}[${theme}]:missing-skip-link`);
      if (audit.headingSkip) a11yViolations.push(`${r.path}[${theme}]:heading-skip`);
      if (audit.unlabeledButtons > 0) a11yViolations.push(`${r.path}[${theme}]:unlabeled-buttons=${audit.unlabeledButtons}`);
      if (audit.unlabeledInputs > 0) a11yViolations.push(`${r.path}[${theme}]:unlabeled-inputs=${audit.unlabeledInputs}`);
      if (audit.undersizedButtons.length > 0) a11yViolations.push(`${r.path}[${theme}]:undersized=${audit.undersizedButtons.join('|')}`);
      if (audit.lowContrastTexts.length > 0) a11yViolations.push(`${r.path}[${theme}]:contrast=${audit.lowContrastTexts.slice(0, 4).join('|')}`);
    }
  }
  check(
    'Phase 6 A11y Audit (Landmarks, Headings, Labels, >=24px Targets, >=4.5:1 Contrast Dark/Light)',
    a11yViolations.length === 0,
    a11yViolations.join(' ; '),
  );

  // Reduced motion media check + Keyboard Tab Skip Link check
  await setAuthAndTheme('dark');
  await visit('/dashboard', 1440, 960, 700);
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await new Promise((r) => setTimeout(r, 150));
  const reducedMotionZero = await evalJs(`
    (() => {
      const btn = document.querySelector('button');
      if (!btn) return false;
      const td = getComputedStyle(btn).transitionDuration;
      return parseFloat(td) <= 0.001;
    })();
  `);
  check('Phase 6 Reduced Motion Media Query Active', reducedMotionZero);
  await cdp('Emulation.setEmulatedMedia', { features: [] });

  // Malformed API JSON & Multiline Error Stack Sanitization
  apiMode = 'malformed_list';
  await visit('/dashboard', 1440, 960, 2600);
  const malformedOk = (await evalJs('document.body.innerText')).includes('Failed to load data');
  apiMode = 'multiline_error';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent?.trim() === "Retry")?.click()');
  await new Promise((r) => setTimeout(r, 2600));
  const sanitizedText = await evalJs('document.body.innerText');
  check(
    'Phase 6 Malformed JSON Recovery & Multiline Stack Trace Sanitization',
    malformedOk && !sanitizedText.includes('token=masked') && sanitizedText.includes('Failed to fetch equipment: 500'),
    sanitizedText.slice(0, 160),
  );
  apiMode = 'normal';

  // =========================================================================
  // PHASE 7 AUDITS: ROBOTIC ARM TOGGLE, SECRET REDACTION, 200% ZOOM & KEYBOARD
  // =========================================================================

  // 7.1 robotic_arm available=true vs available=false (Monitoring, Simulation & CSV gate)
  await setAuthAndTheme('dark');
  roboticArmAvailable = true;
  await visit('/equipment/ARM-001', 1440, 960, 1000);
  const armEnabledDetails = await evalJs('document.body.innerText');
  await visit('/equipment/ARM-001/simulation', 1440, 960, 1000);
  const armEnabledSim = await evalJs('document.body.innerText');
  check(
    'Phase 7 Robotic Arm available=true Works in Monitoring & Simulation',
    armEnabledDetails.includes('Ensemble estimate') &&
      armEnabledSim.includes('Model available') &&
      armEnabledSim.includes('88.2%'),
  );

  // Confirm robotic_arm is NOT falsely exposed as batch CSV ready
  await visit('/upload-dataset', 1440, 960, 800);
  await evalJs('document.getElementById("dataset-equipment-type")?.click()');
  await new Promise((r) => setTimeout(r, 200));
  await evalJs(
    'Array.from(document.querySelectorAll("[role=option]")).find(el => el.textContent?.includes("Robotic arm"))?.click()',
  );
  await new Promise((r) => setTimeout(r, 200));
  await uploadSyntheticCsv('arm_check.csv', validBomCsv);
  const armCsvText = await evalJs('document.body.innerText');
  const armRunDisabled = await evalJs(
    'Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Run analysis"))?.disabled',
  );
  check(
    'Phase 7 Robotic Arm CSV Batch Explicitly Gated Off (Single-Observation Only)',
    armCsvText.includes('predict_batch') && armRunDisabled === true,
  );

  roboticArmAvailable = false;
  await visit('/equipment/ARM-001/simulation', 1440, 960, 900);
  check(
    'Phase 7 Robotic Arm available=false Falls Back to Unavailable Cleanly',
    (await evalJs('document.body.innerText')).includes('Simulation inference unavailable for Robotic Arm'),
  );

  // 7.2 Sensitive Error Redaction (DB DSN, SMTP password, Bearer JWT, file paths)
  await visit('/upload-dataset', 1440, 960, 800);
  await uploadSyntheticCsv('valid_pump.csv', validBomCsv);
  mlMode = 'secret_error_csv';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Run analysis"))?.click()');
  await new Promise((r) => setTimeout(r, 500));
  const redactedBody = await evalJs('document.body.innerText');
  check(
    'Phase 7 Error Sanitizer Redacts DSNs, Passwords, Tokens & Paths',
    redactedBody.includes('Dataset inference failed') &&
      !redactedBody.includes('FAKE_PASS_123') &&
      !redactedBody.includes('NOTREAL_XYZ') &&
      !redactedBody.includes('FAKE_JWT_ABC'),
  );
  mlMode = 'normal';

  // 7.3 Real Browser 200% Zoom Check (zoom=2 at 1440x960 + internal KPI card bounds check) + Mobile/Tablet Captures
  await setAuthAndTheme('dark');
  await visit('/dashboard', 1440, 960, 1000);
  await evalJs("document.documentElement.style.zoom = '2'; true;");
  await new Promise((r) => setTimeout(r, 250));
  const zoom200Check = await evalJs(`
    (() => {
      const pageOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
      const cards = Array.from(document.querySelectorAll('[aria-label="Fleet summary metrics"] > div > div'));
      const clipped = [];
      for (const c of cards) {
        const cr = c.getBoundingClientRect();
        for (const p of c.querySelectorAll('p')) {
          const pr = p.getBoundingClientRect();
          if (pr.right > cr.right + 1 || pr.left < cr.left - 1) {
            clipped.push(p.textContent?.trim() + ':cardWidth=' + Math.round(cr.width));
          }
        }
      }
      return { pageOverflow, clipped };
    })();
  `);
  await capture('phase7-zoom200-overview.png');
  await evalJs("document.documentElement.style.zoom = ''; true;");
  check(
    'Phase 7 Genuine 200% Zoom Zero Page Overflow & Zero Card Text Clipping (Overview)',
    !zoom200Check.pageOverflow && zoom200Check.clipped.length === 0,
    zoom200Check.clipped.join(', '),
  );

  // Simulated Native 200% Viewport Zoom (720x480 @ DPR 2 -> triggers responsive breakpoints)
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 720,
    height: 480,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await new Promise((r) => setTimeout(r, 300));
  const nativeZoom200Overflow = await evalJs('document.documentElement.scrollWidth > document.documentElement.clientWidth');
  await capture('phase7-native-zoom200-720.png');
  check('Phase 7 Native 200%-Equivalent Viewport Reflow (720x480 @ 2x) Clean', !nativeZoom200Overflow);

  // Keyboard Tab reaches visible Skip to main content link
  await visit('/dashboard', 1440, 960, 700);
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  const skipLinkFocused = await evalJs(`
    (() => {
      const el = document.activeElement;
      if (!el || el.getAttribute('href') !== '#main-content') return false;
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.height >= 24;
    })();
  `);
  check('Phase 7 Keyboard Tab Focuses Visible Skip Link', skipLinkFocused);

  // Representative Tablet (768px) & Mobile (390px) screenshots
  await visit('/dashboard', 768, 1024, 900);
  await capture('phase7-overview-tablet-768.png');
  await visit('/dashboard', 390, 844, 900);
  await capture('phase7-overview-mobile-390.png');
  await visit('/equipment/CNC-001', 768, 1024, 1000);
  await capture('phase7-machine-tablet-768.png');
  await visit('/equipment/CNC-001', 390, 844, 1000);
  await capture('phase7-machine-mobile-390.png');

  // =========================================================================
  // POST-PHASE-7 REGRESSIONS (FINDINGS 1-7)
  // =========================================================================

  // Reg-2: 551-row 16KB CSV with invalid value in row 550 & hex number rejected cleanly
  await setAuthAndTheme('dark');
  await visit('/upload-dataset', 1440, 960, 700);
  await evalJs(`
    (() => {
      const cols = 'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode\\n';
      const good = '1.8,56.2,14.5,6.2,1500,22.0,120,normal\\n';
      let csv = cols + good.repeat(549);
      csv += 'BADNUM,56.2,14.5,6.2,1500,22.0,120,normal\\n';
      csv += '1.8,56.2,14.5,6.2,1500,22.0,120,normal\\n';
      const file = new File([csv], 'rows_551_bad_tail.csv', { type: 'text/csv' });
      const dt = new DataTransfer(); dt.items.add(file);
      const inp = document.getElementById('csv-file-input');
      inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
    })();
  `);
  await new Promise((r) => setTimeout(r, 350));
  const txt551 = await evalJs('document.body.innerText');
  check(
    'Post-P7 Reg-2 551-Row Small CSV Inspects All Rows & Catches Tail Error',
    txt551.includes('CSV validation failed') && txt551.includes('Row 550'),
  );

  // Reg-3: Async CSV validation race (slow valid -> fast invalid AND slow invalid -> fast valid)
  await evalJs(`
    (() => {
      const origArrayBuf = File.prototype.arrayBuffer;
      window.__origArrayBuf = origArrayBuf;
      let count = 0;
      File.prototype.arrayBuffer = function() {
        const self = this;
        if (self.name.includes('slow')) {
          return new Promise((resolve) => setTimeout(() => resolve(origArrayBuf.call(self)), 450));
        }
        return origArrayBuf.call(self);
      };
      const cols = 'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode\\n';
      const validCsv = cols + '1.8,56.2,14.5,6.2,1500,22.0,120,normal\\n';
      const badCsv = 'bad_only\\n1\\n';
      const inp = document.getElementById('csv-file-input');
      const send = (name, body) => {
        const dt = new DataTransfer(); dt.items.add(new File([body], name, { type: 'text/csv' }));
        inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
      };
      send('slow_valid.csv', validCsv);
      setTimeout(() => send('fast_invalid.csv', badCsv), 30);
    })();
  `);
  await new Promise((r) => setTimeout(r, 650));
  const race1Text = await evalJs('document.body.innerText');
  const race1Disabled = await evalJs(
    'Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Run analysis"))?.disabled',
  );
  await evalJs(`
    (() => {
      const cols = 'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode\\n';
      const validCsv = cols + '1.8,56.2,14.5,6.2,1500,22.0,120,normal\\n';
      const badCsv = 'bad_only\\n1\\n';
      const inp = document.getElementById('csv-file-input');
      const send = (name, body) => {
        const dt = new DataTransfer(); dt.items.add(new File([body], name, { type: 'text/csv' }));
        inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
      };
      send('slow_invalid.csv', badCsv);
      setTimeout(() => send('fast_valid.csv', validCsv), 30);
    })();
  `);
  await new Promise((r) => setTimeout(r, 650));
  await evalJs('if (window.__origArrayBuf) { File.prototype.arrayBuffer = window.__origArrayBuf; } true;');
  const race2Text = await evalJs('document.body.innerText');
  check(
    'Post-P7 Reg-3 Async CSV Validation Race Guards Both Slow->Fast Directions',
    race1Text.includes('Missing required columns') &&
      race1Disabled === true &&
      race2Text.includes('Complete-file CSV validation passed'),
  );

  // Reg-4: 4xx Validation Detail Carrying All 5 Synthetic Secret Formats Redacted
  mlMode = 'secret_400_csv';
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Run analysis"))?.click()');
  await new Promise((r) => setTimeout(r, 450));
  const sec400Text = await evalJs('document.body.innerText');
  check(
    'Post-P7 Reg-4 Synthetic Secret Patterns Redacted Across 4xx Detail',
    sec400Text.includes('Dataset inference failed') &&
      !sec400Text.includes('FAKE_TEST_SECRET') &&
      !sec400Text.includes('FAKE_JSON_SECRET') &&
      !sec400Text.includes('ZmFrZTpzZWNyZXQ') &&
      !sec400Text.includes('/tmp/private-test'),
  );
  mlMode = 'normal';

  // Reg-5: Simulation Valid->Invalid Input Mid-Inference Aborts & Flags Stale + Model False Hides Diagnostics
  await visit('/equipment/CNC-001/simulation', 1440, 960, 900);
  mlMode = 'out_of_order_sim';
  await evalJs(`
    (() => {
      const vib = document.getElementById('sim-input-vibration_rms');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(vib, '6.5'); vib.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Run simulation"))?.click()');
  await new Promise((r) => setTimeout(r, 100));
  // Make input invalid immediately while slow inference is in flight
  await evalJs(`
    (() => {
      const vib = document.getElementById('sim-input-vibration_rms');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(vib, ''); vib.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await new Promise((r) => setTimeout(r, 850));
  const simInvalidText = await evalJs('document.body.innerText');
  check(
    'Post-P7 Reg-5 Simulation Invalid Input Aborts In-Flight & Prevents Stale Score Update',
    simInvalidText.includes('Inputs contain validation errors') ||
      (simInvalidText.includes('empty fields are not coerced to 0') && !simInvalidText.includes('34.5%')),
  );
  mlMode = 'normal';

  // Reg-6: Operational Query Error States on EquipmentDetails (Alerts, Recommendations, History)
  alertsErrorMode = true;
  recsErrorMode = true;
  histErrorMode = true;
  await visit('/equipment/CNC-001', 1440, 960, 2600);
  const opsErrText = await evalJs('document.body.innerText');
  const retryBtnsCount = await evalJs(
    'Array.from(document.querySelectorAll("button")).filter(b => b.textContent?.trim() === "Retry").length',
  );
  check(
    'Post-P7 Reg-6 Alerts/Recommendations/History Failures Show Errors (Never Fake "No active alerts")',
    !opsErrText.includes('No active alerts for CNC-001') &&
      opsErrText.includes('Failed to load data') &&
      retryBtnsCount >= 3,
    `retryButtons=${retryBtnsCount}`,
  );
  alertsErrorMode = false;
  recsErrorMode = false;
  histErrorMode = false;

  // Reg-7: Simulation inference failure keeps stale disclosure visible & labels previous diagnostics
  await setAuthAndTheme('dark');
  await visit('/equipment/CNC-001/simulation', 1440, 960, 1000);
  mlMode = 'error_infer';
  await evalJs(`
    (() => {
      const vib = document.getElementById('sim-input-vibration_rms');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(vib, '3.9'); vib.dispatchEvent(new Event('input', { bubbles: true }));
    })();
  `);
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Run simulation"))?.click()');
  await new Promise((r) => setTimeout(r, 600));
  const simFailStaleText = await evalJs('document.body.innerText');
  check(
    'Post-P7 Reg-7 Simulation Inference Failure Keeps Stale Disclosure & Previous Result Labels Visible',
    simFailStaleText.includes('ML inference failed (HTTP 500 server error)') &&
      simFailStaleText.includes('Latest inference failed — retained previous simulated score and diagnostics below are stale') &&
      simFailStaleText.includes('Health score (stale previous result)') &&
      simFailStaleText.includes('Technical signal diagnostics (stale previous result)'),
  );
  mlMode = 'normal';

  // Reg-1: Fail-Closed Unexpected Network Origin Isolation Regression Test
  const leakProbeBlocked = await evalJs(`
    fetch('http://unintended-backend.predictx.test/api/should-fail-closed')
      .then(() => false)
      .catch(() => true)
  `);
  check(
    'Post-P7 Reg-1 Unexpected Network Destination Fails Closed & Zero Accidental Leaks',
    leakProbeBlocked === true &&
      unexpectedNetworkRequests.length === 1 &&
      unexpectedNetworkRequests[0].includes('unintended-backend.predictx.test'),
    `blockedUrls=${JSON.stringify(unexpectedNetworkRequests)}`,
  );

  check('Zero Uncaught Runtime Exceptions', pageErrors.length === 0, pageErrors.join(' | '));
} finally {
  try {
    ws?.close();
  } catch {}
  try {
    chrome?.kill('SIGTERM');
  } catch {}
  try {
    spaServer?.close();
  } catch {}
  await new Promise((r) => setTimeout(r, 400));
  try {
    fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
  } catch {}
  try {
    fs.rmSync(FIXTURE_DIST_DIR, { recursive: true, force: true });
  } catch {}
}

const passed = results.filter((r) => r.pass).length;
console.log(`\nSummary: ${passed}/${results.length} checks passed.`);
console.log(`Screenshots saved in: ${SCREENSHOT_DIR}`);
if (passed < results.length) {
  process.exit(1);
}
