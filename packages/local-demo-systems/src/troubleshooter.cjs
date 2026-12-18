'use strict';

const crypto = require('node:crypto');

const SOURCES = Object.freeze([
  { id: 'launcher-demo', name: 'Launcher demo log', source: 'Local demo', size: 1280, crashDump: false },
  { id: 'component-ledger', name: 'Component ledger summary', source: 'Synthetic component store', size: 620, crashDump: false },
  { id: 'crash-dump-demo', name: 'Crash dump example', source: 'Synthetic fixture', size: 0, crashDump: true },
]);

const ISSUE_TYPES = new Set(['installation', 'component', 'image-effects', 'performance', 'other']);

function redactText(value) {
  return String(value || '')
    .replace(/[A-Z]:\\Users\\[^\s<>"|?*]+/gi, '[redacted local path]')
    .replace(/[A-Z]:\\[^\s<>"|?*]+/gi, '[redacted local path]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted email]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 300);
}

function createTroubleshootingReport({ gameId, issueType, summary, selectedSources = [], includeCrashDump = false, installedComponents = [], receipts = [] } = {}) {
  const selected = new Set(Array.isArray(selectedSources) ? selectedSources : []);
  const sources = SOURCES.filter((source) => selected.has(source.id) && (!source.crashDump || includeCrashDump)).map((source) => ({
    id: source.id,
    name: source.name,
    source: source.source,
    sizeBytes: source.size,
    included: true,
    contentRead: false,
    redactions: ['Absolute paths and email-like text are excluded.'],
  }));
  return {
    schemaVersion: 1,
    reportId: null,
    mode: 'local-demo-only',
    evidenceClass: 'synthetic-fixture',
    gameId: typeof gameId === 'string' ? gameId.slice(0, 64) : 'unknown',
    issueType: ISSUE_TYPES.has(issueType) ? issueType : 'other',
    summary: redactText(summary),
    findings: [
      { id: 'runtime', status: 'unknown', detail: 'No running game or graphics runtime was inspected.' },
      { id: 'components', status: 'demo-state', detail: `${installedComponents.length} component records are present in the local demo profile.` },
      { id: 'receipts', status: 'demo-state', detail: `${receipts.length} synthetic ownership receipts are present.` },
      { id: 'files', status: 'not-scanned', detail: 'No game folder or system file was read.' },
    ],
    selectedSources: sources,
    crashDumpIncluded: sources.some((source) => source.id === 'crash-dump-demo'),
    sent: false,
    redactions: ['Absolute paths', 'Email addresses', 'Control characters'],
  };
}

function createLocalReportId(report, { userReviewed } = {}) {
  if (!report || report.mode !== 'local-demo-only' || userReviewed !== true) return { ok: false, error: 'Review the report before creating its local reference id.' };
  const reportId = `DEMO-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  return { ok: true, report: { ...report, reportId }, sent: false, message: 'Local reference id created. No report was sent.' };
}

module.exports = { createLocalReportId, createTroubleshootingReport, redactText, SOURCES };
