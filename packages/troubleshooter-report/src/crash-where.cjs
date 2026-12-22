'use strict';
// Where a crash happened, from its minidump: the exception and the module it fell in (name, build stamp, offset).
// Reads only the dump's own header, exception, module list and the crashed thread's stack, however large the dump is
// (a flight simulator's can be several hundred MB). With that, a report says whose file crashed, and
// recognises a crash a newer OptiShade already fixes, without anyone having to ask the player.

const fs = require('node:fs');

// Marks a text for translation; the report translates it when it uses it.
const N_ = (text) => text;

const STREAM_THREADS = 3;
const STREAM_MODULES = 4;
const STREAM_EXCEPTION = 6;
const MODULE_SIZE = 108;
const THREAD_SIZE = 48;
const MOST_ITEMS = 8192;
const MOST_STACK = 16 * 1024 * 1024;
// A return address this often on one stack is two functions calling each other without end.
const LOOP_TIMES = 200;

// Crashes in OptiShade's own files that a later release fixes: the file, its build stamp in that release, the offsets.
// A stamp is one exact build, so a match is that build's crash at that place, never a guess.
const FIXED = [
  { module: 'OptiShadeEffects64.dll', stamp: 0x6b2189de, offsets: [0x125dde, 0x125c9e], release: '1.0.148', fixedIn: '1.0.149', what: N_("clearing a picture with a handle Image Effects didn't make (Microsoft Flight Simulator 2020 as DLSS started)") },
  { module: 'OptiShade.addon64', stamp: 0x6b294f1c, offsets: [0x8f468], release: '1.0.149', fixedIn: '1.0.150', what: N_('the menu using Image Effects after the game had replaced them (turning frame generation on or off)') },
  // Known by what fills the stack: the place it finally fell in is anywhere (KERNELBASE.dll in the one seen).
  { module: 'OptiShadeEffects64.dll', stamp: 0x6b281301, loop: 0x21eb29, release: '1.0.149', fixedIn: '1.0.150', what: N_('Image Effects and Fusion Engine passing a controller read back and forth without end (an add-on that reads controllers itself, such as ChasePlane)') },
  // Fusion Engine is in the loader's place, whatever its name there. Its hook for Streamline was placed on itself.
  { module: null, stamp: 0x6b2951f0, loop: 0x1799c5, release: '1.0.149', fixedIn: '1.0.150', what: N_('Fusion Engine calling itself without end while NVIDIA Streamline started (two parts of the game loading at once)') },
  { module: null, stamp: 0x6b2a9ac7, loop: 0x17bad5, release: '1.0.150 (first test builds)', fixedIn: '1.0.150', what: N_('Fusion Engine calling itself without end while NVIDIA Streamline started (two parts of the game loading at once)') },
];

/**
 * Reads a minidump: { code, address, module: { name, path, stamp, size, offset } | null, loops: { module, stamp, offset, times }[] }
 * or null. loops: the return addresses that fill the crashed thread's stack, when it ran out of room.
 */
function parseDump(buffer) {
  return Buffer.isBuffer(buffer) ? parse((at, size) => buffer.subarray(at, at + size), buffer.length) : null;
}

