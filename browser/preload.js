// Skweby Browser — preload du chrome UI (pont sécurisé contextBridge).
// Les pages web elles-mêmes n'ont AUCUN accès à cette API.
const { contextBridge, ipcRenderer } = require("electron");

const subscribe = (channel, cb) => {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("skweby", {
  // état / événements
  getState: () => ipcRenderer.invoke("skw:getState"),
  onTabs: (cb) => subscribe("skw:tabs", cb),
  onDownloads: (cb) => subscribe("skw:downloads", cb),
  onFind: (cb) => subscribe("skw:find", cb),
  onFindBar: (cb) => subscribe("skw:findbar", cb),
  onMenu: (cb) => subscribe("skw:menu", cb),

  // onglets & navigation
  createTab: (url) => ipcRenderer.invoke("skw:createTab", url || ""),
  closeTab: (id) => ipcRenderer.invoke("skw:closeTab", id),
  switchTab: (id) => ipcRenderer.invoke("skw:switchTab", id),
  reopenTab: () => ipcRenderer.invoke("skw:reopenTab"),
  navigate: (url) => ipcRenderer.invoke("skw:navigate", url),
  back: () => ipcRenderer.invoke("skw:back"),
  forward: () => ipcRenderer.invoke("skw:forward"),
  reload: () => ipcRenderer.invoke("skw:reload"),
  stop: () => ipcRenderer.invoke("skw:stop"),
  home: () => ipcRenderer.invoke("skw:home"),
  cycle: (dir) => ipcRenderer.invoke("skw:cycle", dir),

  // favoris / historique / téléchargements / paramètres
  bookmarks: {
    list: () => ipcRenderer.invoke("skw:bookmarks:list"),
    add: (b) => ipcRenderer.invoke("skw:bookmarks:add", b),
    remove: (url) => ipcRenderer.invoke("skw:bookmarks:remove", url),
    update: (url, patch) => ipcRenderer.invoke("skw:bookmarks:update", url, patch),
  },
  history: {
    list: () => ipcRenderer.invoke("skw:history:list"),
    clear: () => ipcRenderer.invoke("skw:history:clear"),
    remove: (url) => ipcRenderer.invoke("skw:history:remove", url),
  },
  downloads: {
    list: () => ipcRenderer.invoke("skw:downloads:list"),
    pause: (id) => ipcRenderer.invoke("skw:downloads:pause", id),
    resume: (id) => ipcRenderer.invoke("skw:downloads:resume", id),
    cancel: (id) => ipcRenderer.invoke("skw:downloads:cancel", id),
    remove: (id) => ipcRenderer.invoke("skw:downloads:remove", id),
    clear: () => ipcRenderer.invoke("skw:downloads:clear"),
    open: (id) => ipcRenderer.invoke("skw:downloads:open", id),
    showInFolder: (id) => ipcRenderer.invoke("skw:downloads:show", id),
  },
  settings: {
    get: () => ipcRenderer.invoke("skw:settings:get"),
    set: (patch) => ipcRenderer.invoke("skw:settings:set", patch),
  },

  // confidentialité
  cookies: {
    clear: () => ipcRenderer.invoke("skw:cookies:clear"),
  },
  cache: {
    clear: () => ipcRenderer.invoke("skw:cache:clear"),
  },

  // fenêtre
  newWindow: () => ipcRenderer.invoke("skw:newWindow"),
  newPrivateWindow: () => ipcRenderer.invoke("skw:newPrivateWindow"),
  fullscreen: (on) => ipcRenderer.invoke("skw:fullscreen", on),
  focusAddress: () => ipcRenderer.invoke("skw:focusAddress"),

  // page active
  find: (text, forward) => ipcRenderer.invoke("skw:find", text, forward),
  stopFind: () => ipcRenderer.invoke("skw:stopFind"),
  zoom: (dir) => ipcRenderer.invoke("skw:zoom", dir),
  zoomReset: () => ipcRenderer.invoke("skw:zoomReset"),
  devtools: () => ipcRenderer.invoke("skw:devtools"),
});
