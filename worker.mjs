import { httpServerHandler } from 'cloudflare:node';

let loaded = false;
const handler = httpServerHandler({ port: 3000 });

export default {
  async fetch(request, env, ctx) {
    if (!loaded) {
      await import('./index.js');
      loaded = true;
    }
    return handler.fetch(request, env, ctx);
  }
};
