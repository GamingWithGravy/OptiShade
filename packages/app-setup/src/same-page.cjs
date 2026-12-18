'use strict';

// Whether a window's address is one of OptiShade's own pages. Compared as files, not as text: Windows can name the
// same folder two ways (C:\Users\SEDATK~1 and C:\Users\Sedat Kaya), and Chromium and Node write a file address
// differently (Node turns ~ into %7E), so a text match refused every request from Setup's own window on such PCs.

const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

function realFile(file) {
  try {
    return fs.realpathSync.native(file).toLowerCase();
  } catch {
    return path.resolve(file).toLowerCase();
  }
}

/** A checker for these page files: (url) => true when url is a file: address of one of them. */
function samePage(...files) {
  const known = new Set(files.map(realFile));
  return (url) => {
    if (typeof url !== 'string' || !url.startsWith('file:')) return false;
    let file;
    try {
      const parsed = new URL(url);
      parsed.hash = '';
      parsed.search = '';
      file = fileURLToPath(parsed.href);
    } catch {
      return false;
    }
    return known.has(realFile(file));
  };
}

module.exports = { samePage };
