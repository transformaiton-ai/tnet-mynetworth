// Gives the page a small, fixed API: its own data, ALO's AI, Plaid, prices and its window.
const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = new Set([
  'data:load', 'data:save', 'data:openFolder',
  'ai:status', 'ai:run', 'ai:setKey', 'prefs:get', 'prefs:set',
  'plaid:status', 'plaid:setKeys', 'plaid:link', 'plaid:cancel', 'plaid:sync', 'plaid:remove',
  'prices:quote', 'notify', 'open:external',
]);

contextBridge.exposeInMainWorld('tnetApi', {
  call: async (channel, ...args) => {
    if (!CHANNELS.has(channel)) throw new Error('unknown call ' + channel);
    const r = await ipcRenderer.invoke(channel, ...args);
    if (!r || !r.ok) throw new Error((r && r.error) || 'failed');
    return r.value;
  },
  win: {
    state: () => ipcRenderer.invoke('win:state'),
    setAutostart: (on) => ipcRenderer.invoke('win:autostart', !!on),
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close'),
    attention: () => ipcRenderer.send('win:attention'),
    onMaximized: (fn) => ipcRenderer.on('win:maximized', (_e, v) => fn(!!v)),
  },
});

// The TNet footer's "UPDATE TO LATEST" button (web/tnet-footer.js; tnet.js does the work). Same in every TNet tool.
contextBridge.exposeInMainWorld('tnetUpdate', { check: (manual) => ipcRenderer.invoke('tnet:update', manual === true) });
