import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { createMessagingApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { processOne } from '../src/worker.js';

test('manual SMS requires staff auth, a live enabled template and the configured recipient', async t => {
  const config = {
    shop: 'example.myshopify.com', testSmsRecipient: '9876543210',
    orderSms: true, trackingSms: false, dryRun: false,
  };
  const staffAuth = { apiKey: 'test-client', apiSecret: 'test-secret' };
  const jobs = new Map();
  const receipts = new Set();
  const repository = {
    messages: {},
    async enqueue({ deliveryId, jobs: [job] }) {
      if (receipts.has(deliveryId)) return { duplicate: true, queued: 0 };
      receipts.add(deliveryId);
      if (jobs.has(job.dedupeKey)) return { duplicate: false, queued: 0 };
      jobs.set(job.dedupeKey, job);
      return { duplicate: false, queued: 1 };
    },
  };
  const server = createMessagingApp({ config, repository, staffAuth }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/test-sms`;
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({
    iss: `https://${config.shop}/admin`, dest: `https://${config.shop}`, aud: staffAuth.apiKey,
    sub: '42', nbf: now - 1, exp: now + 60,
  }).setProtectedHeader({ alg: 'HS256' }).sign(new TextEncoder().encode(staffAuth.apiSecret));
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const post = (body, requestHeaders = headers) => fetch(url, {
    method: 'POST', headers: requestHeaders, body: JSON.stringify(body),
  });
  const input = { kind: 'order_confirmation', requestId: randomUUID() };
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await post(input, { 'Content-Type': 'application/json' })).status, 401);
  assert.deepEqual(await (await fetch(url, { headers })).json(), {
    recipientLast4: '3210', templates: ['order_confirmation'],
  });
  assert.equal((await post({ ...input, recipient: '8765432109' })).status, 400);
  assert.equal((await post({ ...input, kind: 'tracking' })).status, 409);
  config.dryRun = true;
  assert.equal((await post(input)).status, 409);
  config.dryRun = false;
  assert.equal(jobs.size, 0);
  t.mock.method(Date, 'now', () => now * 1000);
  const sends = await Promise.all([post(input), post(input)]);
  assert.deepEqual(sends.map(response => response.status).sort(), [200, 202]);
  assert.equal((await post({ ...input, requestId: randomUUID() })).status, 429);
  assert.deepEqual([...jobs.values()].map(job => job.payload), [{ testRecipient: '9876543210' }]);
});

test('invalid test recipient leaves notifications usable and recipient changes stop queued tests', async () => {
  assert.equal(readConfig({ SMS_TEST_RECIPIENT: '+91 98765 43210' }, { requireDatabase: false }).testSmsRecipient, '9876543210');
  assert.equal(readConfig({ SMS_TEST_RECIPIENT: 'wrong' }, { requireDatabase: false }).testSmsRecipient, '');
  let completion;
  await processOne({
    config: { orderSms: true, dryRun: false, testSmsRecipient: '8765432109' },
    repository: {
      recoverExpired: async () => {},
      claim: async () => ({ id: 'test', kind: 'order_confirmation', payload: { testRecipient: '9876543210' } }),
      finish: async (_id, result) => { completion = result; },
    },
    shopify: { order: async () => assert.fail('Manual test must never read a Shopify order') },
    telinfy: { sendSms: async () => assert.fail('Test recipient changed') },
    logger: { info() {} },
  });
  assert.equal(completion?.status, 'skipped');
  assert.equal(completion?.errorCode, 'test_sms_unavailable');
});

test('manual tests reuse a single configured recipient or use the dedicated override', () => {
  const read = env => readConfig(env, { requireDatabase: false });
  const single = { MESSAGE_RECIPIENT_ALLOWLIST: '+91 98765 43210' };
  assert.equal(read(single).testSmsRecipient, '9876543210');
  assert.equal(read({ ...single, SMS_TEST_RECIPIENT: '8765432109' }).testSmsRecipient, '8765432109');
  assert.equal(read({ ...single, SMS_TEST_RECIPIENT: 'invalid' }).testSmsRecipient, '');
  assert.equal(read({ MESSAGE_RECIPIENT_ALLOWLIST: '9876543210,8765432109' }).testSmsRecipient, '');
  assert.deepEqual(read(single).recipientAllowlist, ['+91 98765 43210']);
});
