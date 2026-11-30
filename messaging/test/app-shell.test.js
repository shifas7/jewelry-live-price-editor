import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../server/config/app.js';

test('Shopify app bridge receives the public client ID in the initial HTML', async () => {
  const oldKey = process.env.SHOPIFY_API_KEY;
  const oldSecret = process.env.SHOPIFY_API_SECRET;
  const oldHistoryKey = process.env.SMS_HISTORY_SHOPIFY_CLIENT_ID;
  const oldHistorySecret = process.env.SMS_HISTORY_SHOPIFY_CLIENT_SECRET;
  delete process.env.SMS_HISTORY_SHOPIFY_CLIENT_ID;
  delete process.env.SMS_HISTORY_SHOPIFY_CLIENT_SECRET;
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
    process.env.SMS_HISTORY_SHOPIFY_CLIENT_ID = 'separate-history-client';
    process.env.SHOPIFY_API_KEY = 'public-client-id';
    const partial = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
    assert.doesNotMatch(partial, /name="shopify-api-key"/);
    process.env.SMS_HISTORY_SHOPIFY_CLIENT_SECRET = 'separate-history-secret';
    const separate = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
    assert.match(separate, /content="separate-history-client"/);
    assert.doesNotMatch(separate, /separate-history-secret|secret-never-in-html/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (oldKey === undefined) delete process.env.SHOPIFY_API_KEY; else process.env.SHOPIFY_API_KEY = oldKey;
    if (oldSecret === undefined) delete process.env.SHOPIFY_API_SECRET; else process.env.SHOPIFY_API_SECRET = oldSecret;
    if (oldHistoryKey === undefined) delete process.env.SMS_HISTORY_SHOPIFY_CLIENT_ID; else process.env.SMS_HISTORY_SHOPIFY_CLIENT_ID = oldHistoryKey;
    if (oldHistorySecret === undefined) delete process.env.SMS_HISTORY_SHOPIFY_CLIENT_SECRET; else process.env.SMS_HISTORY_SHOPIFY_CLIENT_SECRET = oldHistorySecret;
  }
});
