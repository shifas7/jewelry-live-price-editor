import { createHash } from 'node:crypto';

export const testSmsOrder = {
  name: 'TEST1001',
  shippingAddress: { firstName: 'Test', lastName: 'Customer' },
};
const testTracking = { carrier: 'Test Courier', trackingNumber: '1000000000' };
const requestIdPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

export function testSmsOptions(config, repository) {
  if (!repository.messages || !config.testSmsRecipient || config.dryRun) {
    return { recipientLast4: null, templates: [] };
  }
  const templates = [];
  if (config.orderSms) templates.push('order_confirmation');
  if (config.trackingSms) templates.push('tracking');
  return { recipientLast4: config.testSmsRecipient.slice(-4), templates };
}

export function createTestSmsHandler({ config, repository }) {
  return async (req, res) => {
    const { kind, requestId } = req.body || {};
    if (!req.is('application/json') || typeof requestId !== 'string' || !requestIdPattern.test(requestId)
      || !['order_confirmation', 'tracking'].includes(kind)
      || Object.keys(req.body).some(key => key !== 'kind' && key !== 'requestId')) {
      return res.status(400).json({ error: 'invalid_test_sms_request' });
    }
    if (!testSmsOptions(config, repository).templates.includes(kind)) {
      return res.status(409).json({ error: 'test_sms_unavailable' });
    }

    // One queued test per shop per minute, including concurrent submissions.
    const minute = Math.floor(Date.now() / 60000);
    const dedupeKey = createHash('sha256').update(`manual-sms-test:${config.shop}:${minute}`).digest('hex');
    const result = await repository.enqueue({
      shop: config.shop,
      deliveryId: `manual-sms-test:${requestId.toLowerCase()}`,
      topic: 'manual_sms_test',
      jobs: [{
        kind, dedupeKey,
        payload: { testRecipient: config.testSmsRecipient, ...(kind === 'tracking' ? testTracking : {}) },
      }],
    });
    if (result.duplicate) return res.json({ status: 'already_submitted' });
    if (!result.queued) return res.status(429).json({ error: 'test_sms_rate_limited' });
    return res.status(202).json({ status: 'queued' });
  };
}
