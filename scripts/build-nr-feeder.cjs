'use strict';

// Builds the neural rendering feeder (components/nr-feeder) from its pinned source:
//   1. checks out the pinned commit in "delete when work is complete/component-sources/nr-feeder";
//   2. puts NVIDIA's NGX SDK (headers and nvsdk_ngx_d.lib) from the DLSS repository commit
//      pinned in components/nvidia-runtime into the source's external/ngx folder;
//   3. compiles with Visual Studio's own tools (found with vswhere, entered with vcvarsall),
//      using the project's own compiler flags;
//   4. stages the add-on and its effect in "delete when work is complete/runtime-builds/nr-feeder".
//
//   node scripts/build-nr-feeder.cjs

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const cleanup = path.join(root, 'delete when work is complete');
const pin = require(path.join(root, 'components', 'nr-feeder', 'component.json'));
const nvidia = require(path.join(root, 'components', 'nvidia-runtime', 'component.json')).upstream;
const source = path.join(cleanup, 'component-sources', 'nr-feeder');
const out = path.join(cleanup, 'runtime-builds', 'nr-feeder');
const ADDON = 'OptiShadeNeuralFeed.addon64';

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${(result.stdout || '').slice(-3000)}\n${result.stderr || ''}`);
  return (result.stdout || '').trim();
};
const git = (args) => run('git', ['-c', 'core.autocrlf=false', ...args], { cwd: source });

// 1. Source at the pin.
if (!fs.existsSync(path.join(source, '.git'))) run('git', ['clone', '--filter=blob:none', '--no-checkout', pin.upstream.repository, source]);
git(['fetch', '--filter=blob:none', 'origin', pin.upstream.commit]);
git(['-c', 'advice.detachedHead=false', 'checkout', '--force', pin.upstream.commit]);
if (git(['rev-parse', 'HEAD']) !== pin.upstream.commit) throw new Error('nr-feeder commit does not match the pin');
console.log(`[nr-feeder] ${pin.upstream.commit}`);
// OptiShade's changes, each one patch in components/nr-feeder/patches, in name order.
const patchDir = path.join(root, 'components', 'nr-feeder', 'patches');
for (const name of (fs.existsSync(patchDir) ? fs.readdirSync(patchDir) : []).filter((item) => item.endsWith('.patch')).sort()) {
  git(['apply', '--whitespace=nowarn', path.join(patchDir, name)]);
  console.log(`  applied ${name}`);
}

// 2. NGX SDK from NVIDIA's DLSS repository at the pinned commit.
async function ngx() {
  // Every header in the SDK's include folder (the helpers include each other).
  const files = ['nvsdk_ngx.h', 'nvsdk_ngx_defs.h', 'nvsdk_ngx_defs_dlssd.h', 'nvsdk_ngx_defs_dlssg.h', 'nvsdk_ngx_defs_vk.h', 'nvsdk_ngx_helpers.h', 'nvsdk_ngx_helpers_cuda.h', 'nvsdk_ngx_helpers_d3d.h', 'nvsdk_ngx_helpers_dlssd.h', 'nvsdk_ngx_helpers_dlssd_cuda.h', 'nvsdk_ngx_helpers_dlssd_d3d.h', 'nvsdk_ngx_helpers_dlssd_vk.h', 'nvsdk_ngx_helpers_dlssg.h', 'nvsdk_ngx_helpers_dlssg_d3d.h', 'nvsdk_ngx_helpers_dlssg_vk.h', 'nvsdk_ngx_helpers_vk.h', 'nvsdk_ngx_loader.h', 'nvsdk_ngx_params.h', 'nvsdk_ngx_params_dlssd.h', 'nvsdk_ngx_params_dlssg.h', 'nvsdk_ngx_standalone_common.h', 'nvsdk_ngx_standalone_cuda.h', 'nvsdk_ngx_vk.h'];
  const base = `https://raw.githubusercontent.com/NVIDIA/DLSS/${nvidia.commit}/`;
  const target = path.join(source, 'external', 'ngx');
  fs.mkdirSync(path.join(target, 'libs'), { recursive: true });
  const items = [...files.map((name) => [`include/${name}`, path.join(target, name)]), ['lib/Windows_x86_64/x64/nvsdk_ngx_d.lib', path.join(target, 'libs', 'nvsdk_ngx_d.lib')]];
  for (const [remote, local] of items) {
    if (fs.existsSync(local)) continue;
    const response = await fetch(base + remote, { headers: { 'User-Agent': 'optishade-build' } });
    if (!response.ok) throw new Error(`NGX SDK ${remote}: ${response.status}`);
    fs.writeFileSync(local, Buffer.from(await response.arrayBuffer()));
  }
  console.log(`[nr-feeder] NGX SDK from NVIDIA DLSS ${nvidia.tag}`);
}

