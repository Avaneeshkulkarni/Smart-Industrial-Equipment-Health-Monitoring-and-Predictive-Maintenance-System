import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(process.env.LIVE_DIST_DIR || path.join(FRONTEND_DIR, 'dist'));
const BACKEND_BASE = (process.env.LIVE_BACKEND_URL || 'http://127.0.0.1:18001').replace(/\/+$/, '');
const PREVIEW_PORT = Number(process.env.LIVE_PREVIEW_PORT || 4179);
const CDP_PORT = Number(process.env.LIVE_CDP_PORT || 9243);
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;
const PROFILE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'px-live-profile-'));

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

async function assertPortFree(port, label) {
  await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', (err) => reject(new Error(`${label} port ${port} already in use: ${err.message}`)));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve()));
  });
}

function getMimeType(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.svg')) return 'image/svg+xml';
  if (filePath.endsWith('.woff2')) return 'font/woff2';
  if (filePath.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function startSpaServer() {
  const srv = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    const cleanRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    let target = path.join(DIST_DIR, cleanRel);
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      target = path.join(DIST_DIR, 'index.html');
    }
    res.writeHead(200, { 'Content-Type': getMimeType(target) });
    fs.createReadStream(target).pipe(res);
  });
  return new Promise((resolve) => srv.listen(PREVIEW_PORT, '127.0.0.1', () => resolve(srv)));
}

