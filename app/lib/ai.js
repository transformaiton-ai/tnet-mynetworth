'use strict';
/*
 * ALO's brain. Runs a prompt (plus optional files: receipts, screenshots, statements) through Claude,
 * using the user's own account, and returns Claude's text answer.
 *
 *  1. Claude Code, if it is installed: `claude -p` (the user's Claude subscription, no API key needed).
 *  2. Otherwise an Anthropic API key the user saved in Settings (raw HTTPS: TNet tools ship
 *     without npm packages).
 *
 * Nothing goes anywhere else. Files are copied to a private temp folder for the one request and deleted.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_MODEL = 'claude-opus-5-5';
const TIMEOUT_MS = 4 * 60 * 1000;

const exists = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };

/** Finds the Claude Code command. Returns {cmd, args} to spawn, or null. */
function findClaude() {
  const home = os.homedir();
  const win = process.platform === 'win32';
  const names = win ? ['claude.exe'] : ['claude'];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  dirs.push(path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'));
  if (!win) dirs.push('/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', path.join(home, '.npm-global', 'bin'));
  for (const d of dirs) {
    for (const n of names) {
      const p = path.join(d, n);
      if (exists(p)) return { cmd: p, args: [], label: p };
    }
  }
  // npm installs: run its cli.js with this app's own runtime acting as Node
  const npmRoots = [];
  if (win && process.env.APPDATA) npmRoots.push(path.join(process.env.APPDATA, 'npm', 'node_modules'));
  npmRoots.push('/usr/local/lib/node_modules', '/opt/homebrew/lib/node_modules', path.join(home, '.npm-global', 'lib', 'node_modules'));
  for (const r of npmRoots) {
    const cli = path.join(r, '@anthropic-ai', 'claude-code', 'cli.js');
    if (exists(cli)) return { cmd: process.execPath, args: [cli], node: true, label: cli };
  }
  return null;
}

let claudeCache;
function claude() {
  if (claudeCache === undefined || (claudeCache && !exists(claudeCache.node ? claudeCache.args[0] : claudeCache.cmd))) claudeCache = findClaude();
  return claudeCache;
}

function extFor(file) {
  const m = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'application/pdf': '.pdf', 'text/csv': '.csv', 'text/plain': '.txt' };
  const own = path.extname(file.name || '').toLowerCase();
  return /^\.[a-z0-9]{1,5}$/.test(own) ? own : (m[file.type] || '.bin');
}

/** Runs one request through Claude Code. */
function runClaudeCode(c, { system, prompt, files = [], model }) {
  return new Promise((resolve, reject) => {
    const dir = path.join(os.tmpdir(), 'tnet-mynetworth-ai', crypto.randomBytes(6).toString('hex'));
    fs.mkdirSync(dir, { recursive: true });
    const names = [];
    files.forEach((f, i) => {
      const name = `file${i + 1}${extFor(f)}`;
      fs.writeFileSync(path.join(dir, name), Buffer.from(f.data, 'base64'));
      names.push(name);
    });
    let text = prompt;
    if (names.length) {
      text = `Attached file${names.length > 1 ? 's' : ''} (in the current folder; open each with the Read tool before answering): ${names.join(', ')}\n\n${prompt}`;
    }
    const args = [...c.args, '-p', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config',
      '--setting-sources', '', '--system-prompt', system || 'You are a precise assistant.'];
    if (names.length) args.push('--tools', 'Read', '--allowedTools', 'Read');
    else args.push('--tools', '');
    if (model) args.push('--model', model);

    const env = { ...process.env };
    if (c.node) env.ELECTRON_RUN_AS_NODE = '1';
    delete env.CLAUDECODE; // a child of a Claude Code session must still run on its own

    let out = '', err = '', done = false;
    const child = spawn(c.cmd, args, { cwd: dir, env, windowsHide: true });
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }, 500);
      fn(v);
    };
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish(reject, new Error('Claude took too long to answer. Try again.')); }, TIMEOUT_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => finish(reject, new Error(`Could not start Claude Code: ${e.message}`)));
    child.on('close', (code) => {
      let j = null;
      try { j = JSON.parse(out.trim().split('\n').filter(Boolean).pop()); } catch {}
      if (j && typeof j.result === 'string' && !j.is_error) return finish(resolve, j.result);
      const msg = (j && j.result) || err.trim().split('\n').slice(-3).join(' ') || `Claude Code stopped (code ${code}).`;
      finish(reject, new Error(friendly(msg)));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(text);
  });
}

