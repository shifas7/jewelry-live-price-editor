import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readShopifyStaffCredentials } from '../../messaging/src/config.js';

dotenv.config();

/**
 * Create and configure Express app
 */
export function createApp({ beforeJson } = {}) {
  const app = express();

  // Middleware
  app.use(cors());
  // Signed Shopify webhooks must read the original bytes before JSON parsing.
  if (beforeJson) beforeJson(app);
  app.use(express.json());

  // Shopify App Bridge reads its public client ID during page initialization.
  // The secret never appears in the document; authentication remains server-side.
  app.get(['/', '/index.html'], async (_req, res, next) => {
    try {
      const html = await readFile(fileURLToPath(new URL('../../public/index.html', import.meta.url)), 'utf8');
      const { apiKey: key = '' } = readShopifyStaffCredentials();
      const bridge = /^[A-Za-z0-9_-]+$/.test(key)
        ? `<meta name="shopify-api-key" content="${key}"><script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>`
        : '';
      res.set('Cache-Control', 'no-store').type('html').send(html.replace('<!-- SHOPIFY_APP_BRIDGE -->', bridge));
    } catch (error) { next(error); }
  });

  // Serve static files from public directory
  app.use(express.static('public'));

  return app;
}

/**
 * Get server port
 */
export function getPort() {
  return process.env.PORT || 3000;
}

