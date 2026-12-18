'use strict';

// Windows registry access through the built-in reg.exe. Everything is read-only except
// deleteKey and deleteValue, which only take current-user keys.
// Returns empty results on any error so a missing store never breaks a scan.

const { execFile } = require('node:child_process');
const path = require('node:path');

const REG_EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');

function runReg(args) {
  return new Promise((resolve) => {
    execFile(REG_EXE, args, { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? '' : String(stdout));
    });
  });
}

/**
 * Parse `reg query /s` output into { keyPath: { valueName: data } }.
 * @param {string} output
 */
function parseRegOutput(output) {
  const keys = {};
  let current = null;
  for (const rawLine of output.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    if (/^HKEY_/i.test(rawLine)) {
      current = rawLine.trim();
      keys[current] = keys[current] || {};
      continue;
    }
    const match = rawLine.match(/^\s+(.+?)\s{4}(REG_\w+)\s{4}(.*)$/) || rawLine.match(/^\s+(.+?)\s{4}(REG_\w+)$/);
    if (current && match) keys[current][match[1].toLowerCase()] = match[3] ?? '';
  }
  return keys;
}

async function queryValue(keyPath, valueName) {
  const keys = parseRegOutput(await runReg(['query', keyPath, '/v', valueName]));
  for (const values of Object.values(keys)) {
    const value = values[valueName.toLowerCase()];
    if (value !== undefined) return value;
  }
  return null;
}

/**
 * @param {string} keyPath
 * @param {{value?: string}} [options] only return this value name from each subkey
 */
async function queryTree(keyPath, { value } = {}) {
  const args = ['query', keyPath, '/s'];
  if (value) args.push('/v', value);
  return parseRegOutput(await runReg(args));
}

function currentUserOnly(keyPath) {
  // A key at least two levels below HKCU\Software, never a whole branch.
  if (!/^HKCU\\Software(\\[^\\]+){3,}$/i.test(String(keyPath))) throw new Error('Only OptiShade\'s own current-user settings can be removed.');
}

function change(args) {
  return new Promise((resolve) => {
    execFile(REG_EXE, args, { windowsHide: true, timeout: 10_000 }, (error) => resolve(!error));
  });
}

/** Removes one current-user key (and what's in it). Returns whether it was there. */
async function deleteKey(keyPath) {
  currentUserOnly(keyPath);
  return change(['delete', keyPath, '/f']);
}

/** Removes one value of a current-user key. Returns whether it was there. */
async function deleteValue(keyPath, valueName) {
  currentUserOnly(keyPath);
  return change(['delete', keyPath, '/v', valueName, '/f']);
}

module.exports = { queryValue, queryTree, parseRegOutput, deleteKey, deleteValue };