function parse(read, length) {
  const part = (at, size) => {
    if (at < 0 || size < 0 || at + size > length) return null;
    const bytes = read(at, size);
    return bytes && bytes.length === size ? bytes : null;
  };
  const header = part(0, 32);
  if (!header || header.toString('latin1', 0, 4) !== 'MDMP') return null;
  const count = header.readUInt32LE(8);
  const directory = count <= MOST_ITEMS ? part(header.readUInt32LE(12), count * 12) : null;
  if (!directory) return null;
  const streams = {};
  for (let i = 0; i < count; i += 1) streams[directory.readUInt32LE(i * 12)] = { size: directory.readUInt32LE(i * 12 + 4), rva: directory.readUInt32LE(i * 12 + 8) };
  // A list stream: how many, then that many items of one size.
  const list = (stream, itemSize) => {
    const items = stream && part(stream.rva, 4)?.readUInt32LE(0);
    const bytes = items && items <= MOST_ITEMS ? part(stream.rva + 4, items * itemSize) : null;
    return bytes ? Array.from({ length: items }, (_, i) => bytes.subarray(i * itemSize, (i + 1) * itemSize)) : [];
  };
  const text = (rva) => {
    const bytes = part(rva, 4)?.readUInt32LE(0);
    return bytes && bytes <= 65536 ? part(rva + 4, bytes)?.toString('utf16le') || '' : '';
  };

  const exception = streams[STREAM_EXCEPTION] && part(streams[STREAM_EXCEPTION].rva, 32);
  if (!exception) return null;
  const address = exception.readBigUInt64LE(24);
  const modules = list(streams[STREAM_MODULES], MODULE_SIZE).map((item) => ({ base: item.readBigUInt64LE(0), size: item.readUInt32LE(8), stamp: item.readUInt32LE(16), name: item.readUInt32LE(20) }));
  const placeOf = (at) => {
    const item = modules.find((one) => at >= one.base && at < one.base + BigInt(one.size));
    if (!item) return null;
    const file = text(item.name);
    return { name: file.split(/[\\/]/).pop(), path: file, stamp: item.stamp, size: item.size, offset: Number(at - item.base) };
  };

  const thread = list(streams[STREAM_THREADS], THREAD_SIZE).find((item) => item.readUInt32LE(0) === exception.readUInt32LE(0));
  const stackSize = thread ? thread.readUInt32LE(32) : 0;
  const stack = stackSize && stackSize <= MOST_STACK ? part(thread.readUInt32LE(36), stackSize) : null;
  const seen = new Map();
  // Every four bytes: in a report the text before the stack can have changed length, which moves it by that much.
  for (let at = 0; stack && at + 8 <= stack.length; at += 4) {
    const value = stack.readBigUInt64LE(at);
    if (value > 0xffffn) seen.set(value, (seen.get(value) || 0) + 1);
  }
  const loops = [...seen].filter(([, times]) => times >= LOOP_TIMES)
    .map(([value, times]) => ({ place: placeOf(value), times })).filter((item) => item.place)
    .map(({ place, times }) => ({ module: place.name, stamp: place.stamp, offset: place.offset, times }));

  return { code: exception.readUInt32LE(8), address: `0x${address.toString(16)}`, module: placeOf(address), loops };
}

/** The crash a later release fixes, for a parsed dump, or null. */
function knownFix(where) {
  if (!where) return null;
  const isBuild = (item, name, stamp) => (!item.module || item.module.toLowerCase() === String(name).toLowerCase()) && item.stamp === stamp;
  return FIXED.find((item) => (item.loop
    ? (where.loops || []).some((one) => isBuild(item, one.module, one.stamp) && one.offset === item.loop)
    : where.module && isBuild(item, where.module.name, where.module.stamp) && item.offsets.includes(where.module.offset))) || null;
}

/**
 * Whose file the crash was in: 'optishade', 'nvidia', 'game', 'windows' or 'other'. The loader OptiShade puts beside
 * the game (Fusion Engine as dxgi.dll, for example) has a Windows name, so it's told apart by its folder.
 * @param {{exeName?: string, exeDir?: string, loader?: string}} [game]
 */
function ownerOf(where, game = {}) {
  const module = where?.module;
  const name = (module?.name || '').toLowerCase();
  if (!name) return 'other';
  const folder = module.path.slice(0, -module.name.length).replace(/[\\/]+$/, '').toLowerCase();
  const exeDir = String(game.exeDir || '').replace(/[\\/]+$/, '').toLowerCase();
  // Xbox games run from Windows' own folder for them (WindowsApps), not from the one OptiShade installed in.
  const fromStore = /^[a-z]:\\program files\\windowsapps\\/.test(folder);
  if (exeDir && (folder === exeDir || fromStore) && game.loader && name === game.loader.toLowerCase()) return 'optishade';
  if (fromStore && /\\optishade(\\|$)/.test(folder)) return 'optishade';
  if (exeDir && (folder === `${exeDir}\\optishade` || folder.startsWith(`${exeDir}\\optishade\\`))) return 'optishade';
  if (/^optishade/.test(name)) return 'optishade';
  if (/^(nv|sl\.)|nvngx|nvapi/.test(name)) return 'nvidia';
  if (game.exeName && name === game.exeName.toLowerCase()) return 'game';
  if (/^(ntdll|kernelbase|kernel32|ucrtbase|d3d12core|d3d12|d3d11|dxgi|user32|win32u|combase|msvcp140|vcruntime140(_1)?)\.dll$/.test(name)) return 'windows';
  return 'other';
}

async function readDump(file) {
  const handle = await fs.promises.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    return parse((at, bytes) => {
      const buffer = Buffer.alloc(bytes);
      return buffer.subarray(0, fs.readSync(handle.fd, buffer, 0, bytes, at));
    }, size);
  } finally {
    await handle.close();
  }
}

module.exports = { parseDump, knownFix, ownerOf, readDump, FIXED };
