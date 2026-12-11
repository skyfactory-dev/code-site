import { httpServerHandler } from 'cloudflare:node';

let handler = null;

export default {
  async fetch(request, env, ctx) {
    if (!handler) {
      await import('./index.js');
      handler = httpServerHandler({ port: 3000 });
    }
    return handler.fetch(request, env, ctx);
  }
};
