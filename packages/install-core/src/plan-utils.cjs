'use strict';

const { normalizeRelativePath } = require('@optishade/fusion-engine');

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function getPlanPaths(manifest, routeId) {
  const route = manifest?.routes?.find((entry) => entry.id === routeId);
  if (!route) throw new Error('The plan does not select a declared component route.');
  const values = [...manifest.files.map((file) => file.path), ...(route.conflictPaths || [])];
  const normalized = values.map(normalizeRelativePath);
  if (normalized.some((entry) => !entry)) throw new Error('The plan contains an unsafe target path.');
  return [...new Map(normalized.map((entry) => [entry.toLowerCase(), entry])).values()].sort((a, b) => a.localeCompare(b));
}

module.exports = { canonical, getPlanPaths };
