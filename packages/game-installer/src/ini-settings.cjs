'use strict';

// The few settings OptiShade needs in a settings file that otherwise belongs to the user.
// An update keeps the user's file and only brings these keys up to date, so a feature
// added in a later install (or removed from it) still reaches games installed earlier.
//
// Each setting is { section, key, update(oldValue) }: update gets the current value
// (null when the key is missing) and returns the new value, or null to remove the key.

function applyIniSettings(text, settings) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  for (const { section, key, update } of settings) {
    const wanted = section.toLowerCase();
    let start = -1;
    let end = lines.length;
    for (let i = 0; i < lines.length; i += 1) {
      const header = /^\s*\[([^\]]*)\]\s*$/.exec(lines[i]);
      if (!header) continue;
      if (start >= 0) { end = i; break; }
      if (header[1].trim().toLowerCase() === wanted) start = i;
    }
    let at = -1;
    let current = null;
    if (start >= 0) {
      for (let i = start + 1; i < end; i += 1) {
        const match = /^\s*([^=;#]+?)\s*=(.*)$/.exec(lines[i]);
        if (match && match[1].toLowerCase() === key.toLowerCase()) { at = i; current = match[2].trim(); break; }
      }
    }
    const next = update(current);
    if (next === current || (next === null && at < 0)) continue;
    if (next === null) { lines.splice(at, 1); continue; }
    if (at >= 0) { lines[at] = `${key}=${next}`; continue; }
    if (start < 0) {
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      lines.push('', `[${section}]`, `${key}=${next}`, '');
      continue;
    }
    lines.splice(start + 1, 0, `${key}=${next}`);
  }
  return lines.join(eol);
}

// A comma-separated list value (search paths, preprocessor definitions): items matching
// `drop` are taken out, then `add` items are put in when missing.
function listUpdate({ add = [], drop = () => false } = {}) {
  return (current) => {
    const items = (current || '').split(',').map((item) => item.trim()).filter(Boolean);
    const kept = items.filter((item) => !drop(item));
    for (const item of add) if (!kept.some((have) => have.toLowerCase() === item.toLowerCase())) kept.push(item);
    const value = kept.join(',');
    if (current === null && !value) return null;
    return value === (current || '') ? current : value;
  };
}

module.exports = { applyIniSettings, listUpdate };
