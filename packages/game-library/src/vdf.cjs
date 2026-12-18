'use strict';

// Minimal parser for Valve's text KeyValues format (libraryfolders.vdf and
// appmanifest_*.acf). Keys are lower-cased so lookups don't depend on case.

function tokenize(text) {
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      let value = '';
      index += 1;
      while (index < text.length && text[index] !== '"') {
        if (text[index] === '\\' && index + 1 < text.length) {
          const next = text[index + 1];
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          index += 2;
        } else {
          value += text[index];
          index += 1;
        }
      }
      tokens.push({ type: 'string', value });
      index += 1;
    } else if (char === '{' || char === '}') {
      tokens.push({ type: char });
      index += 1;
    } else if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
    } else {
      index += 1;
    }
  }
  return tokens;
}

function parseVdf(text) {
  const tokens = tokenize(String(text));
  let position = 0;
  function parseObject() {
    const result = {};
    while (position < tokens.length) {
      const token = tokens[position];
      if (token.type === '}') {
        position += 1;
        return result;
      }
      if (token.type !== 'string') {
        position += 1;
        continue;
      }
      const key = token.value.toLowerCase();
      position += 1;
      const next = tokens[position];
      if (!next) break;
      if (next.type === '{') {
        position += 1;
        result[key] = parseObject();
      } else if (next.type === 'string') {
        result[key] = next.value;
        position += 1;
      }
    }
    return result;
  }
  return parseObject();
}

module.exports = { parseVdf };
