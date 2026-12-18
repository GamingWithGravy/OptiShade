'use strict';

// Finds the effects a game's looks need and don't have, and fetches them from their authors when the user asks.
//
// Where an effect is comes from two lists: OptiShade's own effect packs, and components/effect-finder/catalogue.json
// (free collections, each at a pinned commit, with every file's git hash). Only the files an effect needs are fetched:
// itself, the headers it includes and the textures it names. Each is checked against its hash. They go in the shared
// effects library under Found/<collection>, listed in library.json, so every game has them and they can be taken out again.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { download, rawUrl, sha256 } = require('./fetched-packs.cjs');
const { readLibrary, writeLibrary, libraryPath, stagedPacks, ensureLibrary } = require('./effects-library.cjs');
const { t } = require('@optishade/i18n');

const CATALOGUE = path.resolve(__dirname, '..', '..', '..', 'components', 'effect-finder', 'catalogue.json');
const FOUND = 'Found';
const PREFIX = 'found-';
const MAX_FILE = 16 * 1024 * 1024;
const MAX_FILES_PER_EFFECT = 80;
const TEXTURE = /\.(png|jpe?g|dds|bmp|tga|cube|hdr)$/i;

const lower = (text) => String(text).toLowerCase();
const base = (file) => path.posix.basename(file);
const author = (source) => `Effects by ${source.author}`;

async function readCatalogue(file = CATALOGUE) {
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  return data.sources.filter((source) => /^[a-z0-9-]{1,80}$/.test(source.id));
}

