'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLocalReportId, createTroubleshootingReport, redactText } = require('../src/troubleshooter.cjs');

test('troubleshooter creates a metadata-only fixture report and excludes dumps by default', () => {
  const report = createTroubleshootingReport({
    gameId: 'synthetic-game',
    issueType: 'component',
    summary: 'Issue at C:\\Users\\Person\\Games\\Example, contact person@example.test',
    selectedSources: ['launcher-demo', 'component-ledger', 'crash-dump-demo'],
    installedComponents: ['core'],
    receipts: [{ id: 'synthetic-receipt' }],
  });
  assert.equal(report.evidenceClass, 'synthetic-fixture');
  assert.equal(report.sent, false);
  assert.equal(report.crashDumpIncluded, false);
  assert.equal(report.selectedSources.length, 2);
  assert.match(report.summary, /redacted local path/);
  assert.match(report.summary, /redacted email/);
  assert.ok(report.selectedSources.every((source) => source.contentRead === false));
});

test('crash dump inclusion requires explicit opt-in and report ids remain local', () => {
  const report = createTroubleshootingReport({ selectedSources: ['crash-dump-demo'], includeCrashDump: true });
  assert.equal(report.crashDumpIncluded, true);
  const denied = createLocalReportId(report, { userReviewed: false });
  assert.equal(denied.ok, false);
  const accepted = createLocalReportId(report, { userReviewed: true });
  assert.equal(accepted.ok, true);
  assert.match(accepted.report.reportId, /^DEMO-[A-F0-9]{10}$/);
  assert.equal(accepted.sent, false);
});

test('redaction strips paths, email addresses, and control characters', () => {
  assert.equal(redactText('C:\\Games\\Demo\nmail: player@example.com'), '[redacted local path] mail: [redacted email]');
});