function friendly(msg) {
  const m = String(msg);
  if (/not logged in|login|authenticat|\/login/i.test(m)) return 'Claude Code is not signed in. Open Claude Code once and sign in, then try again.';
  if (/usage limit|rate.?limit|limit reached|overloaded/i.test(m)) return `Claude is busy or your usage limit was reached. ${m.slice(0, 160)}`;
  return m.slice(0, 400);
}

/** Runs one request through the Messages API with the user's API key. */
async function runApi(key, { system, prompt, files = [], model }) {
  const content = [];
  for (const f of files) {
    if (/^image\/(png|jpeg|webp|gif)$/.test(f.type)) content.push({ type: 'image', source: { type: 'base64', media_type: f.type, data: f.data } });
    else if (f.type === 'application/pdf') content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.data } });
    else content.push({ type: 'text', text: `File ${f.name || ''}:\n${Buffer.from(f.data, 'base64').toString('utf8')}` });
  }
  content.push({ type: 'text', text: prompt });
  const body = {
    model: model || API_MODEL,
    max_tokens: 16000,
    system,
    output_config: { effort: 'low' },
    fallbacks: 'default', // if a safety filter declines, the API retries on a fallback model
    messages: [{ role: 'user', content }],
  };
  const send = async (b, withFallback) => {
    const headers = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' };
    if (withFallback) headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(API_URL, { method: 'POST', headers, body: JSON.stringify(b), signal: ctl.signal });
      const j = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, j };
    } finally { clearTimeout(t); }
  };
  let r = await send(body, true);
  if (!r.ok && r.status === 400 && /fallback/i.test(JSON.stringify(r.j))) {
    const { fallbacks, ...rest } = body;
    r = await send(rest, false);
  }
  if (!r.ok) {
    const m = (r.j && r.j.error && r.j.error.message) || `HTTP ${r.status}`;
    if (r.status === 401) throw new Error('Your Anthropic API key was not accepted. Check it in Settings.');
    if (r.status === 429) throw new Error('Too many requests right now. Wait a moment and try again.');
    throw new Error(`Claude API: ${m}`);
  }
  if (r.j.stop_reason === 'refusal') throw new Error('Claude declined this request.');
  return (r.j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
}

/**
 * @param {{getKey: () => string|null, getPrefs: () => {engine?: string, model?: string}}} deps
 */
function create(deps) {
  function status() {
    const c = claude();
    const key = !!deps.getKey();
    const pref = (deps.getPrefs() || {}).engine || 'auto';
    let engine = 'none';
    if (pref === 'api' && key) engine = 'api';
    else if (pref === 'claude-code' && c) engine = 'claude-code';
    else if (c) engine = 'claude-code';
    else if (key) engine = 'api';
    return { engine, claudeCode: c ? c.label : null, hasKey: key, pref, model: (deps.getPrefs() || {}).model || '' };
  }

  async function run(req) {
    const s = status();
    const model = (req && req.model) || s.model || undefined;
    if (s.engine === 'claude-code') return runClaudeCode(claude(), { ...req, model });
    const apiModel = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' }[model] || (model && model.startsWith('claude-') ? model : undefined);
    if (s.engine === 'api') return runApi(deps.getKey(), { ...req, model: apiModel });
    throw new Error('ALO needs Claude to do this. Install Claude Code (claude.com/code), or add an Anthropic API key in Settings.');
  }

  return { status, run };
}

module.exports = { create, findClaude };
