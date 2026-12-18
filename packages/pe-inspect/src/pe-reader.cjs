'use strict';

// Reads the headers and import tables of a Windows PE file (EXE or DLL)
// without loading or executing it. Only the byte ranges that are needed are
// read, so very large game executables are cheap to inspect.

const fs = require('node:fs/promises');
const { t } = require('@optishade/i18n');

const MACHINE = Object.freeze({
  0x014c: 'x86',
  0x8664: 'x64',
  0xaa64: 'arm64',
});

const DIR_IMPORT = 1;
const DIR_DELAY_IMPORT = 13;
const MAX_IMPORT_DESCRIPTORS = 4096;
const MAX_NAME_LENGTH = 260;

class PeFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PeFormatError';
  }
}

async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

function rvaToOffset(sections, rva) {
  for (const section of sections) {
    const size = Math.max(section.virtualSize, section.rawSize);
    if (rva >= section.virtualAddress && rva < section.virtualAddress + size) {
      const delta = rva - section.virtualAddress;
      if (delta >= section.rawSize) return null; // lives in uninitialised data
      return section.rawPointer + delta;
    }
  }
  return null;
}

async function readCString(handle, sections, rva) {
  const offset = rvaToOffset(sections, rva);
  if (offset === null) return null;
  const bytes = await readAt(handle, offset, MAX_NAME_LENGTH);
  const end = bytes.indexOf(0);
  const text = bytes.subarray(0, end === -1 ? bytes.length : end).toString('latin1');
  return /^[\x20-\x7e]+$/.test(text) ? text : null;
}

async function readImportNames(handle, sections, directory) {
  const names = [];
  if (!directory.rva || !directory.size) return names;
  let offset = rvaToOffset(sections, directory.rva);
  if (offset === null) return names;
  for (let index = 0; index < MAX_IMPORT_DESCRIPTORS; index += 1) {
    const descriptor = await readAt(handle, offset, 20);
    if (descriptor.length < 20 || descriptor.every((byte) => byte === 0)) break;
    const nameRva = descriptor.readUInt32LE(12);
    const name = nameRva ? await readCString(handle, sections, nameRva) : null;
    if (name) names.push(name);
    offset += 20;
  }
  return names;
}

async function readDelayImportNames(handle, sections, directory, imageBase) {
  const names = [];
  if (!directory.rva || !directory.size) return names;
  let offset = rvaToOffset(sections, directory.rva);
  if (offset === null) return names;
  for (let index = 0; index < MAX_IMPORT_DESCRIPTORS; index += 1) {
    const descriptor = await readAt(handle, offset, 32);
    if (descriptor.length < 32 || descriptor.every((byte) => byte === 0)) break;
    const attributes = descriptor.readUInt32LE(0);
    let nameRef = descriptor.readUInt32LE(4);
    // Attribute bit 0 clear means the old format that stores VAs instead of RVAs.
    if ((attributes & 1) === 0 && nameRef >= imageBase) nameRef -= imageBase;
    const name = nameRef ? await readCString(handle, sections, nameRef) : null;
    if (name) names.push(name);
    offset += 32;
  }
  return names;
}

/**
 * Inspect a PE file.
 * @param {string} filePath
 * @returns {Promise<{machine: string, bitness: 32|64|null, isDll: boolean, imports: string[], delayImports: string[]}>}
 */
async function readPeFile(filePath) {
  const handle = await fs.open(filePath, 'r');
  try {
    const dos = await readAt(handle, 0, 64);
    if (dos.length < 64 || dos.readUInt16LE(0) !== 0x5a4d) throw new PeFormatError(t("That file isn't a Windows program."));
    const peOffset = dos.readUInt32LE(0x3c);
    const coff = await readAt(handle, peOffset, 24);
    if (coff.length < 24 || coff.readUInt32LE(0) !== 0x00004550) throw new PeFormatError(t("That file isn't a working Windows program."));

    const machineCode = coff.readUInt16LE(4);
    const sectionCount = coff.readUInt16LE(6);
    const optionalSize = coff.readUInt16LE(20);
    const characteristics = coff.readUInt16LE(22);
    const optional = await readAt(handle, peOffset + 24, optionalSize);
    if (optional.length < 2) throw new PeFormatError(t('That program file looks damaged or incomplete.'));

    const magic = optional.readUInt16LE(0);
    const isPe32Plus = magic === 0x20b;
    if (!isPe32Plus && magic !== 0x10b) throw new PeFormatError(t("OptiShade can't read that program file."));
    const imageBase = isPe32Plus ? Number(optional.readBigUInt64LE(24)) : optional.readUInt32LE(28);
    const countOffset = isPe32Plus ? 108 : 92;
    const dirOffset = isPe32Plus ? 112 : 96;
    const dirCount = optional.length >= countOffset + 4 ? optional.readUInt32LE(countOffset) : 0;
    const directory = (index) => {
      const at = dirOffset + index * 8;
      if (index >= dirCount || optional.length < at + 8) return { rva: 0, size: 0 };
      return { rva: optional.readUInt32LE(at), size: optional.readUInt32LE(at + 4) };
    };

    const sectionTable = await readAt(handle, peOffset + 24 + optionalSize, sectionCount * 40);
    const sections = [];
    for (let index = 0; index < sectionCount && (index + 1) * 40 <= sectionTable.length; index += 1) {
      const base = index * 40;
      sections.push({
        virtualSize: sectionTable.readUInt32LE(base + 8),
        virtualAddress: sectionTable.readUInt32LE(base + 12),
        rawSize: sectionTable.readUInt32LE(base + 16),
        rawPointer: sectionTable.readUInt32LE(base + 20),
      });
    }

    const machine = MACHINE[machineCode] || `unknown-0x${machineCode.toString(16)}`;
    return {
      machine,
      bitness: machine === 'x86' ? 32 : (machine === 'x64' || machine === 'arm64') ? 64 : null,
      isDll: (characteristics & 0x2000) !== 0,
      imports: await readImportNames(handle, sections, directory(DIR_IMPORT)),
      delayImports: await readDelayImportNames(handle, sections, directory(DIR_DELAY_IMPORT), imageBase),
    };
  } finally {
    await handle.close();
  }
}

module.exports = { readPeFile, PeFormatError };
