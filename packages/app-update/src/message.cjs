'use strict';

// The message from the OptiShade team on the launcher's Home page: current issues and notices (VR not recommended yet,
// a known problem with a game) changed by editing one file in OptiShade's public GitHub repository, with no launcher
// update. Fetched once when the launcher opens (the same Settings switch as updates turns it off); the last good copy is
// kept on this PC so it shows straight away and without a connection. Everything in it is shown as plain text, and a
// link only opens to a short list of OptiShade's own sites, by the message's id: the page never hands over an address.

const fs = require('node:fs/promises');
const path = require('node:path');

const SOURCE = require('./source.json');
const { t } = require('@optishade/i18n');
const FETCH_TIMEOUT_MS = 6000;
const MAX_MESSAGES = 3;
const MAX_BYTES = 32 * 1024;
const LEVELS = new Set(['info', 'warning', 'good']);
// Where a message's link may go.
const LINK_HOSTS = new Set(['github.com', 'buymeacoffee.com', 'discord.gg', 'discord.com']);

function compareVersions(a, b) {
  const pa = String(a).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const pb = String(b).split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// One line or a few short paragraphs of plain text: control characters out, length capped.
function plain(value, max) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function safeLink(link) {
  if (!link || typeof link !== 'object') return null;
  let url;
  try {
    url = new URL(String(link.url || ''));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !LINK_HOSTS.has(url.hostname.toLowerCase())) return null;
  const label = plain(link.label, 40) || t('Read more');
  return { label, url: url.toString() };
}

/**
 * The messages to show now, from the file's contents: only well-formed ones, for this version, not expired.
 * @param {unknown} data the parsed file
 * @param {{currentVersion: string, now?: Date}} context
 * @returns {{id: string, level: string, from: string, title: string, text: string, link: {label: string, url: string}|null}[]}
 */
function messagesFrom(data, { currentVersion, now = new Date() }) {
  const list = Array.isArray(data?.messages) ? data.messages : [];
  const shown = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id) ? item.id : null;
    const title = plain(item.title, 90);
    const text = plain(item.text, 600);
    if (!id || !title || shown.some((message) => message.id === id)) continue;
    if (item.fromVersion && compareVersions(currentVersion, item.fromVersion) < 0) continue;
    if (item.untilVersion && compareVersions(currentVersion, item.untilVersion) >= 0) continue;
    if (item.expires) {
      const ends = Date.parse(item.expires);
      if (Number.isNaN(ends) || now.getTime() >= ends) continue;
    }
    // Who it's from, shown above the title ("From the OptiShade developer"); the team when not said.
    const from = plain(item.from, 48).replace(/\n/g, ' '); // empty: the window says "From the OptiShade team" in its language
    shown.push({ id, level: LEVELS.has(item.level) ? item.level : 'info', from, title, text, link: safeLink(item.link) });
    if (shown.length >= MAX_MESSAGES) break;
  }
  return shown;
}

/** Fetches the file. Returns the parsed contents, or throws. */
async function fetchMessageFile({ url = SOURCE.message, fetchImpl = globalThis.fetch } = {}) {
  if (!/^https:\/\/raw\.githubusercontent\.com\/GamingWithGravy\/OptiShade\/[A-Za-z0-9_./-]+\.json$/.test(url || '')) throw new Error('no message source');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { 'User-Agent': 'OptiShade', 'Cache-Control': 'no-cache' } });
    if (response.status === 404) return { messages: [] };
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error('the message file is too big');
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The launcher's copy: read the last good file, fetch a new one, keep it.
 * @param {{cacheFile: string, currentVersion: string, fetchImpl?: Function, url?: string}} options
 */
function createLauncherMessages({ cacheFile, currentVersion, fetchImpl, url }) {
  let shown = [];
  const keep = (data) => {
    shown = messagesFrom(data, { currentVersion });
    return shown;
  };
  return {
    /** What was kept from last time. */
    async readKept() {
      const data = await fs.readFile(cacheFile, 'utf8').then(JSON.parse).catch(() => null);
      return keep(data);
    },
    /** Asks GitHub; on any failure the kept messages stay. */
    async refresh() {
      const data = await fetchMessageFile({ url, fetchImpl });
      const list = keep(data);
      await fs.mkdir(path.dirname(cacheFile), { recursive: true });
      const temp = `${cacheFile}.${process.pid}.tmp`;
      await fs.writeFile(temp, `${JSON.stringify(data)}\n`);
      await fs.rename(temp, cacheFile);
      return list;
    },
    shown: () => shown,
    /** The link of a message being shown, by its id (never an address from the page). */
    linkFor: (id) => shown.find((message) => message.id === id)?.link?.url || null,
  };
}

module.exports = { messagesFrom, fetchMessageFile, createLauncherMessages, LINK_HOSTS };
