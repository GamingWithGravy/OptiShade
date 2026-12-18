'use strict';

// Reads Steam's appcache/appinfo.vdf (binary) to get each game's Windows
// launch executables exactly as Steam starts them.

const fs = require('node:fs/promises');
const path = require('node:path');

const MAGIC_V27 = 0x07564427;
const MAGIC_V28 = 0x07564428;
const MAGIC_V29 = 0x07564429;

const TYPE = Object.freeze({ NESTED: 0x00, STRING: 0x01, INT32: 0x02, FLOAT: 0x03, POINTER: 0x04, WSTRING: 0x05, COLOR: 0x06, UINT64: 0x07, END: 0x08, INT64: 0x0a });

function readCString(buffer, offset) {
  const end = buffer.indexOf(0, offset);
  if (end === -1) throw new Error('Unterminated string in appinfo.vdf');
  return { value: buffer.toString('utf8', offset, end), next: end + 1 };
}

function parseBinaryKeyValues(buffer, start, end, keyTable) {
  let offset = start;
  const readKey = () => {
    if (keyTable) {
      const key = keyTable[buffer.readUInt32LE(offset)];
      offset += 4;
      return String(key ?? '').toLowerCase();
    }
    const { value, next } = readCString(buffer, offset);
    offset = next;
    return value.toLowerCase();
  };
  const parseObject = () => {
    const result = {};
    while (offset < end) {
      const type = buffer[offset];
      offset += 1;
      if (type === TYPE.END) return result;
      const key = readKey();
      switch (type) {
        case TYPE.NESTED: result[key] = parseObject(); break;
        case TYPE.STRING: { const { value, next } = readCString(buffer, offset); result[key] = value; offset = next; break; }
        case TYPE.INT32: case TYPE.POINTER: case TYPE.COLOR: result[key] = buffer.readInt32LE(offset); offset += 4; break;
        case TYPE.FLOAT: result[key] = buffer.readFloatLE(offset); offset += 4; break;
        case TYPE.UINT64: case TYPE.INT64: result[key] = buffer.readBigUInt64LE(offset).toString(); offset += 8; break;
        case TYPE.WSTRING: {
          let stop = offset;
          while (stop + 1 < end && (buffer[stop] || buffer[stop + 1])) stop += 2;
          result[key] = buffer.toString('utf16le', offset, stop);
          offset = stop + 2;
          break;
        }
        default: throw new Error(`Unknown appinfo value type ${type}`);
      }
    }
    return result;
  };
  return parseObject();
}

/** Pick the Windows launch entries out of an app's config section. */
function windowsLaunchEntries(app) {
  const launch = app?.appinfo?.config?.launch;
  if (!launch || typeof launch !== 'object') return [];
  return Object.keys(launch)
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => launch[key])
    .filter((entry) => entry && typeof entry.executable === 'string' && /\.exe$/i.test(entry.executable))
    .filter((entry) => {
      const os = String(entry.config?.oslist || '').toLowerCase();
      return !os || os.includes('windows');
    })
    .filter((entry) => !/^(server|editor|vr|safemode)$/i.test(String(entry.type || '')))
    .map((entry) => ({ executable: entry.executable.replace(/\//g, '\\'), type: String(entry.type || 'default').toLowerCase(), description: entry.description || '' }))
    // Steam's normal "Play" entry first.
    .sort((a, b) => (b.type === 'default' || b.type === 'none') - (a.type === 'default' || a.type === 'none'));
}

/**
 * @param {Buffer} buffer contents of appinfo.vdf
 * @param {Set<string>} [wanted] app ids to keep (all if omitted)
 * @returns {Map<string, Array<{executable: string, type: string, description: string}>>}
 */
function parseAppInfo(buffer, wanted) {
  const magic = buffer.readUInt32LE(0);
  if (![MAGIC_V27, MAGIC_V28, MAGIC_V29].includes(magic)) throw new Error('Unsupported appinfo.vdf format');
  let offset = 8;
  let keyTable = null;
  if (magic === MAGIC_V29) {
    const tableOffset = Number(buffer.readBigInt64LE(8));
    offset = 16;
    const count = buffer.readUInt32LE(tableOffset);
    keyTable = [];
    let cursor = tableOffset + 4;
    for (let index = 0; index < count; index += 1) {
      const { value, next } = readCString(buffer, cursor);
      keyTable.push(value);
      cursor = next;
    }
  }
  const headerSize = magic === MAGIC_V27 ? 40 : 60; // after appid+size
  const result = new Map();
  while (offset + 8 <= buffer.length) {
    const appId = buffer.readUInt32LE(offset);
    if (appId === 0) break;
    const size = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8 + headerSize;
    const dataEnd = offset + 8 + size;
    if (!wanted || wanted.has(String(appId))) {
      try {
        const app = parseBinaryKeyValues(buffer, dataStart, dataEnd, keyTable);
        result.set(String(appId), windowsLaunchEntries(app));
      } catch {
        result.set(String(appId), []);
      }
    }
    offset = dataEnd;
  }
  return result;
}

async function readSteamLaunchEntries(steamRoot, wanted) {
  try {
    return parseAppInfo(await fs.readFile(path.join(steamRoot, 'appcache', 'appinfo.vdf')), wanted);
  } catch {
    return new Map();
  }
}

module.exports = { parseAppInfo, readSteamLaunchEntries, parseBinaryKeyValues };
