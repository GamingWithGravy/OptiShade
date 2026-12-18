'use strict';

// Sends a log package (the zip "Send logs" made) to the OptiShade team's private diagnostics service, only when the
// user asks. The service is OptiShade's own relay: it keeps each report privately for the team to look at.
//
// How it talks to the relay:
//   POST /v1/reports                    {schema, size, partSize, parts, sha256, partSha256, client, kind, description, game}
//                                        -> {reportId, uploadPass, expiresAt}
//   PUT  /v1/reports/<id>/parts/<n>     the part's bytes; x-part-sha256: its SHA-256; Authorization: Bearer <uploadPass>
//   GET  /v1/reports/<id>               which parts are stored (for a resumed upload)
//   POST /v1/reports/<id>/complete      -> {complete: true}
// The zip is sent in parts of 50,000,000 bytes, each checked by the relay against its hash. A send that stops can carry
// on later: what was started is kept beside the zip (<zip>.upload.json) until the relay confirms the whole report.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { t } = require('@optishade/i18n');

const RELAY = 'https://optishade-diagnostics.optishadedev.workers.dev';
const PART_BYTES = 50_000_000;
const SCHEMA = 1;
const ATTEMPTS = 4;
const MAX_ZIP_BYTES = 2 * 1024 * 1024 * 1024;

class UploadError extends Error {
  constructor(message, retryable) { super(message); this.retryable = retryable; }
}

// The relay only over HTTPS. Plain HTTP only to this PC itself (tests).
function checkRelay(relay) {
  const url = new URL(relay);
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error(t('The diagnostics service must use HTTPS.'));
  return relay.replace(/\/+$/, '');
}

/** The whole file's SHA-256 and each part's, read once. */
async function hashes(file, size, PART_BYTES) {
  const parts = Math.max(1, Math.ceil(size / PART_BYTES));
  const whole = crypto.createHash('sha256');
  const each = [];
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(1 << 20);
    let position = 0;
    for (let n = 0; n < parts; n += 1) {
      const part = crypto.createHash('sha256');
      let left = Math.min(PART_BYTES, size - position);
      while (left > 0) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, left), position);
        if (bytesRead <= 0) throw new UploadError(t('The log file changed while it was being read.'), false);
        const chunk = buffer.subarray(0, bytesRead);
        part.update(chunk);
        whole.update(chunk);
        position += bytesRead;
        left -= bytesRead;
      }
      each.push(part.digest('hex'));
    }
  } finally {
    await handle.close();
  }
  return { whole: whole.digest('hex'), each };
}

async function readState(file) {
  return fs.readFile(`${file}.upload.json`, 'utf8').then(JSON.parse).catch(() => null);
}

async function writeState(file, state) {
  const target = `${file}.upload.json`;
  await fs.writeFile(`${target}.tmp`, JSON.stringify(state));
  await fs.rename(`${target}.tmp`, target);
}

/**
 * @param {{file: string, description?: string, game?: string, version?: string, relay?: string,
 *   fetchImpl?: Function, onProgress?: (sent: number, total: number, stage: string) => void, wait?: (ms: number) => Promise<void>,
 *   partBytes?: number}} options (partBytes: tests only)
 * @returns {Promise<{reportId: string, resumed: boolean, already: boolean}>}
 */