// 3. Visual Studio's x64 tools, then the project's own compile line.
function vcvarsall() {
  const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const install = run(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath']).split(/\r?\n/)[0];
  const file = path.join(install, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat');
  if (!fs.existsSync(file)) throw new Error('Visual Studio C++ tools not found');
  return file;
}

function compile() {
  const build = path.join(source, 'build');
  fs.mkdirSync(build, { recursive: true });
  const buildId = git(['rev-parse', '--short', 'HEAD']);
  const cl = [
    'cl /nologo /LD /EHsc /O2 /MD /W3 /std:c++20', `/DFEED_BUILD_ID=\\"${buildId}\\"`,
    '/Iexternal\\reshade\\include /Iexternal\\ngx /Iexternal\\vulkan /Iexternal\\imgui /Iexternal\\minhook\\include',
    '/Fobuild\\ /Fdbuild\\ src\\dlss5-feed.cpp external\\minhook\\src\\buffer.c external\\minhook\\src\\hook.c external\\minhook\\src\\trampoline.c external\\minhook\\src\\hde\\hde64.c',
    `/link /OUT:build\\${ADDON} /IMPLIB:build\\dlss5-feed.lib build\\version.res external\\ngx\\libs\\nvsdk_ngx_d.lib version.lib kernel32.lib user32.lib advapi32.lib ole32.lib`,
  ].join(' ');
  const script = path.join(build, 'optishade-build.cmd');
  fs.writeFileSync(script, [`@call "${vcvarsall()}" x64 >nul || exit /b 1`, 'rc /nologo /fo build\\version.res src\\version.rc || exit /b 1', `${cl} || exit /b 1`, ''].join('\r\n'));
  // vcvarsall looks for vswhere on PATH: give it Visual Studio's installer folder.
  const installer = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer');
  run(process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe', ['/d', '/c', script], { cwd: source, env: { ...process.env, PATH: `${installer};${process.env.PATH}` } });
  return path.join(build, ADDON);
}

// Khronos Vulkan headers (only headers: vulkan-1.dll is loaded at run time), at the pinned release.
function vulkanHeaders() {
  const vk = pin.buildInputs.vulkanHeaders;
  const dir = path.join(cleanup, 'component-sources', 'vulkan-headers');
  const vgit = (args) => run('git', ['-c', 'core.autocrlf=false', ...args], { cwd: dir });
  if (!fs.existsSync(path.join(dir, '.git'))) run('git', ['clone', '--filter=blob:none', '--no-checkout', vk.repository, dir]);
  vgit(['fetch', '--filter=blob:none', 'origin', vk.commit]);
  vgit(['-c', 'advice.detachedHead=false', 'checkout', '--force', vk.commit]);
  if (vgit(['rev-parse', 'HEAD']) !== vk.commit) throw new Error('Vulkan-Headers commit does not match the pin');
  for (const sub of ['vulkan', 'vk_video']) {
    const to = path.join(source, 'external', 'vulkan', sub);
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(path.join(dir, 'include', sub))) {
      if (name.endsWith('.h')) fs.copyFileSync(path.join(dir, 'include', sub, name), path.join(to, name));
    }
  }
  console.log(`[nr-feeder] Vulkan headers ${vk.tag}`);
}

(async () => {
  await ngx();
  vulkanHeaders();
  const addon = compile();
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(addon, path.join(out, ADDON));
  fs.copyFileSync(path.join(source, 'shaders', 'DLSS5_Feed.fx'), path.join(out, 'DLSS5_Feed.fx'));
  for (const name of [ADDON, 'DLSS5_Feed.fx']) {
    const bytes = fs.readFileSync(path.join(out, name));
    console.log(`  ${name}  ${bytes.length} bytes  ${crypto.createHash('sha256').update(bytes).digest('hex')}`);
  }
  fs.mkdirSync(path.join(root, 'components', 'nr-feeder', 'licences'), { recursive: true });
  fs.copyFileSync(path.join(source, 'LICENSE'), path.join(root, 'components', 'nr-feeder', 'licences', 'LICENSE'));
  for (const [from, to] of [['external/minhook/LICENSE.txt', 'MinHook-LICENSE.txt'], ['external/imgui/LICENSE.txt', 'DearImGui-LICENSE.txt']]) {
    if (fs.existsSync(path.join(source, from))) fs.copyFileSync(path.join(source, from), path.join(root, 'components', 'nr-feeder', 'licences', to));
  }
})().catch((error) => { console.error(error.message); process.exit(1); });
