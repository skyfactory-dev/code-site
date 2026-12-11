import { httpServerHandler } from 'cloudflare:node';

let loaded = false;
const handler = httpServerHandler({ port: 3000 });

export default {
  async fetch(request, env, ctx) {
    if (!loaded) {
      // 1. Injecter les secrets classiques (strings) ET les Secrets Store (.get())
      for (const [key, val] of Object.entries(env)) {
        if (typeof val === 'string') {
          process.env[key] = val;
        } else if (val && typeof val.get === 'function') {
          // Support du Cloudflare Secrets Store
          process.env[key] = await val.get();
        }
      }

      // 2. Forcer le répertoire courant vers /tmp (seul dossier inscriptible)
      if (typeof process.chdir === 'function') {
        try { process.chdir('/tmp'); } catch (_) {}
      }

      await import('./index.js');
      loaded = true;
    }
    return handler.fetch(request, env, ctx);
  }
};
