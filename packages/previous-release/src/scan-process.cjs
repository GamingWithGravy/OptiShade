'use strict';

// Setup's look for an older OptiShade, in a process of its own. The older release recorded every game it was put in,
// and a record can point at a drive that's gone or asleep (a network share, an unplugged disk). Reading such a folder
// can hang the few threads Node does all its file work on, and in Setup's own process that would stop every other
// file read too. Here, a hang only stops this process, which Setup ends when it runs out of time.

const { createPreviousRelease } = require('./index.cjs');

process.parentPort.once('message', async ({ data }) => {
  const send = (message) => process.parentPort.postMessage(message);
  try {
    const older = createPreviousRelease({
      localAppData: data.localAppData,
      desktopDir: data.desktopDir,
      startMenuDir: data.startMenuDir,
      root: data.root,
      shell: null,
    });
    await older.recover().catch(() => {});
    const found = await older.find({ onGame: (name) => send({ type: 'game', name }) });
    send({ type: 'done', found: JSON.parse(JSON.stringify(found)) });
  } catch (error) {
    send({ type: 'failed', error: String(error?.message || error) });
  }
});
