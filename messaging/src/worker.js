import { IntegrationError } from './errors.js';
import { indianMobile, orderRecipient } from './phone.js';
import { orderMessage, trackingMessage } from './templates.js';
import { validateLiveSms } from './sms-readiness.js';
import { testSmsOrder } from './test-sms.js';

export async function processOne({ config, repository, shopify, telinfy, logger = console }) {
  await repository.recoverExpired(config.leaseSeconds);
  const job = await repository.claim();
  if (!job) return false;
  const isOrder = job.kind === 'order_confirmation';
  const manualTest = job.payload?.testRecipient !== undefined;
  let recipientLast4 = null;
  const details = { template_id: isOrder ? config.orderTemplateId : config.trackingTemplateId, sender: config.sender };
  let completion;
  try {
    const enabled = isOrder ? config.orderSms : job.kind === 'tracking' && config.trackingSms;
    if (!enabled) throw new IntegrationError('feature_disabled', { disposition: 'skipped' });
    if (manualTest && (!config.testSmsRecipient || job.payload.testRecipient !== config.testSmsRecipient || config.dryRun)) {
      throw new IntegrationError('test_sms_unavailable', { disposition: 'skipped' });
    }
    const order = manualTest ? testSmsOrder : await shopify.order(job.payload.orderId);
    details.order_name = order.name || null;
    if (order.cancelledAt) throw new IntegrationError('order_cancelled', { disposition: 'skipped' });
    if (order.test && !config.allowTestOrders) throw new IntegrationError('test_order_disabled', { disposition: 'skipped' });
    const recipient = manualTest ? config.testSmsRecipient : orderRecipient(order);
    recipientLast4 = recipient.slice(-4);
    details.recipient = recipient;
    if (!manualTest && config.recipientAllowlist.length && !config.recipientAllowlist.map(indianMobile).includes(recipient)) {
      throw new IntegrationError('recipient_not_allowlisted', { disposition: 'skipped' });
    }
    const text = isOrder ? orderMessage(order) : trackingMessage(order, job.payload);
    details.message = text;
    if (config.dryRun) completion = { status: 'dry_run' };
    else {
      await validateLiveSms(manualTest ? { ...config, orderSms: isOrder, trackingSms: !isOrder } : config, telinfy);
      const result = await telinfy.sendSms({ recipient, sender: config.sender,
        templateId: details.template_id, text });
      completion = { status: 'accepted', providerIds: result.providerIds };
    }
  } catch (error) {
    if (error instanceof IntegrationError) {
      const retry = error.disposition === 'retry' && job.attempts < config.maxAttempts;
      completion = { status: retry ? 'pending' : error.disposition === 'retry' ? 'failed' : error.disposition,
        errorCode: error.code, retryAfterSeconds: error.retryAfterSeconds ?? Math.min(300, 10 * 2 ** job.attempts) };
    } else completion = { status: 'uncertain', errorCode: 'unexpected_processing_error' };
  }
  // Keep this outside the send catch: failure to persist acceptance must leave the
  // lease for recovery, rather than converting an already-sent SMS to a retry.
  await repository.finish(job.id, { ...completion, recipientLast4, details });
  logger.info(JSON.stringify({ event: 'message_processed', jobId: job.id, kind: job.kind, status: completion.status, errorCode: completion.errorCode }));
  return true;
}
