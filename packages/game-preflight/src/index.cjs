'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const installCore = require('@optishade/install-core');

const GAME_ID = 'msfs24';
const MAX_ROOT_ENTRIES = 4096;
const BUILD_STOREFRONTS = new Set(['steam', 'microsoft-store', 'xbox-app', 'other']);
const BUILD_EVIDENCE_SOURCES = new Set(['in-game-about', 'store-library', 'user-note']);
const VFS_MARKERS = new Set(['community', 'community2024', 'official', 'official2020', 'official2024', 'streamedpackages']);
const PROTECTED_PACKAGE_DIRS = new Set(['official', 'official2020', 'official2024', 'streamedpackages']);

function normalizeSelectionPath(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new TypeError('Select an absolute Community2024 package folder path.');
  const resolved = path.resolve(value);
  if (resolved === path.parse(resolved).root) throw new Error('A drive root cannot be selected as a package folder.');
  if (path.basename(resolved).toLowerCase() !== 'community2024') {
    throw new Error('Select the exact Community2024 folder used for Flight Simulator 2024 add-on packages.');
  }
  return resolved;
}

function createGamePreflight({ fileSystem = fs } = {}) {
  let selection = null;
  let lastReport = null;
  let buildEvidence = null;

  function getSnapshot() {
    return Object.freeze({
      gameId: GAME_ID,
      selectedPath: selection?.rootPath || null,
      selectedScope: selection ? 'community2024-package-root' : null,
      selectionStatus: selection ? 'selected-not-inspected' : 'not-selected',
      inspected: Boolean(lastReport),
      report: lastReport,
      buildEvidence,
      writeStatus: 'read-only-only',
    });
  }

  function selectFolder({ gameId, folderPath } = {}) {
    if (gameId !== GAME_ID) return { ok: false, error: 'This read-only preflight currently supports only Flight Simulator 2024.' };
    try {
      const rootPath = normalizeSelectionPath(folderPath);
      if (!selection || selection.rootPath.toLowerCase() !== rootPath.toLowerCase()) buildEvidence = null;
      selection = { gameId, rootPath };
      lastReport = null;
      return { ok: true, snapshot: getSnapshot() };
    } catch (error) {
      return { ok: false, error: error.message || 'The selected folder path is invalid.' };
    }
  }

  function clearSelection() {
    selection = null;
    lastReport = null;
    buildEvidence = null;
    return getSnapshot();
  }

  function recordBuildEvidence({ gameId, version, storefront, source } = {}) {
    if (gameId !== GAME_ID) return { ok: false, error: 'Build notes are supported only for Flight Simulator 2024.' };
    if (!selection) return { ok: false, error: 'Select the exact Community2024 package folder before recording build details.' };
    if (typeof version !== 'string' || !/^\d{1,3}(?:\.\d{1,4}){1,3}$/.test(version.trim())) {
      return { ok: false, error: 'Enter a version number such as 1.9.24.0.' };
    }
    if (!BUILD_STOREFRONTS.has(storefront)) return { ok: false, error: 'Choose a supported storefront label.' };
    if (!BUILD_EVIDENCE_SOURCES.has(source)) return { ok: false, error: 'Choose where you read the version.' };
    buildEvidence = Object.freeze({
      gameId,
      version: version.trim(),
      storefront,
      source,
      trust: 'user-provided-not-verified',
    });
    if (lastReport) {
      lastReport = Object.freeze({
        ...lastReport,
        buildEvidence: 'user-provided-not-verified',
        installEligibility: 'blocked',
      });
    }
    return { ok: true, snapshot: getSnapshot() };
  }

  async function inspectSelectedFolder() {
    if (!selection) return { ok: false, error: 'Select the exact Community2024 package folder before requesting a read-only inspection.' };
    try {
      const root = await installCore.openRoot(selection.rootPath);
      const directory = await fileSystem.opendir(root.rootPath);
      const entries = [];
      let exceededLimit = false;
      for await (const entry of directory) {
        if (entries.length >= MAX_ROOT_ENTRIES) {
          exceededLimit = true;
          break;
        }
        const name = entry.name;
        const key = name.toLowerCase();
        const entryType = entry.isSymbolicLink() ? 'link' : entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other';
        entries.push({
          name,
          type: entryType,
          marker: VFS_MARKERS.has(key) ? 'package-layout-marker' : key === 'flightsimulator2024.exe' ? 'possible-game-executable-name' : null,
          protected: entryType === 'directory' && PROTECTED_PACKAGE_DIRS.has(key),
        });
      }
      entries.sort((left, right) => left.name.localeCompare(right.name));

      lastReport = Object.freeze({
        gameId: GAME_ID,
        selectedPath: root.rootPath,
        selectedScope: 'community2024-package-root',
        scopeId: root.scopeId,
        inspectionMode: 'immediate-package-entries-only',
        readOnly: true,
        entriesInspected: entries.length,
        entryLimitReached: exceededLimit,
        entries,
        packageEntries: entries.map(({ name, type, protected: isProtected }) => ({ name, type, protected: isProtected })),
        gameIdentity: 'not-confirmed',
        buildEvidence: buildEvidence ? 'user-provided-not-verified' : 'not-collected',
        graphicsRouteEvidence: 'not-collected',
        installEligibility: 'blocked',
        installBlockers: [
          'No approved rebuild Core package is staged for game installation.',
          'Selected game build and supported graphics route have not been established from approved evidence.',
        ],
        writesPerformed: false,
      });
      return { ok: true, snapshot: getSnapshot() };
    } catch (error) {
      return { ok: false, error: error.message || 'The selected folder could not be inspected safely.' };
    }
  }

  return Object.freeze({ clearSelection, getSnapshot, inspectSelectedFolder, recordBuildEvidence, selectFolder });
}

module.exports = { GAME_ID, MAX_ROOT_ENTRIES, createGamePreflight };
