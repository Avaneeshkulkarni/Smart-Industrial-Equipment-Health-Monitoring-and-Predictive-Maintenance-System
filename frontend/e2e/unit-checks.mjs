import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '..');
const { createJiti } = await import(path.join(FRONTEND_DIR, 'node_modules/jiti/lib/jiti.mjs'));
const jiti = createJiti(import.meta.url);

const csvMod = await jiti.import(path.join(FRONTEND_DIR, 'src/utils/csvValidation.ts'));
const errMod = await jiti.import(path.join(FRONTEND_DIR, 'src/utils/errorSanitizer.ts'));

const {
  validateCsvFileBeforeUpload,
  resolveCsvMaxMbConfig,
  parseCsvRecordsDetailed,
  serializeCsvCell,
  serializeCsvRow,
} = csvMod;
const { sanitizeErrorMessage, extractSafeApiErrorMessage } = errMod;

let passed = 0;
let total = 0;
async function test(name, fn) {
  total += 1;
  await Promise.resolve().then(fn);
  passed += 1;
  console.log(`PASS [Unit] ${name}`);
}

const COLS =
  'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode\n';
const GOOD = '1.8,56.2,14.5,6.2,1500,22.0,120,normal\n';

// 1-9: Preserved supplied Post-Phase-7 unit tests
await test('CSV #2a: 551-row small CSV (~22 KB) catches invalid row 550 and does NOT return false valid', async () => {
  const csv = COLS + GOOD.repeat(549) + 'BADNUM,56.2,14.5,6.2,1500,22.0,120,normal\n' + GOOD;
  const file = new File([csv], 'rows_551_bad_tail.csv', { type: 'text/csv' });
  const res = await validateCsvFileBeforeUpload(file);
  assert.equal(res.valid, false);
  assert.equal(res.fullyScanned, true);
  assert.equal(res.scannedDataRows, 551);
  assert.ok(res.errors.some((e) => e.includes('Row 550') && e.includes('BADNUM')));
});

await test('CSV #2b: parseCsvRecordsDetailed sets truncatedByRecordCap when record cap hit', () => {
  const csv = COLS + GOOD.repeat(10);
  const parsed = parseCsvRecordsDetailed(csv, 5);
  assert.equal(parsed.truncatedByRecordCap, true);
  assert.equal(parsed.records.length, 5);
});

await test('CSV #2c: rejects unclosed quote in complete <=512KB file', async () => {
  const csv = COLS + '1.8,56.2,14.5,6.2,1500,22.0,120,"unclosed\n';
  const file = new File([csv], 'unclosed.csv', { type: 'text/csv' });
  const res = await validateCsvFileBeforeUpload(file);
  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.toLowerCase().includes('unclosed quote')));
});

await test('CSV #2d: rejects hex (0x10), binary (0b10), octal (0o7), underscore (1_000), Infinity, while keeping missing & scientific', async () => {
  for (const bad of ['0x10', '0b101', '0o77', '1_000', 'Infinity', '-inf']) {
    const csv = COLS + `${bad},56.2,14.5,6.2,1500,22.0,120,normal\n`;
    const res = await validateCsvFileBeforeUpload(new File([csv], `bad_${bad}.csv`, { type: 'text/csv' }));
    assert.equal(res.valid, false, `Expected ${bad} to be rejected`);
  }
  const okMissing = COLS + ',56.2,NA,null,1.5e3,NaN,0,normal\n-0.5,0,1e-2,6.2,1500,22,120,idle\n';
  const resOk = await validateCsvFileBeforeUpload(new File([okMissing], 'valid_edge.csv', { type: 'text/csv' }));
  assert.equal(resOk.valid, true, `Unexpected errors: ${resOk.errors.join(' | ')}`);
  assert.equal(resOk.scannedDataRows, 2);
});

