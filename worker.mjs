globalThis.__dirname = '/';
globalThis.__filename = '/index.js';

import { httpServerHandler } from 'cloudflare:node';
import './index.js';

export default httpServerHandler({ port: 3000 });
