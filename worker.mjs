
import http from 'node:http';
import { httpServerHandler } from 'cloudflare:node';

let serverReadyPromise = null;

const handler = httpServerHandler({ port: 3000 });

export default {
  async fetch(request, env, ctx) {
    if (!serverReadyPromise) {
      serverReadyPromise = (async () => {
        // 1. Injecter les variables d'environnement et les secrets
        for (const [key, val] of Object.entries(env)) {
          if (typeof val === 'string') {
            process.env[key] = val;
          } else if (val && typeof val.get === 'function') {
            const secret = await val.get();
            process.env[key] = String(secret);
          }
        }

        // 2. Configurer le port
        process.env.PORT = '3000';

        try {
          process.chdir('/tmp');
        } catch (_) {}

        // 3. Attendre le véritable événement "listening"
        let resolveListening;
        let rejectListening;

        const listeningPromise = new Promise((resolve, reject) => {
          resolveListening = resolve;
          rejectListening = reject;
        });

        const originalListen = http.Server.prototype.listen;

        http.Server.prototype.listen = function (...args) {
          // Ne capturer que le premier serveur
          http.Server.prototype.listen = originalListen;

          try {
            const result = originalListen.apply(this, args);

            this.once('listening', resolveListening);
            this.once('error', rejectListening);

            return result;
          } catch (error) {
            rejectListening(error);
            throw error;
          }
        };

        try {
          await import('./index.js');
          await listeningPromise;
        } catch (error) {
          http.Server.prototype.listen = originalListen;
          throw error;
        }
      })();
    }

    await serverReadyPromise;

    return handler.fetch(request, env, ctx);
  }
};
