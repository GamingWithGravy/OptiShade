// Install, check, repair and uninstall dialogs for a game.
// Exposes window.OptiShadeInstallView for renderer.js.
(function defineInstallView() {
  'use strict';

  // Marks text for translation where it's written; it is translated with t() where it's shown.
  const N_ = (text) => text;
  const ACTION_LABEL = { create: N_('Add'), replace: N_('Update'), keep: N_('Keep'), remove: N_('Remove'), release: N_('Keep yours'), 'set-aside': N_('Set aside') };
  const FILE_STATE = { ok: N_('OK'), missing: N_('Missing'), changed: N_('Changed'), deleted: N_('You deleted it') };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fileRows(actions) {
    return actions.map((item) => `
      <li class="install-file ${item.action}">
        <span class="install-action">${item.unowned ? th('Keep yours') : item.restores ? th('Put back yours') : ACTION_LABEL[item.action] ? escapeHtml(t(ACTION_LABEL[item.action])) : item.action}</span>
        <code>${escapeHtml(item.path)}</code>
        <span class="install-size">${escapeHtml(formatSize(item.size))}</span>
      </li>`).join('');
  }

  const sizeText = (mb) => (mb >= 1000 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`);

  // What goes in, in plain words, before any file names.
  function included(data) {
    const row = (on, title, text) => `<li class="${on ? 'available' : 'unavailable'}"><span class="feature-mark" aria-hidden="true">${on ? '✓' : '–'}</span><strong>${escapeHtml(title)}</strong><span class="feature-reason">${escapeHtml(text)}</span></li>`;
    const rows = [];
    const leftOut = t('Left out.');
    if (data.sharedEffects) rows.push(row(true, t('Looks and effects'), t('Your own effects mod stays in use.')));
    else if (data.imageEffectsOptional || data.imageEffects) rows.push(row(data.imageEffects, t('Looks and effects'), data.imageEffects ? t('Colour, sharpening and more, with the Look editor.') : leftOut));
    if (data.dlss5Available) rows.push(row(data.dlss5Chosen, t('Neural rendering'), data.dlss5Chosen ? `${data.neuralAtStart ? t('Turns on a few seconds after the game starts (Settings, In games).') : t('Off until you turn it on in the menu.')}${data.dlss5Experimental ? ` ${t('Experimental on your card.')}` : ''}` : leftOut));
    if (data.mode === 'full') rows.push(row(data.upscalers || data.nvidiaChosen, t('Better upscaling'), data.upscalers || data.nvidiaChosen ? data.nvidiaAvailable ? t('The newest DLSS, FSR and XeSS, whichever the game and your card use.') : t('The newest FSR and XeSS for your card.') : leftOut));
    if (data.optimfgProblem) rows.push(row(false, t('Frame generation'), t('Couldn\'t be set up, so it\'s left out. {problem}', { problem: data.optimfgProblem })));
    else if (data.optimfgAvailable) rows.push(row(data.optimfgChosen, t('OptiMFG frame generation'), data.optimfgChosen ? (data.optimfgNative ? t('Your card\'s own Multi Frame Generation, changed from the menu without pausing the game. Follows the game\'s setting until you change it.') : data.optimfgFollows ? t('Follows the game\'s frame generation until you change it in the menu.') : t('Off until you turn it on in the menu.')) : data.optimfgNative ? t('Left out. Your card has Multi Frame Generation built in, so the game\'s own still works.') : data.optimfgExperimental ? t('Left out because it\'s experimental in this game. Add it under Customise.') : leftOut));
    if (data.glassFixAvailable) rows.push(row(data.glassFixChosen || Boolean(data.glassFixElsewhere?.works), t('GlassFix by IFreemz'), data.glassFixProblem || (data.glassFixChosen ? t('Sharper cockpit screens.') : data.glassFixElsewhere?.text || leftOut)));
    if (data.atmosphereAvailable) rows.push(row(data.atmosphereChosen || Boolean(data.atmosphereElsewhere?.works), t('AtmosphereMod by tomwhoca'), data.atmosphereProblem || (data.atmosphereChosen ? t('Adds several minutes to the install.') : data.atmosphereElsewhere?.text || t('Left out. Add it under Customise.'))));
    if (data.toneMapperElsewhere && !data.toneMapperProblem) rows.push(row(data.toneMapperElsewhere.works, 'FS24 Native Tonemapper by Lupo', data.toneMapperElsewhere.text));
    else if (data.toneMapperAvailable && (data.toneMapperChosen || data.toneMapperProblem || data.toneMapperInstalled)) rows.push(row(data.toneMapperChosen, 'FS24 Native Tonemapper by Lupo', data.toneMapperProblem || (data.toneMapperChosen ? t('Its shaders are prepared from your sim during the install (one to three minutes).') : t('Removed with this update. Your settings and presets stay.'))));
    if ((data.dlssSwaps || []).length) rows.push(row(data.dlssBackChosen, t('The game\'s own DLSS files back'), data.dlssBackChosen ? t('Another tool swapped {files}. They\'re set aside and the game\'s own go back; removing OptiShade puts them back as they were.', { files: data.dlssSwaps.join(', ') }) : t('Left as they are. Two tools managing the same DLSS files can leave versions that don\'t match.')));
    if ((data.ownAddons || []).length) rows.push(row(true, t('Your add-ons'), t('{addons}. Only add ones you trust.', { addons: data.ownAddons.join(', ') })));
    return `<ul class="feature-status install-included">${rows.join('')}</ul>`;
  }

  function startLookRow(data) {
    if (!data.imageEffects || !(data.startLooks || []).length) return '';
    const options = data.startLooks.map((look) => `<option value="${escapeHtml(look.id)}" ${data.startLook === look.id ? 'selected' : ''}>${look.author ? escapeHtml(t('{look} by {author}', { look: look.name, author: look.author })) : escapeHtml(look.name)}</option>`).join('');
    const label = data.installed ? th('Switch your look to') : th('Start with the look');
    return `<label class="start-look"><span><strong>${label}</strong><small>${data.installed ? th('Only if you want a different one. Otherwise yours stays as it is.') : th('On from the first start. Change it any time in the menu.')}</small></span><span class="select-wrap"><select id="installStartLook" class="select-control" data-install-option data-game-id="${escapeHtml(data.gameId)}" data-choice="${escapeHtml(data.effectsChoice || '')}"><option value="none" ${data.startLook ? '' : 'selected'}>${data.installed ? th('Keep the one I use') : th('None (build my own)')}</option>${options}</select></span></label>`;
  }

  /** Body and buttons for the install review. customise: the advanced part is open. */
  function review(data, { customise = false } = {}) {
    const changes = data.actions.filter((item) => item.action !== 'keep').length;
    const warnings = [];
    if (data.running) warnings.push(th('{game} is running. Close it before installing.', { game: escapeHtml(data.gameName) }));
    if (data.needsAdmin) warnings.push(th('This game\'s folder is protected, so only an administrator can change it. Restart OptiShade as administrator to install here.'));
    if (data.cannotWrite) warnings.push(th('OptiShade can\'t change files in this game\'s folder: {problem}', { problem: escapeHtml(data.cannotWrite) }));
    if (data.conflicts.length) warnings.push(th('Some files belong to something else, so OptiShade can\'t install. It won\'t touch them: {files}.', { files: data.conflicts.map(escapeHtml).join(', ') }));
    const tick = (attrs, checked, title, text) => `<label class="install-option"><input type="checkbox" ${attrs} data-install-option data-game-id="${escapeHtml(data.gameId)}" data-choice="${escapeHtml(data.effectsChoice || '')}" ${checked ? 'checked' : ''}><span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(text)}</small></span></label>`;
    // Whole sentences, each translated on its own, joined with a space.
    const sentences = (...parts) => parts.filter(Boolean).join(' ');
    // VR comes with OptiMFG: nothing more to download or tick.
    const VR_NOTE = data.otherFrameMaker
      ? t('In VR, your look (needs Image Effects) and neural rendering show in the headset too. OFXR Bridge is on on this PC and makes the headset\'s extra frames, so OptiShade\'s own 2x stays off. Keep neural rendering on in only one of the two. VR is still experimental: if VR fails to start, OptiShade leaves it out next time.')
      : t('In VR, your look (needs Image Effects), neural rendering and extra frames (2x, switched on the menu\'s Performance page) show in the headset too. VR is still experimental: if VR fails to start, OptiShade leaves it out next time.');
    const optimfg = data.optimfgAvailable
      ? tick('id="installOptimfg"', data.optimfgChosen, data.optimfgCompatRoute ? t('DLSS frame generation for RTX 20 and 30') : t('OptiMFG frame generation'), sentences(data.optimfgCompatRoute
        ? sentences(t('A community mod that lets this game\'s DLSS frame generation run on your card, 2X to 6X, set from the OptiShade menu in game. Experimental, and the author\'s files aren\'t signed.'), data.optimfgCompatDownload ? t('About 90 MB from the author\'s official GitHub release the first time, then shared by every game.') : '')
        : data.optimfgExperimental || (data.optimfgNative ? t('Your card has Multi Frame Generation built in, so the game\'s own works without this. OptiMFG lets you change it, 2x to 6x, from the OptiShade menu without pausing the game.') : t('Multi Frame Generation, set from the OptiShade menu in game.')), data.headsetAvailable ? VR_NOTE : ''))
      : '';
    const nvidia = data.nvidiaAvailable
      ? tick('id="installNvidia"', data.nvidiaChosen, t('NVIDIA\'s newest DLSS files ({version})', { version: data.nvidiaVersion.dlss }),
        sentences(
          t('Upscaling, ray reconstruction and frame generation files straight from NVIDIA, checked before use. Fusion Engine uses them in place of the game\'s older ones, without touching the game\'s own files.'),
          data.nvidiaDownload ? (data.nvidiaFrameGeneration ? t('About 390 MB the first time, as NVIDIA only offers some of these inside its full SDK. Every game then shares the same copy.') : t('About 110 MB the first time, then shared by every game. Frame generation files are left out because your card doesn\'t use them.')) : '',
          data.nvidiaStreamlineKept ? t('This game already has a streamline folder, so OptiShade leaves it alone and only adds the DLSS files.') : '',
          (data.nvidiaOwn || []).length ? t('Using your own: {files}.', { files: data.nvidiaOwn.join(', ') }) : ''))
      : '';
    const dlss5 = data.dlss5Available
      ? tick('id="installDlss5"', data.dlss5Chosen, data.dlss5Own ? (data.dlss5Version ? t('Your own neural rendering model ({version})', { version: data.dlss5Version }) : t('Your own neural rendering model')) : t('Neural rendering model (DLSS 5, {version})', { version: data.dlss5Version }),
        sentences(
          data.dlss5Own ? t('The file you added, placed next to the game EXE.') : data.dlss5Experimental ? t('Experimental on your card. This is NVIDIA\'s model adapted by a third party for RTX 20, 30 and 40, so it isn\'t NVIDIA\'s signed file.') : t('NVIDIA\'s signed model for your card.'),
          data.dlss5Download ? t('About {mb} MB from a GitHub release the first time, then shared by every game.', { mb: data.dlss5DownloadMb }) : '',
          t('Removed when you uninstall OptiShade. You can swap in your own on the Components page.')))
      : '';
    const imageEffects = data.imageEffectsOptional
      ? tick('id="installImageEffects"', data.imageEffects, t('Image Effects'), t('Looks, effect packs and the Look editor. Ticking a look turns this on. Leave it off if you only want DLSS 5 and upscaling.'))
      : '';
    const xplane = data.xplaneAvailable
      ? tick('id="installXplane"', data.xplaneChosen, t('X-Plane depth and motion'), t('Adds a small plugin to X-Plane\'s {folder} folder. It only reads the camera and the aircraft\'s position, and lets Fusion Engine read X-Plane\'s depth, so neural rendering and frame generation use X-Plane\'s real depth and motion. The menu\'s Performance page can turn that off, and has DLAA (experimental).', { folder: 'Resources/plugins' }))
      : '';
    const glassFix = data.glassFixAvailable
      ? tick(`id="installGlassFix" ${data.glassFixNeedsEffects ? 'disabled' : ''}`, data.glassFixChosen, t('GlassFix by IFreemz'),
        data.glassFixNeedsEffects ? t('GlassFix needs Image Effects. Tick Image Effects to add it.') : t('Glass Cockpit DLSS Fix: sharper, steadier cockpit screens with DLSS and FSR. Its settings are on the Glass cockpit page in game.'))
      : '';
    const atmosphere = data.atmosphereAvailable
      ? tick(`id="installAtmosphere" ${data.atmosphereNeedsEffects ? 'disabled' : ''}`, data.atmosphereChosen, t('AtmosphereMod by tomwhoca'),
        data.atmosphereNeedsEffects ? t('AtmosphereMod needs Image Effects. Tick Image Effects to add it.') : t('Realistic haze, sky and cloud lighting. OptiShade downloads it, builds its shaders from your copy of the sim (takes several minutes) and sets up its EFB app.'))
      : '';
    // FS24 Native Tonemapper: named as its author asks, with its licence, before it is installed.
    const toneMapper = data.toneMapperAvailable
      ? `${tick('id="installToneMapper"', data.toneMapperWanted, 'FS24 Native Tonemapper by Lupo',
        data.toneMapperOwn && !data.toneMapperWanted ? t('Installed with its own installer, and OptiShade runs it as it is. Tick this to let OptiShade update it and prepare its shaders after each sim update.') : t('Replaces the sim\'s tone mapping, controlled from its app in the EFB tablet. OptiShade downloads the author\'s official release unchanged, installs it and prepares its shaders from your sim. Free, and not part of OptiShade: you get its licence from its author.'))}<p class="install-footnote"><button class="text-action" data-action="tonemapper-licence">${th('Read its licence')}</button></p>`
      : '';
    // DLSS files another tool swapped (DLSS Swapper): set aside, with the game's own copies back.
    const dlssBack = (data.dlssSwaps || []).length
      ? tick('id="installDlssBack"', data.dlssBackChosen, t('Put the game\'s own DLSS files back'), t('Another tool (DLSS Swapper) swapped {files}. Its files and backups are set aside, like another mod\'s files, and the game\'s own go back in their place. Removing OptiShade puts everything back as it was. Pick DLSS versions on the Driver settings page instead.', { files: data.dlssSwaps.join(', ') }))
      : '';
    const ownAddons = (data.ownAddonOptions || []).filter((item) => data.installed || item.wanted).map((item) => tick(`data-install-addon="${escapeHtml(item.file)}"`, item.wanted, t('Your add-on: {file}', { file: item.file }), data.imageEffects ? t('Added by you. Runs in game with Image Effects.') : t('On hold until Image Effects is in this game.'))).join('');
    const packs = (data.packOptions || []).length ? `<div class="install-packs"><strong>${th('Effect packs')}</strong><small>${th('Downloaded once from their authors into your effects library, shared by every game with OptiShade. Packs you already have aren\'t downloaded again.')}</small><div class="install-pack-quick"><button class="text-action" data-action="install-packs-needed" data-id="${escapeHtml(data.gameId)}" data-choice="${escapeHtml(data.effectsChoice || '')}">${th('Only what the looks need')}</button><button class="text-action" data-action="install-packs-all" data-id="${escapeHtml(data.gameId)}" data-choice="${escapeHtml(data.effectsChoice || '')}">${th('All packs')}</button></div><div class="install-pack-grid">${data.packOptions.map((pack) => {
      const needed = pack.neededBy.length > 0;
      const checked = needed || (data.effectPacks || []).includes(pack.id);
      return `<label class="install-pack ${needed ? 'is-needed' : ''}"><input type="checkbox" data-install-option data-install-pack="${escapeHtml(pack.id)}" data-game-id="${escapeHtml(data.gameId)}" data-choice="${escapeHtml(data.effectsChoice || '')}" ${checked ? 'checked' : ''} ${needed ? 'disabled' : ''}><span>${escapeHtml(pack.name)}<small>${needed ? `${th('Needed by {looks}', { looks: escapeHtml(pack.neededBy.join(', ')) })} · ` : ''}${pack.inLibrary ? th('In your library') : th('To download')}</small></span></label>`;
    }).join('')}</div></div>` : '';
    const looks = (data.lookOptions || []).map((look) => tick(`data-install-look="${escapeHtml(look.id)}"`, (data.includedLooks || []).includes(look.id),
      t('Look: {look}', { look: look.displayName }), sentences(look.author ? t('A look by {author}, included with OptiShade.', { author: look.author }) : t('A look included with OptiShade.'), data.imageEffects ? t('Installed in this game. Uses Image Effects.') : t('Needs Image Effects, so ticking it adds Image Effects too.')))).join('');
    const upscalers = data.upscalersOptional
      ? tick(`id="installUpscalers" ${data.upscalersNeeded ? 'disabled' : ''}`, data.upscalers, t('XeSS and FSR files'), sentences(
        data.upscalersDownload ? t('{files}, from Intel\'s and AMD\'s official releases (downloaded once during the install, shared by every game).', { files: data.upscalersLabel }) : t('{files}, from Intel\'s and AMD\'s official releases.', { files: data.upscalersLabel }),
        data.upscalersNeeded ? t('Needed by OptiMFG in this game.') : t('Newer than the game\'s own. Leave it out to keep the game\'s files.')))
      : '';
    const feedRow = data.neuralFeed ? `<div class="plan-summary-row"><span>${th('Neural rendering')}</span><strong>${escapeHtml(data.neuralFeedReason)} ${data.neuralFeedStandsBy ? th('With TAA, motion is estimated, so fast movement can ghost a little.') : th('Motion is estimated, so fast movement can ghost a little.')}</strong></div>` : '';
    const effectsRow = data.sharedEffects ? `<div class="plan-summary-row"><span>${th('Image Effects')}</span><strong>${th('Your own effects mod (kept)')}</strong></div>` : '';
    let mfgText = '';
    if (data.optimfgNotIncluded) mfgText = t('Not included in this version of OptiShade.');
    else if (data.optimfgProblem) mfgText = t('Couldn\'t be set up, so it\'s left out. {problem}', { problem: data.optimfgProblem });
    else if (data.optimfgCompat) mfgText = t('OptiMFG for RTX 20 and 30: NVIDIA\'s frame generation opened on your card by a community package, version {version}, from the author\'s official release and checked during the install.', { version: data.optimfgVersion });
    else if (data.optimfgChosen && data.optimfgVersion) {
      mfgText = `${t('Version {version}, the author\'s official release, checked.', { version: data.optimfgVersion })}${data.optimfgFellBack ? ` ${t('The newest version couldn\'t be used, so this earlier one is installed.')} ${(data.optimfgNotes || []).join(' ')}` : ''}`;
    }
    const mfgRow = mfgText ? `<div class="plan-summary-row ${data.optimfgProblem ? 'is-problem' : ''}"><span>OptiMFG</span><strong>${escapeHtml(mfgText)}</strong></div>` : '';
    let atmoText = '';
    if (data.atmosphereProblem) atmoText = t('Couldn\'t be set up, so it\'s left out. {problem}', { problem: data.atmosphereProblem });
    else if (data.atmosphereChosen) atmoText = sentences(t('Version {version}, the author\'s official release, checked. Its shaders are built during the install (several minutes).', { version: data.atmosphereVersion }), data.atmosphereEfb ? t('EFB app: {app}', { app: data.atmosphereEfb }) : t('Your Community folder wasn\'t found, so the EFB app is left out.'));
    let toneText = '';
    if (data.toneMapperProblem) toneText = t('Couldn\'t be set up, so it\'s left out. {problem}', { problem: data.toneMapperProblem });
    else if (data.toneMapperChosen) toneText = sentences(t('Version {version}, the author\'s official release, checked. Its shaders are prepared during the install (one to three minutes).', { version: data.toneMapperVersion }), data.toneMapperEfb ? t('EFB app: {app}', { app: data.toneMapperEfb }) : t('Your Community folder wasn\'t found, so the EFB app is left out.'));
    const toneRow = toneText ? `<div class="plan-summary-row ${data.toneMapperProblem ? 'is-problem' : ''}"><span>FS24 Native Tonemapper</span><strong>${escapeHtml(toneText)}</strong></div>` : '';
    const atmoRow = atmoText ? `<div class="plan-summary-row ${data.atmosphereProblem ? 'is-problem' : ''}"><span>AtmosphereMod</span><strong>${escapeHtml(atmoText)}</strong></div>` : '';
    let cockpitText = '';
    if (data.glassFixProblem) cockpitText = t('Couldn\'t be set up, so it\'s left out. {problem}', { problem: data.glassFixProblem });
    else if (data.glassFixChosen && data.glassFixVersion) cockpitText = t('Version {version}, IFreemz\'s official release, checked.', { version: data.glassFixVersion });
    const cockpitRow = cockpitText ? `<div class="plan-summary-row ${data.glassFixProblem ? 'is-problem' : ''}"><span>GlassFix</span><strong>${escapeHtml(cockpitText)}</strong></div>` : '';
    const offlineRow = data.offlineOnly ? `<div class="plan-summary-row is-problem"><span>${th('Anti-cheat')}</span><strong>${th('Offline play only. Uninstall OptiShade from this game before playing online.')}</strong></div>` : '';
    const notes = (data.notes || []).map((note) => `<p>${escapeHtml(note)}</p>`).join('');
    const others = data.actions.filter((item) => item.action === 'set-aside' || (item.action === 'replace' && item.adopted) || item.restores);
    const othersRow = others.length ? `<div class="file-panel"><strong>${th('Files already in the game')}</strong><ul class="install-file-list">${fileRows(others)}</ul></div>` : '';
    const oldLooks = data.oldLooksFound ? `<label class="install-option"><input type="checkbox" id="installOldLooks" data-install-option data-game-id="${escapeHtml(data.gameId)}" data-choice="${escapeHtml(data.effectsChoice || '')}" ${data.oldLooks ? 'checked' : ''}><span><strong>${escapeHtml(tn('Bring over {count} look from your older OptiShade', 'Bring over {count} looks from your older OptiShade', data.oldLooksFound))}</strong><small>${th('Moved from its old folder into this game\'s Looks: {files}', { files: `${escapeHtml((data.oldLooksFiles || []).map((file) => file.split('/').pop()).slice(0, 4).join(', '))}${data.oldLooksFound > 4 ? '…' : ''}` })}</small></span></label>` : '';
    const downloadMb = (data.downloads || []).reduce((sum, item) => sum + item.mb, 0);
    const totals = [
      data.addedMb ? t('Adds {size} to the game folder.', { size: sizeText(data.addedMb) }) : changes ? tn('{count} file change.', '{count} files change.', changes) : t('No files change.'),
      downloadMb ? t('Downloads about {size} first, shared by every game: {list}.', { size: sizeText(downloadMb), list: data.downloads.map((item) => `${item.name} (${sizeText(item.mb)})`).join(', ') }) : t('Nothing to download.'),
    ].join(' ');
    const body = `
      ${warnings.length ? `<div class="game-attention"><p>${warnings.join('</p><p>')}</p></div>` : ''}
      ${included(data)}
      ${startLookRow(data)}
      ${oldLooks}
      ${othersRow}
      ${data.offlineOnly ? `<div class="game-attention"><p>${th('Offline play only. Uninstall OptiShade from this game before playing online.')}</p></div>` : ''}
      ${notes ? `<div class="install-notes">${notes}</div>` : ''}
      <p class="install-totals">${escapeHtml(totals)}</p>
      <div class="install-more">
        <button class="text-action" data-action="install-customise" aria-expanded="${customise}">${customise ? th('Hide the choices') : th('Customise…')}</button>
      </div>
      <div class="install-custom" ${customise ? '' : 'hidden'}>
        <div class="plan-summary">${effectsRow}${feedRow}${mfgRow}${cockpitRow}${atmoRow}${toneRow}</div>
        ${imageEffects}${looks}${dlss5}${optimfg}${nvidia}${upscalers}${xplane}${glassFix}${atmosphere}${toneMapper}${dlssBack}${ownAddons}${packs}
      </div>
      <details class="file-panel install-files"><summary>${thn('Every file in {folder} ({count} change)', 'Every file in {folder} ({count} changes)', changes, { folder: `<code>${escapeHtml(data.exeDir)}</code>` })}</summary><p class="install-footnote">${data.mode === 'full' ? th('Loads as {loader}, with Fusion Engine. Nothing outside this list changes, and OptiShade keeps a record so Uninstall removes exactly these files.', { loader: escapeHtml(data.loader) }) : th('Loads as {loader}, with Image Effects only. Nothing outside this list changes, and OptiShade keeps a record so Uninstall removes exactly these files.', { loader: escapeHtml(data.loader) })}</p><ul class="install-file-list">${fileRows(data.actions)}</ul></details>`;
    const blocked = data.running || data.needsAdmin || data.cannotWrite || data.conflicts.length > 0 || (changes === 0 && !data.packsToDownload && !choicesChanged(data));
    // Nothing would change: the button says so, rather than looking broken.
    const upToDate = !data.running && !data.needsAdmin && !data.cannotWrite && data.conflicts.length === 0 && changes === 0 && !data.packsToDownload && !choicesChanged(data);
    const actions = `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button>
      ${data.needsAdmin ? `<button class="button primary" data-action="restart-admin">${th('Restart as administrator')}</button>` : ''}
      ${data.installed && data.setAsideOffer?.length ? `<button class="button secondary" data-action="install-set-aside" data-id="${escapeHtml(data.gameId)}" title="${th('Moved aside while OptiShade is installed, and put back when you remove OptiShade')}">${th('Set aside {files}', { files: escapeHtml(data.setAsideOffer.join(', ')) })}</button>` : ''}
      <button class="button primary" data-action="install-apply" data-id="${escapeHtml(data.gameId)}" data-fingerprint="${escapeHtml(data.fingerprint)}" data-choice="${escapeHtml(data.effectsChoice || '')}" ${blocked ? 'disabled' : ''}>${data.installed && upToDate ? th('Up to date') : data.installed ? th('Update OptiShade') : th('Install OptiShade')}</button>`;
    return { body, actions };
  }

  // A choice that changes no file now (a part that comes back with another one) can still be saved.
  function choicesChanged(data) {
    return Boolean(data.installed && data.choicesDiffer);
  }

  /** After a first install: what to do now. */
  function ready(data, { keys = 'Ctrl + Shift + P' } = {}) {
    const on = [];
    if (data.parts.looks) on.push(data.startLook ? `<li class="available"><span class="feature-mark">✓</span><strong>${escapeHtml(data.startLook)}</strong><span class="feature-reason">${th('This look is on from the first start.')}</span></li>` : `<li class="unavailable"><span class="feature-mark">–</span><strong>${th('No look yet')}</strong><span class="feature-reason">${th('Open the menu and pick one, or build your own in the Look editor.')}</span></li>`);
    if (data.parts.neural) on.push(data.neuralAtStart
      ? `<li class="available"><span class="feature-mark">✓</span><strong>${th('Neural rendering')}</strong><span class="feature-reason">${th('Turns on a few seconds after the game starts. Change it in Settings, In games, or in the in-game Settings.')}</span></li>`
      : `<li class="unavailable"><span class="feature-mark">○</span><strong>${th('Neural rendering')}</strong><span class="feature-reason">${th('Off. Turn it on in the menu, on the Neural rendering page.')}</span></li>`);
    if (data.parts.optimfg) on.push(`<li class="unavailable"><span class="feature-mark">○</span><strong>${th('OptiMFG frame generation')}</strong><span class="feature-reason">${data.parts.optimfgFollows ? th('Follows the game. Change it in the menu, on the Performance page.') : th('Off. Turn it on in the menu, on the Performance page.')}</span></li>`);
    const body = `<ul class="feature-status install-included">${on.join('')}</ul>
      <div class="key-hints"><div><kbd>Insert</kbd><span>${th('Open the OptiShade menu')}</span></div><div><kbd>${escapeHtml(keys)}</kbd><span>${th('Take a snapshot')}</span></div><div><kbd>Ctrl + Shift + O</kbd><span>${th('Opens the menu if the game already uses Insert')}</span></div></div>
      ${(data.warnings || []).length ? `<div class="game-attention">${data.warnings.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</div>` : ''}`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Not now')}</button><button class="button secondary" data-action="game-open" data-id="${escapeHtml(data.gameId)}">${th('Game page')}</button><button class="button primary" data-action="game-play" data-id="${escapeHtml(data.gameId)}">▶ ${th('Play')}</button>`;
    return { body, actions };
  }

  /** Which graphics API does the game use? Asked when its files don't show it. */
  function chooseApi(game) {
    const names = [['dx12', 'DirectX 12', N_('Most games since about 2020')], ['dx11', 'DirectX 11', N_('Most games from 2012 to 2020')], ['vulkan', 'Vulkan', N_('For example X-Plane 12, No Man\'s Sky, Doom')], ['dx9', 'DirectX 9', N_('Older games')], ['dx10', 'DirectX 10', N_('A few games around 2008')], ['opengl', 'OpenGL', N_('Older or indie games')]];
    const current = game.api?.primary;
    const rows = names.map(([id, label, text]) => `<button class="choice-card exe-choice" data-action="api-pick" data-id="${escapeHtml(game.id)}" data-api="${id}"><strong>${label}${current === id ? ` <span class="loader-chip">${th('In use now')}</span>` : ''}</strong><span>${escapeHtml(t(text))}</span></button>`).join('');
    const body = `<p class="install-footnote">${th('The game\'s graphics settings usually tell you. If you pick the wrong one, the menu won\'t open in game, so come back and try another. Choosing doesn\'t install anything.')}</p>
      ${game.bitness ? '' : `<label class="install-option"><input type="checkbox" id="apiBits32"><span><strong>${th('It\'s a 32-bit game')}</strong><small>${th('Leave this off unless you know it is.')}</small></span></label>`}
      <div class="choice-list exe-choice-list">${rows}</div>`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button>${game.api?.source === 'user' ? `<button class="button secondary" data-action="api-pick" data-id="${escapeHtml(game.id)}" data-api="">${th('Back to what OptiShade found')}</button>` : ''}`;
    return { body, actions };
  }

  /** Another mod is in a loader's place: move it aside, keep it and load beside it, or stop. */
  function setAside(data) {
    const loader = data.besideLoader ? `<code>${escapeHtml(data.besideLoader)}</code>` : '';
    const besideText = data.upscalerMod
      ? th('Or keep it where it is: OptiShade loads as {loader} instead, beside it. Two upscaler mods in one game can crash it, so if it does, set it aside from the review.', { loader })
      : th('Or keep it where it is: OptiShade loads as {loader} instead, beside it. Nothing of the other mod is moved. If the game crashes or goes black, set it aside from the review.', { loader });
    const body = `
      <div class="plan-summary">
        <div class="plan-summary-row"><span>${th('Found')}</span><strong>${data.files.map((file) => `<code>${escapeHtml(file)}</code>`).join(', ')}</strong></div>
      </div>
      <p class="install-footnote">${escapeHtml(tn('OptiShade can move that file into its own folder while it\'s installed here, and put it back when you remove OptiShade. The mod\'s settings stay where they are and nothing is deleted. You\'ll see the full list before anything changes.', 'OptiShade can move those files into its own folder while it\'s installed here, and put them back when you remove OptiShade. The mod\'s settings stay where they are and nothing is deleted. You\'ll see the full list before anything changes.', data.files.length))}</p>
      ${data.besideLoader ? `<p class="install-footnote">${besideText}</p>` : ''}`;
    const beside = data.besideLoader ? `<button class="button secondary" data-action="install-beside" data-id="${escapeHtml(data.gameId)}">${th('Keep it and load as {loader}', { loader: escapeHtml(data.besideLoader) })}</button>` : '';
    const actions = `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button>${beside}<button class="button primary" data-action="install-set-aside" data-id="${escapeHtml(data.gameId)}">${th('Set aside and continue')}</button>`;
    return { body, actions };
  }

  /** An older OptiShade in the game: the exact list of what replacing it changes. */
  function older(data) {
    const c = data.counts;
    const warnings = [];
    if (data.running) warnings.push(th('{game} is running. Close it first.', { game: escapeHtml(data.gameName) }));
    if (data.open.length) warnings.push(th('Close the old OptiShade first ({apps}). Look for it in the tray by the clock, right-click it and choose Exit.', { apps: escapeHtml(data.open.join(', ')) }));
    const rows = data.files.map((file) => `<li class="install-file ${file.action === 'remove' ? 'remove' : 'keep'}"><span class="install-action">${escapeHtml(file.what)}</span><code>${escapeHtml(file.path)}</code><span class="install-size">${escapeHtml(file.note)}</span></li>`).join('');
    // Each part is a whole phrase, joined with commas.
    const kept = [
      tn('{count} look', '{count} looks', c.looks),
      tn('{count} snapshot', '{count} snapshots', c.snapshots),
      tn('{count} added effect file (moved to your effects library)', '{count} added effect files (moved to your effects library)', c.effects),
    ].join(', ');
    const body = `
      <div class="plan-summary">
        <div class="plan-summary-row"><span>${th('Game folder')}</span><strong><code>${escapeHtml(data.exeDir)}</code></strong></div>
        <div class="plan-summary-row"><span>${th('Removed')}</span><strong>${escapeHtml(tn('{count} of its files', '{count} of its files', c.remove))}</strong></div>
        <div class="plan-summary-row"><span>${th('Put back')}</span><strong>${c.restore ? escapeHtml(tn('{count} original file', '{count} original files', c.restore)) : th('Nothing was replaced')}</strong></div>
        <div class="plan-summary-row"><span>${th('Kept')}</span><strong>${escapeHtml(kept)}</strong></div>
      </div>
      <div class="file-panel"><strong>${th('Every file')}</strong><ul class="install-file-list">${rows}</ul></div>
      ${warnings.length ? `<div class="game-attention"><p>${warnings.join('</p><p>')}</p></div>` : ''}
      <p class="install-footnote">${th('If anything can\'t be changed, the game is put back exactly as it is now. Any settings you changed are copied to OptiShade\'s data folder first.')}</p>`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button><button class="button primary" data-action="older-replace" data-id="${escapeHtml(data.gameId)}" ${warnings.length ? 'disabled' : ''}>${th('Replace')}</button>`;
    return { body, actions };
  }

  /** The game already has the user's own effects mod: keep it, or have it set aside. */
  function choice(data) {
    const existing = data.existingEffects;
    const alongside = existing.options.alongside;
    const aside = existing.options['set-aside'];
    const id = escapeHtml(data.gameId);
    const body = `
      <div class="plan-summary">
        <div class="plan-summary-row"><span>${th('Found')}</span><strong>${th('Your own effects mod')} · <code>${escapeHtml(existing.file)}</code>${existing.version ? ` · ${escapeHtml(existing.version)}` : ''}</strong></div>
      </div>
      <div class="choice-list">
        <button class="choice-card ${alongside.available ? '' : 'disabled'}" data-action="install-choose" data-id="${id}" data-choice="alongside" ${alongside.available ? '' : 'disabled'}>
          <strong>${th('Keep it and install alongside')}</strong>
          <span>${escapeHtml(alongside.reason)}</span>
          ${alongside.available ? `<small>${th('You get both menus in game, but OptiShade\'s own effect packs and looks aren\'t used this way.')}</small>` : ''}
        </button>
        <button class="choice-card" data-action="install-choose" data-id="${id}" data-choice="set-aside">
          <strong>${th('Set it aside (recommended)')}</strong>
          <span>${escapeHtml(aside.reason)}</span>
          <small>${th('Gives you everything: the Look editor, effect packs and one menu.')}</small>
        </button>
      </div>`;
    return { body, actions: `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button>` };
  }

  function removeFirst(data) {
    const body = `<div class="game-attention"><p>${escapeHtml(data.headline)}</p><p>${th('OptiShade won\'t touch your effects mod\'s files. Uninstall it yourself, then rescan and install OptiShade.')}</p></div>`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Close')}</button><button class="button primary" data-action="library-scan-close">${th('Rescan now')}</button>`;
    return { body, actions };
  }

  function verify(data, gameId) {
    const rows = data.files.map((file) => `<li class="install-file ${file.state === 'ok' ? 'keep' : 'replace'}"><span class="install-action">${FILE_STATE[file.state] ? escapeHtml(t(FILE_STATE[file.state])) : FILE_STATE[file.state]}</span><code>${escapeHtml(file.path)}</code><span class="install-size"></span></li>`).join('');
    // OptiMFG is the file antivirus most often removes: say so plainly.
    const mfgGone = data.files.some((file) => /\/OptiMFG\.asi$/i.test(file.path) && file.state !== 'ok');
    const mfgNote = mfgGone ? `<p class="install-footnote">${th('OptiMFG is missing or changed, most likely removed by your antivirus. Allow it in your antivirus quarantine (with Microsoft Defender: Windows Security > Protection history), then press Repair. Repair downloads it again from the official release if needed.')}</p>` : '';
    const body = `<div class="file-panel"><strong>${data.healthy ? th('All OptiShade files are intact.') : th('Some OptiShade files need repair.')}</strong>${mfgNote}<ul class="install-file-list">${rows}</ul></div>`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Close')}</button>${data.healthy ? '' : `<button class="button primary" data-action="install-repair" data-id="${escapeHtml(gameId)}">${th('Repair')}</button>`}`;
    return { body, actions };
  }

  function uninstall(gameName, gameId, { nvidia = false, smoothMotion = false } = {}) {
    const body = `
      ${nvidia ? `<label class="install-option"><input type="checkbox" id="uninstallNvidia" checked><span><strong>${smoothMotion ? th('Turn NVIDIA Smooth Motion back on for this game') : th('Put back this game\'s NVIDIA settings')}</strong><small>${smoothMotion ? th('It was on before OptiShade turned it off for this game. Any other settings you changed on the Driver settings page go back too. Windows may ask for permission.') : th('The ones you changed on the Driver settings page. Windows may ask for permission.')}</small></span></label>` : ''}
      <label class="install-option"><input type="checkbox" id="uninstallKeepSettings"><span><strong>${th('Keep settings')}</strong><small>${th('Keeps OptiShade\'s settings so a later install picks up where you left off.')}</small></span></label>
      <p class="install-footnote">${th('Your saved looks stay. OptiShade files that changed since install are left in place and listed afterwards. Nothing that isn\'t OptiShade\'s is touched.')}</p>`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button><button class="button primary" data-action="install-uninstall" data-id="${escapeHtml(gameId)}">${th('Remove from {game}', { game: escapeHtml(gameName) })}</button>`;
    return { body, actions };
  }

  /** Anti-cheat with an offline mode: say what was found and ask for the offline-only agreement. */
  function antiCheat(data) {
    const evidence = (data.evidence || []).map((line) => `<li>${escapeHtml(line)}</li>`).join('');
    const body = `
      <div class="game-attention"><p>${escapeHtml(data.headline)}</p>${evidence ? `<ul>${evidence}</ul>` : ''}</div>
      <label class="install-option"><input type="checkbox" id="antiCheatAgree"><span><strong>${th('I\'ll only play this game offline with OptiShade installed')}</strong><small>${th('Playing online with mods loaded can get your account banned. Uninstall OptiShade from this game before playing online.')}</small></span></label>`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button><button class="button primary" data-action="install-offline" data-id="${escapeHtml(data.gameId)}">${th('Continue')}</button>`;
    return { body, actions };
  }

  /** Removing OptiShade from every game; the launcher stays. */
  function uninstallAll(data) {
    const rows = data.games.map((game) => `<label class="install-option"><input type="checkbox" data-uninstall-game="${escapeHtml(game.key)}" ${game.running ? 'disabled' : 'checked'}><span><strong>${escapeHtml(game.name)}</strong><small>${game.running ? th('It\'s running. Close it first.') : thn('{count} OptiShade files in {folder}', '{count} OptiShade files in {folder}', game.files, { folder: escapeHtml(game.folder) })}</small></span></label>`).join('');
    const body = `${rows}
      <div class="uninstall-all-options">
        <label class="install-option"><input type="checkbox" id="uninstallAllKeep"><span><strong>${th('Keep settings')}</strong><small>${th('Keeps OptiShade\'s settings so a later install picks up where you left off.')}</small></span></label>
        ${data.nvidia ? `<label class="install-option"><input type="checkbox" id="uninstallAllNvidia" checked><span><strong>${th('Put back NVIDIA settings')}</strong><small>${th('The ones you changed on the Driver settings page. Windows may ask for permission.')}</small></span></label>` : ''}
      </div>
      <p class="install-footnote">${th('Only OptiShade\'s own files go. Anything it replaced or set aside is put back, and your looks and snapshots stay. The OptiShade app itself stays installed.')}</p>`;
    const actions = `<button class="button secondary" data-action="close-modal">${th('Cancel')}</button><button class="button primary" data-action="uninstall-all-run" ${data.games.some((game) => !game.running) ? '' : 'disabled'}>${th('Remove from these games')}</button>`;
    return { body, actions };
  }

  window.OptiShadeInstallView = Object.freeze({ uninstallAll, review, ready, chooseApi, setAside, older, choice, removeFirst, verify, uninstall, antiCheat });
})();
