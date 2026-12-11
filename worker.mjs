import http from 'node:http';
import { httpServerHandler } from 'cloudflare:node';

let serverReadyPromise = null;
const handler = httpServerHandler({ port: 3000 });

export default {
  async fetch(request, env, ctx) {
    if (!serverReadyPromise) {
      serverReadyPromise = (async () => {
        // 1. Injecter les secrets classiques et Secrets Store
        for (const [key, val] of Object.entries(env)) {
          if (typeof val === 'string') {
            process.env[key] = val;
          } else if (val && typeof val.get === 'function') {
            process.env[key] = await val.get();
          }
        }

        // 2. Forcer le port 3000 et le dossier /tmp
        process.env.PORT = '3000';
        try { process.chdir('/tmp'); } catch (_) {}

        // 3. Attendre l'appel réel à server.listen()
        const listeningPromise = new Promise((resolve) => {
          const origListen = http.Server.prototype.listen;
          http.Server.prototype.listen = function (...args) {
            http.Server.prototype.listen = origListen;
            const res = origListen.apply(this, args);
            resolve();
            return res;
          };
        });

        await import('./index.js');
        await listeningPromise;
      })();
    }

    await serverReadyPromise;
    return handler.fetch(request, env, ctx);
  }
};
