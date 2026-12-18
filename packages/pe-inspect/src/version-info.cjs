'use strict';

// Reads string values (ProductName, ProductVersion, ...) from a DLL's
// Windows version resource without loading it. The strings are stored as
// UTF-16: "<Key>\0" padded to 4 bytes, then the value.

const fs = require('node:fs/promises');

const MAX_BYTES = 96 * 1024 * 1024;

function readStringValue(bytes, key) {
  const marker = Buffer.from(`${key}\0`, 'utf16le');
  const at = bytes.lastIndexOf(marker);
  if (at < 0) return null;
  let start = at + marker.length;
  while (start < bytes.length - 1 && bytes[start] === 0 && bytes[start + 1] === 0) start += 2;
  if ((start - at) % 2) start -= 1;
  let end = start;
  while (end < bytes.length - 1 && (bytes[end] || bytes[end + 1])) end += 2;
  const value = bytes.toString('utf16le', start, end).trim();
  return value && value.length < 200 ? value : null;
}

/**
 * @param {string} filePath
 * @returns {Promise<{productName: string|null, productVersion: string|null, fileDescription: string|null}>}
 */
async function readVersionInfo(filePath) {
  try {
    const stat = await fs.stat(filePath);
    if (stat.size > MAX_BYTES) return { productName: null, productVersion: null, fileDescription: null };
    const bytes = await fs.readFile(filePath);
    return {
      productName: readStringValue(bytes, 'ProductName'),
      productVersion: readStringValue(bytes, 'ProductVersion'),
      fileDescription: readStringValue(bytes, 'FileDescription'),
    };
  } catch {
    return { productName: null, productVersion: null, fileDescription: null };
  }
}

module.exports = { readVersionInfo, readStringValue };
