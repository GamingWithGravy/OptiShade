'use strict';

// Is the game running? Uses Windows' built-in tasklist (read-only).

const { execFile } = require('node:child_process');
const path = require('node:path');

const TASKLIST = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe');

// A process that has ended but that something still holds on to (a driver, an overlay) stays in Windows' list with
// next to no memory, and Task Manager doesn't show it among the apps. A game that runs never has this little.
const ENDED_BELOW_KB = 4096;

/** The processes of that name in tasklist's answer: [{pid, kb, ended}]. Memory's unit and separators follow Windows' language. */
function readProcessList(text, image) {
  const found = [];
  for (const line of String(text).split(/\r?\n/)) {
    const cells = [...line.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
    if (cells.length < 5 || cells[0].toLowerCase() !== image.toLowerCase()) continue;
    const digits = cells.at(-1).replace(/\D/g, '');
    const kb = digits ? Number(digits) : null;
    found.push({ pid: Number(cells[1]) || null, kb, ended: kb !== null && kb < ENDED_BELOW_KB });
  }
  return found;
}

function gameProcesses(exePath, run = execFile) {
  const image = path.basename(String(exePath || ''));
  if (!/\.exe$/i.test(image)) return Promise.resolve([]);
  return new Promise((resolve) => {
    run(TASKLIST, ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10_000 }, (error, stdout) => {
      resolve(error ? [] : readProcessList(stdout, image));
    });
  });
}

/** The programs running now (their file names, lower case), from one look at tasklist. Ended ones are left out. */
function runningImages(run = execFile) {
  return new Promise((resolve) => {
    run(TASKLIST, ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      const names = new Set();
      if (!error) {
        for (const line of String(stdout).split(/\r?\n/)) {
          const cells = [...line.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
          if (cells.length < 5) continue;
          const digits = cells.at(-1).replace(/\D/g, '');
          if (digits && Number(digits) < ENDED_BELOW_KB) continue;
          names.add(cells[0].toLowerCase());
        }
      }
      resolve(names);
    });
  });
}

async function isGameRunning(exePath) {
  return (await gameProcesses(exePath)).some((item) => !item.ended);
}

module.exports = { gameProcesses, isGameRunning, readProcessList, runningImages };
