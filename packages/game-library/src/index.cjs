'use strict';

const { createGameLibrary, gameIdFor } = require('./library.cjs');
const { resolveExecutable, findKnownGame } = require('./exe-resolver.cjs');
const { findSteamGames } = require('./stores/steam.cjs');
const { findXboxGames } = require('./stores/xbox.cjs');
const { findEpicGames } = require('./stores/epic.cjs');
const { findGogGames } = require('./stores/gog.cjs');
const { findLaminarGames } = require('./stores/laminar.cjs');
const { parseVdf } = require('./vdf.cjs');
const { findArt } = require('./art.cjs');
const { playTarget, publisherId } = require('./play.cjs');

module.exports = {
  createGameLibrary,
  gameIdFor,
  resolveExecutable,
  findKnownGame,
  findSteamGames,
  findXboxGames,
  findEpicGames,
  findGogGames,
  findLaminarGames,
  parseVdf,
  findArt,
  playTarget,
  publisherId,
};
