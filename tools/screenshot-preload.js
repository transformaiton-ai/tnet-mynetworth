// Stand-in for the app's backend while tools/screenshot.js renders the page: no files, no network.
// ALO's chat answers come from two canned replies shaped exactly like Claude's.
'use strict';
const { contextBridge } = require('electron');

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function chat({ system, prompt }) {
  const said = prompt.slice(prompt.lastIndexOf('User: ')); // only the newest message, not the history
  if (/tennis/i.test(said)) {
    const id = ((system || '').match(/^(\S+) \| [^|\n]+ \| [^|\n]+ \| 9902 \|/m) || [])[1];
    return JSON.stringify({ reply: 'Game, set, logged! 🎾 I put the $5.50 tennis ball on your Sapphire card.', actions: [{ type: 'add_transaction', accountId: id, date: iso(new Date()), amount: -5.5, description: 'Tennis ball', merchant: '', category: 'sports' }] });
  }
  if (/bonus/i.test(said)) {
    const id = ((system || '').match(/^(\S+) \| [^|\n]+ \| [^|\n]+ \| 4521 \|/m) || [])[1];
    return JSON.stringify({ reply: 'Cha-ching! 💰 $10,000 bonus added to your checking. Look at that net worth go!', actions: [{ type: 'add_transaction', accountId: id, date: iso(new Date()), amount: 10000, description: 'Year-end bonus', merchant: '', category: 'salary' }] });
  }
  const t = new Date();
  const from = new Date(t.getFullYear(), t.getMonth() - 1, 1), to = new Date(t.getFullYear(), t.getMonth(), 0);
  return JSON.stringify({
    reply: `Let's peek at your ${MONTHS[from.getMonth()]} food tab! 🍽️ Here's everything you spent on groceries, restaurants and coffee:`,
    actions: [{ type: 'report', title: `Food · ${MONTHS[from.getMonth()]} ${from.getFullYear()}`, from: iso(from), to: iso(to), kind: 'expense', categories: ['groceries', 'restaurants', 'coffee'], breakdown: 'category' }],
  });
}

const answers = {
  'data:load': () => ({ data: null }),
  'data:save': () => true,
  'ai:status': () => ({ engine: 'claude-code', claudeCode: true, hasKey: false, pref: 'auto', model: '' }),
  'ai:run': (req) => new Promise((r) => setTimeout(() => r(chat(req)), 600)),
  'plaid:status': () => ({ configured: false, env: 'sandbox', items: [] }),
  'prices:quote': () => ({}),
  'prefs:get': () => ({}),
  notify: () => true,
};
const noop = () => {};
contextBridge.exposeInMainWorld('tnetApi', {
  call: async (channel, ...args) => (answers[channel] ? answers[channel](...args) : null),
  win: {
    state: async () => ({ maximized: false, autostart: false, autostartLabel: 'Start with Windows', version: '1.0.0' }),
    setAutostart: async () => false, minimize: noop, maximize: noop, close: noop, attention: noop, onMaximized: noop,
  },
});
// shows the footer's UPDATE TO LATEST button, as in the installed app
contextBridge.exposeInMainWorld('tnetUpdate', { check: async () => ({ current: '1.0.0', latest: '1.0.0', newer: false }) });