/** Git's own hash of a file's bytes. */
function gitHash(bytes) {
  return crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** Headers an effect's log line says weren't there. */
function missingHeaders(failed) {
  const names = new Set();
  for (const item of failed || []) {
    const match = /(?:could not|cannot|couldn't|failed to) open included? file:? ['"]?([^'"\r\n]+?\.(?:fxh|h|hlsli?))['"]?/i.exec(item.reason || '');
    if (match) names.add(base(match[1].replaceAll('\\', '/')));
  }
  return [...names];
}

/**
 * Where each missing effect is.
 * @param {{missing: {file: string, techniques?: string[], looks?: string[]}[], runtimesDir: string, catalogue?: object[]}} input
 * @returns {Promise<{file: string, looks: string[], techniques: string[], pack: string|null, places: {source: object, path: string}[]}[]>}
 */
async function findEffects({ missing, runtimesDir, catalogue = null }) {
  const sources = catalogue || (await readCatalogue());
  const packs = await stagedPacks(runtimesDir);
  return missing.map((item) => {
    const name = lower(base(item.file));
    const pack = packs.find(({ list }) => list.files.some((file) => lower(base(file.path)) === name));
    const places = [];
    for (const source of sources) {
      // The shortest path first: copies in "old" or "archive" folders lie deeper.
      const paths = Object.keys(source.files).filter((file) => lower(base(file)) === name).sort((a, b) => a.length - b.length);
      for (const file of paths) places.push({ source, path: file });
    }
    return { file: item.file, looks: item.looks || [], techniques: item.techniques || [], pack: pack?.id || null, places };
  });
}

// Its place in the library: what comes after the collection's own Shaders or Textures folder.
function placeOf(source, file) {
  const kind = TEXTURE.test(file) ? 'Textures' : 'Shaders';
  const parts = file.split('/');
  const at = parts.findIndex((part) => lower(part) === lower(kind));
  return [kind, FOUND, source.id, ...parts.slice(at + 1)].join('/');
}

function namesIn(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'])\/\/[^\n]*/g, '$1');
  const includes = [...code.matchAll(/^[ \t]*#[ \t]*include[ \t]*["<]([^">\n]+)[">]/gm)].map((match) => match[1].replaceAll('\\', '/'));
  const textures = [...code.matchAll(/"([^"\n]+\.(?:png|jpe?g|dds|bmp|tga|cube|hdr))"/gi)].map((match) => match[1].replace(/\\+/g, '/'));
  return { includes: [...new Set(includes)], textures: [...new Set(textures)] };
}

function techniquesIn(text) {
  return new Set([...text.matchAll(/\btechnique(?:11)?\s+([A-Za-z_]\w*)/g)].map((match) => lower(match[1])));
}

// A name a file uses, in its own collection: beside it, then by the end of the path.
function within(source, from, name) {
  const wanted = lower(name.replace(/^\.\//, ''));
  const beside = lower(path.posix.normalize(path.posix.join(path.posix.dirname(from), name)));
  const files = Object.keys(source.files);
  return files.find((file) => lower(file) === beside)
    || files.filter((file) => lower(file) === wanted || lower(file).endsWith(`/${wanted.replace(/^(\.\.\/)+/, '')}`)).sort((a, b) => a.length - b.length)[0]
    || null;
}

async function namesInLibrary(libraryDir) {
  const names = new Set();
  const queue = [path.join(libraryDir, 'Shaders')];
  while (queue.length && names.size < 20000) {
    const dir = queue.shift();
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory()) queue.push(path.join(dir, entry.name));
      else if (entry.isFile()) names.add(lower(entry.name));
    }
  }
  return names;
}

/**
 * Fetches what findEffects found.
 * @param {{found: object[], runtimesDir: string, libraryDir: string, catalogue?: object[], fetchImpl?: Function, onFile?: Function}} input
 * @returns {Promise<{added: {file: string, from: string, files: number, needs: string[]}[], failed: {file: string, reason: string}[]}>}
 */
async function fetchEffects({ found, runtimesDir, libraryDir, catalogue = null, fetchImpl = globalThis.fetch, onFile = null }) {
  const sources = catalogue || (await readCatalogue());
  const added = [];
  const failed = [];
  const got = new Map();

  const bytesOf = async (source, file) => {
    const key = `${source.id}|${file}`;
    if (got.has(key)) return got.get(key);
    onFile?.(base(file));
    let bytes;
    try {
      bytes = await download(rawUrl(source.repository, source.commit, file), fetchImpl, MAX_FILE);
    } catch (error) {
      throw new Error(t("{file} couldn't be downloaded: {reason}", { file: base(file), reason: error.name === 'AbortError' ? t('it took too long') : error.message }));
    }
    if (gitHash(bytes) !== source.files[file]) throw new Error(t("{file} isn't the version OptiShade knows, so it wasn't used", { file: base(file) }));
    got.set(key, bytes);
    return bytes;
  };

  // What every effect includes comes with the standard pack.
  if (found.some((item) => item.places.length || item.pack)) {
    const packs = [...new Set(['standard', ...found.map((item) => item.pack)].filter(Boolean))];
    const staged = new Set((await stagedPacks(runtimesDir)).map((pack) => pack.id));
    for (const id of packs.filter((pack) => staged.has(pack))) {
      const items = found.filter((item) => item.pack === id);
      try {
        await ensureLibrary({ runtimesDir, libraryDir, only: [id], fetchImpl, onFile: ({ file }) => onFile?.(base(file)) });
        for (const item of items) added.push({ file: item.file, from: id, pack: id, files: 1, needs: [] });
      } catch (error) {
        for (const item of items) failed.push({ file: item.file, reason: error.message });
      }
    }
  }

  const have = await namesInLibrary(libraryDir);
  for (const item of found.filter((entry) => !entry.pack)) {
    if (!item.places.length) { failed.push({ file: item.file, reason: t('not in any free collection OptiShade knows'), notInCollections: true }); continue; }
    try {
      // Two collections can have an effect of the same name: the one with the look's technique in it.
      let place = item.places[0];
      if (item.techniques.length) {
        for (const candidate of item.places) {
          const names = techniquesIn((await bytesOf(candidate.source, candidate.path)).toString('utf8'));
          if (item.techniques.some((name) => names.has(lower(name)))) { place = candidate; break; }
        }
      }
      const files = new Map();
      const needs = [];
      const queue = [{ source: place.source, file: place.path }];
      while (queue.length) {
        const next = queue.shift();
        const key = `${next.source.id}|${next.file}`;
        if (files.has(key)) continue;
        if (files.size >= MAX_FILES_PER_EFFECT) throw new Error(t('it needs more files than OptiShade fetches for one effect'));
        const bytes = await bytesOf(next.source, next.file);
        files.set(key, { ...next, bytes });
        if (TEXTURE.test(next.file)) continue;
        const { includes, textures } = namesIn(bytes.toString('utf8'));
        for (const name of includes) {
          // The headers every effect shares are the library's own.
          if (/^reshade\w*\.fxh$/i.test(base(name)) && have.has(lower(base(name)))) continue;
          const own = within(next.source, next.file, name);
          if (own) { queue.push({ source: next.source, file: own }); continue; }
          if (have.has(lower(base(name)))) continue;
          const other = sources.map((source) => ({ source, file: source === next.source ? null : within(source, '', name) })).find((entry) => entry.file);
          if (other) queue.push(other);
          else needs.push(base(name));
        }
        for (const name of textures) {
          const own = within(next.source, next.file, name) || within(next.source, next.file, base(name));
          if (own) queue.push({ source: next.source, file: own });
        }
      }
      // Everything it needs is here: now it is written.
      const library = await readLibrary(libraryDir);
      for (const { source, file, bytes } of files.values()) {
        const relative = placeOf(source, file);
        const target = libraryPath(libraryDir, relative);
        await fs.mkdir(path.dirname(target), { recursive: true });
        const temp = `${target}.${process.pid}.tmp`;
        await fs.writeFile(temp, bytes);
        await fs.rename(temp, target);
        const id = `${PREFIX}${source.id}`;
        const entry = library.packs[id] || { name: author(source), repository: source.repository, commit: source.commit, files: [] };
        entry.updatedAt = new Date().toISOString();
        entry.commit = source.commit;
        entry.files = [...entry.files.filter((known) => lower(known.path) !== lower(relative)), { path: relative, sha256: sha256(bytes) }];
        library.packs[id] = entry;
        have.add(lower(base(file)));
      }
      await writeLibrary(libraryDir, library);
      added.push({ file: item.file, from: t('Effects by {author}', { author: place.source.author }), pack: null, files: files.size, needs: [...new Set(needs)] });
    } catch (error) {
      failed.push({ file: item.file, reason: error.message });
    }
  }
  return { added, failed };
}

/** The collections fetched into the library: [{id, name, repository, files}]. */
async function foundPacks(libraryDir) {
  const library = await readLibrary(libraryDir);
  return Object.entries(library.packs).filter(([id]) => id.startsWith(PREFIX)).map(([id, entry]) => ({ id, name: entry.name || id.slice(PREFIX.length), repository: entry.repository || null, files: (entry.files || []).map((file) => file.path) }));
}

module.exports = { findEffects, fetchEffects, foundPacks, missingHeaders, readCatalogue, gitHash, FOUND_PREFIX: PREFIX };
