'use strict';

// The neural rendering model (nvngx_dlssnr.dll) for the detected GPU generation (components/neural-model/component.json).
// RTX 50: NVIDIA's signed file, which comes with OptiShade. RTX 20 to 40: the adapted one, downloaded on the user's PC
// from its pinned GitHub release: the archive is checked against its pinned hash, the model is taken out with Windows'
// own tar and checked against its own hash, and the archive is deleted. One copy is kept for every game.

const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const winTar = require('@optishade/win-tar');
const { downloadTo, hashFile } = require('./nvidia-runtime.cjs');

const manifest = require('../../../components/neural-model/component.json');
const { t } = require('@optishade/i18n');
const ALLOWED = manifest.models.filter((model) => model.archive).map((model) => model.archive.url.slice(0, model.archive.url.indexOf('/releases/download/') + '/releases/download/'.length));

/** The model for an RTX series (20, 30, 40, 50), or null for cards that can't run it. */
function modelFor(series) {
  return manifest.models.find((model) => model.families.includes(Number(series))) || null;
}

const folderFor = (fetchedRuntimesDir, model) => path.join(fetchedRuntimesDir, 'neural-model', model.id);
const fetchedPath = (fetchedRuntimesDir, model) => path.join(folderFor(fetchedRuntimesDir, model), 'nvngx_dlssnr.dll');

// Where a model that comes with OptiShade is: the installed app's runtimes folder, or the project's own copy.
const bundledDirs = [path.join(__dirname, '..', '..', '..', 'bundled', 'neural-model')];
function setBundledModels(dir) {
  if (dir && !bundledDirs.includes(dir)) bundledDirs.unshift(dir);
}

/** The model's file: the one that comes with OptiShade when it's there, else the downloaded one. */
function modelPath(fetchedRuntimesDir, model) {
  if (model.bundled) {
    for (const dir of bundledDirs) {
      const file = path.join(dir, model.id, 'nvngx_dlssnr.dll');
      if (fsSync.statSync(file, { throwIfNoEntry: false })?.size === model.bytes) return file;
    }
  }
  return fetchedPath(fetchedRuntimesDir, model);
}

/** Is this model already here and unchanged? */
async function hasNeuralModel(fetchedRuntimesDir, model) {
  return (await hashFile(modelPath(fetchedRuntimesDir, model))) === model.sha256;
}

/**
 * Makes the model available, downloading only when it's missing.
 * @param {{fetchedRuntimesDir: string, model: object, fetchImpl?: Function, onStep?: Function, tarPath?: string}} options
 */
async function ensureNeuralModel({ fetchedRuntimesDir, model, fetchImpl = globalThis.fetch, onStep = null, tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') }) {
  const target = modelPath(fetchedRuntimesDir, model);
  if (await hasNeuralModel(fetchedRuntimesDir, model)) {
    onStep?.('neural', 'done', target === fetchedPath(fetchedRuntimesDir, model) ? t('{model}, already downloaded and checked', { model: model.label }) : t('{model}, from OptiShade, checked', { model: model.label }));
    return { path: target, model };
  }
  if (!model.archive) throw new Error(t("The neural rendering model ({model}) isn't in this copy of OptiShade. Install the full package, or add your own {file} on the Components page.", { model: model.label, file: 'nvngx_dlssnr.dll' }));
  const dir = folderFor(fetchedRuntimesDir, model);
  const zip = path.join(dir, 'download.zip');
  const work = path.join(dir, 'unpack');
  const mb = (value) => `${Math.round(value / (1024 * 1024))} MB`;
  try {
    await downloadTo(model.archive.url, zip, model.archive, fetchImpl,
      (got) => onStep?.('neural', 'running', t('{done} of {total} from a GitHub release', { done: mb(got), total: mb(model.archive.bytes) })), ALLOWED);
    await fs.rm(work, { recursive: true, force: true });
    await fs.mkdir(work, { recursive: true });
    try {
      winTar.unpack({ zip, into: work, entries: [model.entry], tarPath });
    } catch {
      throw new Error(t("the model couldn't be taken out of the download"));
    }
    const from = path.join(work, ...model.entry.split('/'));
    if ((await hashFile(from)) !== model.sha256) throw new Error(t("the model in the download doesn't match the checked file"));
    await fs.rename(from, target);
  } catch (error) {
    throw new Error(t("Couldn't set up the neural rendering model: {reason}. Check your internet connection and try again.", { reason: error.name === 'AbortError' ? t('the download took too long') : error.message }));
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    await fs.rm(zip, { force: true }).catch(() => {});
  }
  onStep?.('neural', 'done', t('{model}, from a GitHub release, checked', { model: model.label }));
  return { path: target, model };
}

module.exports = { setBundledModels, modelFor, ensureNeuralModel, hasNeuralModel, neuralModelPath: modelPath, NEURAL_MODELS: manifest.models };
