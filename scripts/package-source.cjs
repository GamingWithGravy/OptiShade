'use strict';

// The complete source of the copyleft runtime (Fusion Engine's upscaling runtime, GPL-3.0) as it is built, for handing
// out with a release: the pinned upstream source with OptiShade's patches applied, the patches, the build script and the
// pins. Kept on this PC; nothing is uploaded.
//
//   node scripts/package-source.cjs

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { checkFolder } = require('./check-unannounced.cjs');

const projectRoot = path.resolve(__dirname, '..');
const cleanupRoot = path.join(projectRoot, 'delete when work is complete');
const { version } = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
const id = 'upscaling-runtime';
const source = path.join(cleanupRoot, 'component-sources', id);
const stage = path.join(cleanupRoot, 'build-temp', 'source-package');
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const name = `OptiShade-${version}-fusion-engine-source`;
const out = path.join(cleanupRoot, 'source-packages', `${name}.tar.gz`);

// Every patch has to be in the tree, or the archive wouldn't be what was built.
const patches = fs.readdirSync(path.join(projectRoot, 'components', id, 'patches')).filter((file) => file.endsWith('.patch')).sort();
for (const patch of [...patches].reverse().slice(0, 1)) {
  const check = spawnSync('git', ['apply', '--check', '--reverse', '--ignore-whitespace', path.join(projectRoot, 'components', id, 'patches', patch)], { cwd: source, encoding: 'utf8' });
  if (check.status !== 0) throw new Error(`The source doesn't have ${patch} applied. Run scripts/build-runtimes.cjs ${id} first.\n${check.stderr}`);
}

fs.rmSync(stage, { recursive: true, force: true });
const top = path.join(stage, name);
fs.mkdirSync(path.join(top, 'optishade', 'scripts'), { recursive: true });
fs.cpSync(path.join(projectRoot, 'components', id), path.join(top, 'optishade', 'components', id), { recursive: true });
for (const script of ['build-runtimes.cjs', 'fetch-component-sources.cjs']) fs.copyFileSync(path.join(projectRoot, 'scripts', script), path.join(top, 'optishade', 'scripts', script));
const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, 'components', id, 'component.json'), 'utf8'));
fs.writeFileSync(path.join(top, 'README.txt'), [
  `OptiShade ${version}: complete source of its upscaling runtime (OptiShadeFusion.dll)`,
  '',
  `Licence: ${manifest.upstream.licence} (source/LICENSE). Based on ${manifest.upstream.project}, commit ${manifest.upstream.commit}.`,
  '',
  'source/                 the source as it is built, OptiShade\'s changes included',
  'optishade/components/   the pin, the licence notices and every OptiShade change as a separate patch',
  'optishade/scripts/      the build script',
  '',
  'To build: Visual Studio 2022 Build Tools (C++), then',
  '  MSBuild source\\OptiScaler\\OptiScaler.vcxproj /p:Configuration=Release /p:Platform=x64 /p:SolutionDir=<source folder>\\',
  '    /p:PreBuildEventUseInBuild=false /p:PostBuildEventUseInBuild=false',
  'scripts/build-runtimes.cjs does the same from the pinned upstream commit and the patches.',
  '',
].join('\r\n'));

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });
const named = [...checkFolder(stage), ...checkFolder(path.join(source, 'OptiScaler', 'misc'))];
if (named.length) throw new Error(`Not packaged: a name that isn't announced is in ${named.slice(0, 5).join(', ')}`);
// A junction puts the source under its name without copying it.
fs.symlinkSync(source, path.join(top, 'source'), 'junction');
const made = spawnSync(tar, ['-c', '-z', '-L', '-f', out, '--exclude', '.git', '--exclude', '*/x64/Release', '--exclude', '*/x64/Debug', '--exclude', '*.obj', '--exclude', '*.pdb', '--exclude', '*.ipch', '-C', stage, name], { encoding: 'utf8', windowsHide: true });
fs.rmSync(stage, { recursive: true, force: true });
if (made.status !== 0) throw new Error(`The archive couldn't be made: ${made.stderr}`);
const list = spawnSync(tar, ['-t', '-f', out], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout.split(/\r?\n/);
for (const need of [`${name}/source/LICENSE`, `${name}/source/OptiScaler/OptiScaler.vcxproj`, `${name}/source/OptiScaler/menu/optishade_menu_host.cpp`, `${name}/optishade/components/${id}/patches/${patches.at(-1)}`]) {
  if (!list.includes(need)) throw new Error(`Missing in the archive: ${need}`);
}
console.log(`${out}\n${list.length} entries, ${(fs.statSync(out).size / 1048576).toFixed(0)} MB`);
