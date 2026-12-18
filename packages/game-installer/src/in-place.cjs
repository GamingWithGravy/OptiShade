'use strict';

// What a game already has. A component removed from the library on this PC stays in the games that use it, so changing
// something else in one of them doesn't need it downloaded again, and it isn't lost when it can't be.

/**
 * The roles whose files are all in the game already, exactly as they should be.
 * @param {{path: string, role: string, carried?: boolean}[]} files
 * @param {{path: string, action: string}[]} actions from the installer's preview
 * @returns {Set<string>}
 */
function rolesInPlace(files, actions) {
  const kept = new Set(actions.filter((item) => item.action === 'keep').map((item) => item.path.toLowerCase()));
  const out = new Set();
  const not = new Set();
  for (const file of files) (kept.has(file.path.toLowerCase()) && !file.carried ? out : not).add(file.role);
  for (const role of not) out.delete(role);
  return out;
}

/**
 * The download, or the game's own checked copy: when it is the newest one and nothing is downloaded, or when the
 * download can't be had now.
 * @param {{fetch: () => Promise<{path: string, version: string}>, downloaded: boolean, copy: null|{path: string, version: string}, newest: string|null}} input
 */
async function fetchedOrInGame({ fetch, downloaded, copy, newest }) {
  if (copy && !downloaded && copy.version === newest) return copy;
  try {
    return await fetch();
  } catch (error) {
    if (copy) return copy;
    throw error;
  }
}

module.exports = { rolesInPlace, fetchedOrInGame };
