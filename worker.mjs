import { httpServerHandler } from 'cloudflare:node';

let loaded = false;
const handler = httpServerHandler({ port: 3000 });

export default {
  async fetch(request, env, ctx) {
    try {
      if (!loaded) {
        Object.assign(process.env, env);
        await import('./index.js');
        loaded = true;
      }
      return await handler.fetch(request, env, ctx);
    } catch (err) {
      return new Response(`Erreur Worker : ${err.stack || err.message}`, {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  }
};
