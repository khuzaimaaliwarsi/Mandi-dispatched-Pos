import { createApp } from '../backend/src/app.js';
import { loadEnv } from '../backend/src/config/env.js';

let cachedApp = null;

function getApp() {
  if (!cachedApp) {
    const env = loadEnv();
    cachedApp = createApp({ env });
  }
  return cachedApp;
}

export default function handler(req, res) {
  const app = getApp();
  return app(req, res);
}
