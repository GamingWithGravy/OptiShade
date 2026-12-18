'use strict';

// Builds tiny, valid-looking PE images for tests. They contain headers and
// import tables only — no code.

function buildPe({ machine = 'x64', imports = [], delayImports = [], dll = false, oldDelayFormat = false } = {}) {
  const is64 = machine !== 'x86';
  const machineCode = { x64: 0x8664, arm64: 0xaa64, x86: 0x014c }[machine];
  const optionalSize = is64 ? 240 : 224;
  const peOffset = 0x40;
  const sectionTableOffset = peOffset + 24 + optionalSize;
  const rawPointer = 0x400;
  const sectionRva = 0x1000;
  const sectionSize = 0x1000;
  const imageBase = is64 ? 0x140000000 : 0x400000;

  const buffer = Buffer.alloc(rawPointer + sectionSize);
  buffer.writeUInt16LE(0x5a4d, 0);
  buffer.writeUInt32LE(peOffset, 0x3c);
  buffer.writeUInt32LE(0x00004550, peOffset);
  buffer.writeUInt16LE(machineCode, peOffset + 4);
  buffer.writeUInt16LE(1, peOffset + 6);
  buffer.writeUInt16LE(optionalSize, peOffset + 20);
  buffer.writeUInt16LE(dll ? 0x2022 : 0x0022, peOffset + 22);

  const opt = peOffset + 24;
  buffer.writeUInt16LE(is64 ? 0x20b : 0x10b, opt);
  if (is64) buffer.writeBigUInt64LE(BigInt(imageBase), opt + 24);
  else buffer.writeUInt32LE(imageBase, opt + 28);
  buffer.writeUInt32LE(16, opt + (is64 ? 108 : 92));
  const dirBase = opt + (is64 ? 112 : 96);

  buffer.write('.idata\0\0', sectionTableOffset, 'latin1');
  buffer.writeUInt32LE(sectionSize, sectionTableOffset + 8);
  buffer.writeUInt32LE(sectionRva, sectionTableOffset + 12);
  buffer.writeUInt32LE(sectionSize, sectionTableOffset + 16);
  buffer.writeUInt32LE(rawPointer, sectionTableOffset + 20);

  // Layout inside the section: import descriptors, delay descriptors, names.
  const importTableRva = sectionRva;
  const importTableSize = (imports.length + 1) * 20;
  const delayTableRva = importTableRva + importTableSize;
  const delayTableSize = (delayImports.length + 1) * 32;
  let nameRva = delayTableRva + delayTableSize;
  const at = (rva) => rawPointer + (rva - sectionRva);
  const writeName = (name) => {
    const rva = nameRva;
    buffer.write(`${name}\0`, at(rva), 'latin1');
    nameRva += name.length + 1;
    return rva;
  };

  imports.forEach((name, index) => {
    buffer.writeUInt32LE(writeName(name), at(importTableRva + index * 20) + 12);
  });
  delayImports.forEach((name, index) => {
    const descriptor = at(delayTableRva + index * 32);
    const rva = writeName(name);
    buffer.writeUInt32LE(oldDelayFormat ? 0 : 1, descriptor);
    buffer.writeUInt32LE(oldDelayFormat ? rva + imageBase : rva, descriptor + 4);
  });

  if (imports.length) {
    buffer.writeUInt32LE(importTableRva, dirBase + 1 * 8);
    buffer.writeUInt32LE(importTableSize, dirBase + 1 * 8 + 4);
  }
  if (delayImports.length) {
    buffer.writeUInt32LE(delayTableRva, dirBase + 13 * 8);
    buffer.writeUInt32LE(delayTableSize, dirBase + 13 * 8 + 4);
  }
  return buffer;
}

module.exports = { buildPe };