const results = [];
function check(name, pass, details = '') {
  results.push({ name, pass, details });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${name}]${details ? ': ' + details : ''}`);
}

let spaServer;
let chrome;
let ws;

try {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error(`Built dist missing at ${DIST_DIR}. Build frontend first with VITE_API_BASE_URL=${BACKEND_BASE}/api.`);
  }
  const chromeBinary = resolveChromeBinary();
  await assertPortFree(PREVIEW_PORT, 'Live preview');
  await assertPortFree(CDP_PORT, 'Live CDP');

  const eqRes = await fetch(`${BACKEND_BASE}/api/equipment`);
  if (!eqRes.ok) throw new Error(`Backend /api/equipment returned ${eqRes.status}`);
  const fleet = await eqRes.json();
  const findId = (t) => fleet.find((e) => e.type === t)?.id;
  const cncId = findId('cnc_machine');
  const armId = findId('robotic_arm');
  const motorId = findId('electric_motor');
  if (!cncId || !armId || !motorId) {
    throw new Error(`Missing expected seeded IDs: cnc=${cncId} arm=${armId} motor=${motorId}`);
  }

  spaServer = await startSpaServer();
  chrome = spawn(
    chromeBinary,
    [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE_DIR}`,
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1440,960',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const page = targets.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) {
        wsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!wsUrl) throw new Error('Chrome DevTools failed to open target');

  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });

  let nextId = 1;
  const pending = new Map();
  const pageErrors = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(msg.params?.exceptionDetails?.text || 'Runtime exception');
    }
  });

  function cdp(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evalJs(expression) {
    const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'evalJs exception');
    return res.result?.value;
  }

  async function visit(routePath, waitMs = 1100) {
    await cdp('Page.navigate', { url: `${BASE_URL}${routePath}` });
    await new Promise((r) => setTimeout(r, waitMs));
  }

  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await visit('/login', 500);
  await evalJs('localStorage.setItem("predictx_auth", "demo"); localStorage.setItem("predictx_theme", "dark"); true;');

  // 1. Overview
  await visit('/dashboard', 1200);
  const dashText = await evalJs('document.body.innerText');
  check(
    'Live Backend Overview Renders Seeded Fleet',
    dashText.includes('API connected') && dashText.includes(String(fleet.length)) && dashText.includes('Current fleet condition distribution'),
    `fleet=${fleet.length}`,
  );

  // 2. Equipment inventory
  await visit('/equipment', 1000);
  const eqText = await evalJs('document.body.innerText');
  check(
    'Live Backend Inventory Lists Equipment & Operating Hours',
    eqText.includes(cncId) && eqText.includes(armId) && eqText.includes('Operating hours'),
  );

  // 3. CNC Machine Details
  await visit(`/equipment/${cncId}`, 1300);
  const cncText = await evalJs('document.body.innerText');
  check(
    'Live Backend CNC Details Shows Ensemble ML & Unavailable RUL',
    cncText.includes(cncId) && cncText.includes('Ensemble estimate') && cncText.includes('Unavailable'),
  );

  // 4. Robotic Arm Details (live available=true)
  await visit(`/equipment/${armId}`, 1300);
  const armText = await evalJs('document.body.innerText');
  check(
    'Live Backend Robotic Arm Details Shows Live ML Output',
    armText.includes(armId) && armText.includes('Ensemble estimate'),
  );

  // 5. Robotic Arm Simulation (live ML POST)
  await visit(`/equipment/${armId}/simulation`, 1500);
  const armSimText = await evalJs('document.body.innerText');
  check(
    'Live Backend Robotic Arm Simulation Runs Live Inference',
    armSimText.includes('Model available') && !armSimText.includes('Simulation inference unavailable'),
  );

  // 6. Electric Motor Simulation (live blocked -> unavailable)
  await visit(`/equipment/${motorId}/simulation`, 1200);
  const motorSimText = await evalJs('document.body.innerText');
  check(
    'Live Backend Electric Motor Simulation Blocked Honestly',
    motorSimText.includes('Simulation inference unavailable for Electric Motor'),
  );

  // 7. Dataset Analysis: robotic_arm gated + genuine 525-row CNC CSV prediction
  await visit('/upload-dataset', 900);
  await evalJs('document.getElementById("dataset-equipment-type")?.click()');
  await new Promise((r) => setTimeout(r, 200));
  await evalJs('Array.from(document.querySelectorAll("[role=option]")).find(el => el.textContent?.includes("Robotic arm"))?.click()');
  await new Promise((r) => setTimeout(r, 200));
  const armGateText = await evalJs('document.body.innerText');
  const armBtnDisabled = await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Run analysis"))?.disabled');

  await evalJs('document.getElementById("dataset-equipment-type")?.click()');
  await new Promise((r) => setTimeout(r, 200));
  await evalJs('Array.from(document.querySelectorAll("[role=option]")).find(el => el.textContent?.includes("CNC machine"))?.click()');
  await new Promise((r) => setTimeout(r, 200));
  await evalJs(`
    (() => {
      const cols = 'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode\\n';
      const row = '2.4,62.0,15.0,6.5,1600,23.0,150,normal\\n';
      const file = new File([cols + row.repeat(525)], 'live_cnc_525.csv', { type: 'text/csv' });
      const dt = new DataTransfer(); dt.items.add(file);
      const inp = document.getElementById('csv-file-input');
      inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
    })();
  `);
  await new Promise((r) => setTimeout(r, 400));
  await evalJs('Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("Run analysis"))?.click()');
  await new Promise((r) => setTimeout(r, 2500));
  const dsText = await evalJs('document.body.innerText');
  check(
    'Live Backend Dataset Analysis Gates Robotic Arm & Runs 525-Row CNC Batch',
    armGateText.includes('predict_batch') &&
      armBtnDisabled === true &&
      dsText.includes('525') &&
      dsText.includes('500') &&
      dsText.includes('Unavailable'),
    `armGate=${armGateText.includes('predict_batch')}, armDis=${armBtnDisabled}, has525=${dsText.includes('525')}, has500=${dsText.includes('500')}, hasUnavail=${dsText.includes('Unavailable')}`,
  );

  // 8. Email alerts page against live isolated backend (unconfigured SMTP)
  await visit('/alert-settings', 900);
  const emailText = await evalJs('document.body.innerText');
  check(
    'Live Backend Email Alerts Shows Unconfigured SMTP Safely',
    emailText.includes('Not configured') && emailText.includes('Email alerts'),
  );

  check('Live Backend Browser Zero Uncaught Exceptions', pageErrors.length === 0, pageErrors.join(' | '));
} finally {
  try { ws?.close(); } catch {}
  try { chrome?.kill('SIGTERM'); } catch {}
  try { spaServer?.close(); } catch {}
  await new Promise((r) => setTimeout(r, 300));
  try { fs.rmSync(PROFILE_DIR, { recursive: true, force: true }); } catch {}
}

const passed = results.filter((r) => r.pass).length;
console.log(`\nLive Browser-to-Backend Summary: ${passed}/${results.length} checks passed.`);
if (passed < results.length) process.exit(1);