await test('CSV #2e: UTF-8 BOM, multiline quoted header, Latin-1 fallback, and >512KB prefix flag', async () => {
  const bomHeader =
    '\uFEFF"vibration_rms","temperature_motor",current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,"operating_mode"\n1.8,56.2,14.5,6.2,1500,22.0,120,"normal"\n';
  const resBom = await validateCsvFileBeforeUpload(new File([bomHeader], 'bom.csv', { type: 'text/csv' }));
  assert.equal(resBom.valid, true);
  assert.equal(resBom.fullyScanned, true);

  const latinPrefix = new TextEncoder().encode(
    'vibration_rms,temperature_motor,current_phase_avg,pressure_level,rpm,ambient_temp,hours_since_maintenance,operating_mode,note\n' +
      '1.8,56.2,14.5,6.2,1500,22.0,120,normal,caf',
  );
  const latinSuffix = new TextEncoder().encode('\n');
  const combined = new Uint8Array(latinPrefix.length + 1 + latinSuffix.length);
  combined.set(latinPrefix);
  combined[latinPrefix.length] = 0xe9;
  combined.set(latinSuffix, latinPrefix.length + 1);
  const resLatin1 = await validateCsvFileBeforeUpload(new File([combined], 'latin1.csv', { type: 'text/csv' }));
  assert.equal(resLatin1.valid, true);

  const bigCsv = COLS + GOOD.repeat(14500);
  assert.ok(bigCsv.length > 512 * 1024);
  const resBig = await validateCsvFileBeforeUpload(new File([bigCsv], 'big.csv', { type: 'text/csv' }));
  assert.equal(resBig.valid, true);
  assert.equal(resBig.fullyScanned, false);
});

await test('CSV #2f: VITE_MAX_CSV_SIZE_MB config validation handles negative/NaN/bounds', () => {
  assert.equal(resolveCsvMaxMbConfig('10').limitMb, 10);
  assert.equal(resolveCsvMaxMbConfig('-5').limitMb, 25);
  assert.ok(resolveCsvMaxMbConfig('-5').configWarning);
  assert.equal(resolveCsvMaxMbConfig('NaN').limitMb, 25);
  assert.ok(resolveCsvMaxMbConfig('notnum').configWarning);
});

