import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../server/config/app.js';

test('Shopify app bridge receives the public client ID in the initial HTML', async () => {
  const oldKey = process.env.SHOPIFY_API_KEY;
  const oldSecret = process.env.SHOPIFY_API_SECRET;
  process.env.SHOPIFY_API_KEY = 'public-client-id';
  process.env.SHOPIFY_API_SECRET = 'secret-never-in-html';
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    for (const path of ['/', '/index.html']) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
      const html = await response.text();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.match(html, /<meta name="shopify-api-key" content="public-client-id">/);
      assert.ok(html.indexOf('name="shopify-api-key"') < html.indexOf('shopifycloud/app-bridge.js'));
      assert.doesNotMatch(html, /secret-never-in-html/);
    }
    process.env.SHOPIFY_API_KEY = 'bad"key';
    const html = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
    assert.doesNotMatch(html, /name="shopify-api-key"/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (oldKey === undefined) delete process.env.SHOPIFY_API_KEY; else process.env.SHOPIFY_API_KEY = oldKey;
    if (oldSecret === undefined) delete process.env.SHOPIFY_API_SECRET; else process.env.SHOPIFY_API_SECRET = oldSecret;
  }
});