async function uploadLogPackage({ file, description = '', game = '', version = '', relay = RELAY, fetchImpl = globalThis.fetch, onProgress = () => {}, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), partBytes = PART_BYTES }) {
  const PART_BYTES = partBytes;
  const base = checkRelay(relay);
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new Error(t("The log file isn't there any more. Save your logs again."));
  if (stat.size > MAX_ZIP_BYTES) throw new Error(t('The log file is too big to send. Save your logs again without crash dumps.'));
  const size = stat.size;
  onProgress(0, size, 'checking');
  const { whole, each } = await hashes(file, size, PART_BYTES);

  async function call(method, route, { body = null, pass = null, headers = {} } = {}) {
    let response;
    try {
      response = await fetchImpl(`${base}${route}`, {
        method,
        headers: { 'User-Agent': `OptiShade-Troubleshooter/${version || '1.0'}`, ...(pass ? { Authorization: `Bearer ${pass}` } : {}), ...headers },
        body,
        ...(body && typeof body !== 'string' ? { duplex: 'half' } : {}),
      });
    } catch (error) {
      throw new UploadError(t("The diagnostics service couldn't be reached ({reason}).", { reason: error.cause?.code || error.message }), true);
    }
    const text = await response.text().catch(() => '');
    let data = null;
    try { data = JSON.parse(text); } catch { data = null; }
    if (response.ok && data) return data;
    const code = String(data?.error || '');
    const retryable = response.status >= 500 || [408, 429].includes(response.status) || ['part_conflict', 'part_hash_mismatch', 'part_size_mismatch', 'report_incomplete'].includes(code);
    throw new UploadError(data?.message ? String(data.message).slice(0, 300) : t('The diagnostics service answered {status}.', { status: response.status }), retryable);
  }

  async function retried(task) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await task();
      } catch (error) {
        if (!(error instanceof UploadError) || !error.retryable || attempt >= ATTEMPTS - 1) throw error;
        await wait(5000 * 3 ** attempt);
      }
    }
  }

  // Carry on with an earlier send of this same file, while its pass is still good for half an hour or more.
  let state = await readState(file);
  if (state && (state.size !== size || state.sha256 !== whole)) state = null;
  if (state?.complete) {
    onProgress(size, size, 'done');
    return { reportId: state.reportId, resumed: false, already: true };
  }
  const stored = new Set();
  if (state) {
    const expires = Date.parse(state.expiresAt || '');
    if (!(expires > Date.now() + 30 * 60_000)) state = null;
    else {
      try {
        const status = await call('GET', `/v1/reports/${encodeURIComponent(state.reportId)}`, { pass: state.uploadPass });
        for (const part of Array.isArray(status.parts) ? status.parts : []) if (part?.state === 'verified') stored.add(Number(part.part));
      } catch (error) {
        if (error.retryable) throw error;
        state = null;
      }
    }
  }
  const resumed = Boolean(state);
  if (!state) {
    const created = await retried(() => call('POST', '/v1/reports', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schema: SCHEMA, size, partSize: PART_BYTES, parts: each.length, sha256: whole, partSha256: each, client: `OptiShade ${version}`.trim(), kind: 'zip', description: String(description).slice(0, 12000), game: String(game).slice(0, 300) }),
    }));
    if (typeof created.reportId !== 'string' || typeof created.uploadPass !== 'string') throw new Error(t("The diagnostics service didn't start the report."));
    state = { reportId: created.reportId, uploadPass: created.uploadPass, expiresAt: String(created.expiresAt || ''), size, sha256: whole, complete: false };
    await writeState(file, state);
  }

  let sent = [...stored].reduce((sum, n) => sum + Math.min(PART_BYTES, size - n * PART_BYTES), 0);
  for (let n = 0; n < each.length; n += 1) {
    if (stored.has(n)) continue;
    const start = n * PART_BYTES;
    const length = Math.min(PART_BYTES, size - start);
    await retried(async () => {
      onProgress(sent, size, 'sending');
      const bytes = Buffer.alloc(length);
      const handle = await fs.open(file, 'r');
      try { await handle.read(bytes, 0, length, start); } finally { await handle.close(); }
      await call('PUT', `/v1/reports/${encodeURIComponent(state.reportId)}/parts/${n}`, { pass: state.uploadPass, headers: { 'Content-Type': 'application/octet-stream', 'x-part-sha256': each[n] }, body: bytes });
    });
    sent += length;
    onProgress(sent, size, 'sending');
  }
  onProgress(size, size, 'confirming');
  const done = await retried(() => call('POST', `/v1/reports/${encodeURIComponent(state.reportId)}/complete`, { pass: state.uploadPass }));
  if (done.complete !== true) throw new Error(t("The diagnostics service didn't confirm the report. Try sending again."));
  state.complete = true;
  await writeState(file, state);
  onProgress(size, size, 'done');
  return { reportId: state.reportId, resumed, already: false };
}

module.exports = { uploadLogPackage, RELAY, PART_BYTES, checkRelay };