await test('CSV #7: RFC 4180 escaping, formula neutralization on strings, preserving negative & zero numbers', () => {
  assert.equal(serializeCsvCell(0), '0');
  assert.equal(serializeCsvCell(-12.34), '-12.34');
  assert.equal(serializeCsvCell(null), '');
  assert.equal(serializeCsvCell(undefined), '');
  assert.equal(serializeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(serializeCsvCell('+1+1'), "'+1+1");
  assert.equal(serializeCsvCell('-2+3'), "'-2+3");
  assert.equal(serializeCsvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(serializeCsvCell('\tcmd'), "'\tcmd");
  assert.equal(serializeCsvCell('\rcmd'), `"'\\rcmd"`.replace('\\r', '\r'));
  assert.equal(serializeCsvCell('hello, "world"\nnext'), '"hello, ""world""\nnext"');
  assert.equal(serializeCsvRow([0, -5.2, '=HYPERLINK("x")', null, 'a,b']), '0,-5.2,"\'=HYPERLINK(""x"")",,"a,b"');
});

await test('Error #4a: Redacts 5 synthetic secret patterns (Basic, password=, JSON password, +psycopg DSN, /tmp)', () => {
  const sample =
    'Failure details: password="FAKE_TEST_SECRET" | {"password": "FAKE_JSON_SECRET"} | Authorization: Basic ZmFrZTpzZWNyZXQ= | postgresql+psycopg://admin:FAKE_DB_PASS@localhost/db | path /tmp/private-test/file.pkl';
  const out = sanitizeErrorMessage(sample);
  for (const leak of ['FAKE_TEST_SECRET', 'FAKE_JSON_SECRET', 'ZmFrZTpzZWNyZXQ', 'FAKE_DB_PASS', '/tmp/private-test/file.pkl']) {
    assert.ok(!out.includes(leak), `Found unredacted secret token: ${leak} in ${out}`);
  }
});

await test('Error #4b: extractSafeApiErrorMessage uses safe predefined fallback for 5xx and sanitizes 4xx detail', async () => {
  const fake500 = {
    status: 500,
    json: async () => ({ detail: 'psycopg2 error: password="FAKE_LEAKED_500" /app/secret.py' }),
    text: async () => '',
  };
  const msg500 = await extractSafeApiErrorMessage(fake500, 'Request failed');
  assert.equal(msg500, 'Request failed (HTTP 500 server error)');
  assert.ok(!msg500.includes('FAKE_LEAKED_500'));

  const fake400 = {
    status: 400,
    json: async () => ({ detail: 'Missing column rpm near password="FAKE_TEST_SECRET"' }),
    text: async () => '',
  };
  const msg400 = await extractSafeApiErrorMessage(fake400, 'Request failed');
  assert.ok(msg400.includes('Missing column rpm'));
  assert.ok(!msg400.includes('FAKE_TEST_SECRET'));
});

// New tests covering Final Targeted Corrections 1, 2, and 3
await test('CSV Final-1a: Aligns missing-value recognition strictly with pandas 2.3.3 STR_NA_VALUES', async () => {
  const validPandasMarkers = [
    '',
    '   ',
    'NA',
    'N/A',
    'n/a',
    '<NA>',
    'NULL',
    'null',
    'None',
    'NaN',
    'nan',
    '-NaN',
    '-nan',
    '#N/A',
    '#N/A N/A',
    '#NA',
    '-1.#IND',
    '1.#QNAN',
  ];
  for (const marker of validPandasMarkers) {
    const csv = COLS + `${marker},56.2,14.5,6.2,1500,22.0,120,normal\n`;
    const res = await validateCsvFileBeforeUpload(new File([csv], 'na_ok.csv', { type: 'text/csv' }));
    assert.equal(res.valid, true, `Expected pandas NA marker ${JSON.stringify(marker)} to be accepted: ${res.errors.join(' | ')}`);
  }

  // Case-mismatched or padded tokens rejected by pandas/ml.py MUST be rejected
  for (const rejectedToken of ['na', 'none', 'Nan', ' N/A ', ' NA ']) {
    const csv = COLS + `${rejectedToken},56.2,14.5,6.2,1500,22.0,120,normal\n`;
    const res = await validateCsvFileBeforeUpload(new File([csv], 'na_bad.csv', { type: 'text/csv' }));
    assert.equal(res.valid, false, `Expected ${JSON.stringify(rejectedToken)} to be rejected per pandas 2.3.3 parity`);
  }
});

await test('CSV Final-1b: Rejects malformed quotes inside unquoted fields (1"2") and trailing chars after close quote ("abc"def)', async () => {
  for (const badRow of [
    '1"2",56.2,14.5,6.2,1500,22.0,120,normal\n',
    '1.8,56.2,14.5,6.2,1500,22.0,120,"norm"al\n',
    '"1.8"5,56.2,14.5,6.2,1500,22.0,120,normal\n',
  ]) {
    const res = await validateCsvFileBeforeUpload(new File([COLS + badRow], 'bad_quote.csv', { type: 'text/csv' }));
    assert.equal(res.valid, false, `Expected malformed quote row to fail: ${badRow}`);
    assert.ok(res.errors.some((e) => e.includes('Malformed CSV')));
  }
});

await test('Error Final-2: Redacts Digest headers, X-API-Key headers, and JSON passwords with escaped quotes', () => {
  const sample =
    'Upstream rejected: Authorization: Digest username="Mufasa", realm="testrealm@example.com", nonce="FAKE_DIGEST_NONCE", uri="/dir", response="FAKE_DIGEST_RESP" | X-API-Key: FAKE_XAPI_KEY_999 | {"x-api-key": "FAKE_JSON_XAPI\\"PART"} | {"password": "abc\\"FAKE_ESCAPED_PW\\"xyz"} | {\\"password\\": \\"inner\\\\\\"FAKE_DBL_ESC\\\\\\"\\"}';
  const out = sanitizeErrorMessage(sample);
  for (const leak of [
    'FAKE_DIGEST_NONCE',
    'FAKE_DIGEST_RESP',
    'FAKE_XAPI_KEY_999',
    'FAKE_JSON_XAPI',
    'FAKE_ESCAPED_PW',
    'FAKE_DBL_ESC',
  ]) {
    assert.ok(!out.includes(leak), `Found unredacted synthetic secret "${leak}" in: ${out}`);
  }
});

await test('CSV Export Final-3: Neutralizes leading newlines and whitespace before formula operators while keeping numeric precision', () => {
  assert.equal(serializeCsvCell('\n=1+1'), `"'\\n=1+1"`.replace('\\n', '\n'));
  assert.equal(serializeCsvCell('\r\n+SUM(A1)'), `"'\\r\\n+SUM(A1)"`.replace('\\r\\n', '\r\n'));
  assert.equal(serializeCsvCell('  =CMD()'), "'  =CMD()");
  assert.equal(serializeCsvCell(' \t+1+1'), "' \t+1+1");
  assert.equal(serializeCsvCell('\n  @HYPERLINK("x")'), `"'\\n  @HYPERLINK(""x"")"`.replace('\\n', '\n'));
  assert.equal(serializeCsvCell(0), '0');
  assert.equal(serializeCsvCell(-99.5), '-99.5');
  assert.equal(serializeCsvCell('  plain text'), '  plain text');
});

console.log(`\nUnit Test Summary: ${passed}/${total} tests passed.`);
