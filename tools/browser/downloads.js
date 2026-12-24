// Skweby Browser — téléchargements via les événements natifs Chromium/Electron.
const path = require("path");
const { shell, dialog, app } = require("electron");
const storage = require("./storage");

class DownloadsManager {
  constructor(session) {
    this.session = session;
    this.items = new Map(); // id -> { id, url, filename, path, size, received, state, paused, error, time }
    this.raw = new Map(); // id -> DownloadItem (Electron)
    this.onChange = () => {};
    session.on("will-download", (event, item, webContents) => this._onWillDownload(event, item, webContents));
  }

  list() {
    return Array.from(this.items.values())
      .sort((a, b) => b.time - a.time)
      .slice(0, 200);
  }

  _item(id) {
    return this.raw.get(id) || null;
  }

  _onWillDownload(event, item, _webContents) {
    const settings = storage.loadSettings();
    const savePath = item.getSavePath();
    let finalPath = savePath || item.getFilename();
    if (settings.downloadDir) {
      finalPath = path.join(settings.downloadDir, item.getFilename());
      item.setSavePath(finalPath);
    }
    if (settings.askWhereToSave) {
      const win = _webContents ? _webContents.getOwnerBrowserWindow() : null;
      const r = dialog.showSaveDialogSync(win, {
        title: "Enregistrer sous",
        defaultPath: finalPath,
      });
      if (!r) {
        event.preventDefault();
        return;
      }
      finalPath = r;
      item.setSavePath(finalPath);
    }
    const id = "dl" + Date.now() + Math.floor(Math.random() * 999);
    const entry = {
      id,
      url: item.getURL(),
      filename: item.getFilename(),
      path: finalPath,
      size: 0,
      received: 0,
      state: "progressing",
      paused: false,
      error: "",
      time: Date.now(),
    };
    this.items.set(id, entry);
    this.raw.set(id, item);
    this.onChange(this.list());

    item.on("updated", (_e, state) => {
      entry.received = item.getReceivedBytes();
      entry.size = item.getTotalBytes();
      entry.state = state; // 'progressing' | 'interrupted'
      entry.paused = item.isPaused();
      entry.error = state === "interrupted" ? item.getLastError() || "interrompu" : "";
      this.onChange(this.list());
    });
    item.on("done", (_e, state) => {
      entry.state = state; // 'completed' | 'cancelled' | 'interrupted'
      entry.received = item.getReceivedBytes();
      entry.size = item.getTotalBytes();
      entry.error = state === "interrupted" ? item.getLastError() || "interrompu" : "";
      entry.paused = false;
      this.onChange(this.list());
      // Persistance des fichiers terminés
      if (state === "completed") {
        const dl = storage.loadDownloads();
        dl.unshift({ id: entry.id, url: entry.url, filename: entry.filename, path: entry.path, size: entry.size, time: entry.time });
        storage.saveDownloads(dl.slice(0, 200));
      }
    });
  }

  pause(id) {
    const item = this._item(id);
    if (item && !item.isPaused()) item.pause();
  }
  resume(id) {
    const item = this._item(id);
    if (item && item.isPaused()) item.resume();
  }
  cancel(id) {
    const item = this._item(id);
    if (item) item.cancel();
  }
  remove(id) {
    this.items.delete(id);
    this.raw.delete(id);
    this.onChange(this.list());
  }
  clearFinished() {
    for (const [id, e] of this.items) if (e.state !== "progressing") { this.items.delete(id); this.raw.delete(id); }
    this.onChange(this.list());
  }
  open(id) {
    const e = this.items.get(id);
    if (e && e.state === "completed" && e.path) shell.openPath(e.path);
  }
  showInFolder(id) {
    const e = this.items.get(id);
    if (e && e.path) shell.showItemInFolder(e.path);
  }
}

module.exports = { DownloadsManager };
