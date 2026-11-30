import test from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { createMessagingApp } from '../src/app.js';

const secret = 'history-test-secret';
const config = { shop:'example.myshopify.com', webhookSecret:'different-secret' };
const auth = { apiKey:'test-client', apiSecret:secret };
async function token(overrides = {}, key = secret) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss:'https://example.myshopify.com/admin', dest:'https://example.myshopify.com', aud:'test-client', sub:'42', nbf:now-5, exp:now+60, ...overrides }).setProtectedHeader({alg:'HS256'}).sign(new TextEncoder().encode(key));
}
test('history requires a valid Shopify staff session and returns only stored information', async () => {
  const row = { _id:'job', kind:'tracking', status:'accepted', attempts:1, created_at:new Date('2026-11-01T00:00:00Z'), payload:{orderId:'gid://shopify/Order/123'}, details:{recipient:'9876543210',message:'Example',template_id:'123'} };
  const calls = [];
  const repository = { ready:async()=>{}, messages: { find(f){calls.push(f);return {sort(){return this},skip(){return this},limit(){return this},async toArray(){return [row]}}},async countDocuments(){return 1},aggregate(){return {async toArray(){return [{_id:'accepted',count:1}]}}} } };
  const server=createMessagingApp({config,repository,staffAuth:auth,logger:{error(){}}}).listen(0,'127.0.0.1'); await new Promise(r=>server.once('listening',r));
  const url=`http://127.0.0.1:${server.address().port}/api/history`;
  try {
    assert.equal((await fetch(url)).status,401);
    for(const bad of [await token({},'wrong-secret'),await token({aud:'wrong'}),await token({dest:'https://other.myshopify.com'}),await token({iss:'https://other.myshopify.com/admin'}),await token({sub:''}),await token({exp:1}),await token({nbf:Math.floor(Date.now()/1000)+100})]) assert.equal((await fetch(url,{headers:{Authorization:`Bearer ${bad}`}})).status,401);
    const good=await token(); let r=await fetch(`${url}?search=%5Btest`,{headers:{Authorization:`Bearer ${good}`}}); assert.equal(r.status,200); assert.equal(r.headers.get('cache-control'),'no-store'); const body=await r.json(); assert.equal(body.messages[0].recipient,'9876543210'); assert.equal(body.messages[0].deliveryStatus,'unknown'); assert.equal(body.counts.accepted,1); assert.equal(calls[0].$or[0]['details.order_name'].$regex,'\\[test');
    assert.equal((await fetch(`${url}?status=invalid`,{headers:{Authorization:`Bearer ${good}`}})).status,400);
    assert.equal((await fetch(`${url}?from=2026-02-30`,{headers:{Authorization:`Bearer ${good}`}})).status,400);
    for (const search of ['123', 'gid://shopify/Order/123']) {
      const response = await fetch(`${url}?search=${encodeURIComponent(search)}`, { headers: { Authorization: `Bearer ${good}` } });
      assert.equal(response.status, 200);
      const { messages: [stored] } = await response.json();
      assert.equal(stored.orderName, null);
      assert.equal(stored.orderId, 'gid://shopify/Order/123');
      assert.deepEqual(calls.at(-1).$or.at(-1), { 'payload.orderId': stored.orderId });
    }
  } finally {await new Promise(r=>server.close(r));}
});
