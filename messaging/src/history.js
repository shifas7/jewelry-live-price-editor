import { jwtVerify } from 'jose';

const allowedStatuses = ['pending', 'processing', 'accepted', 'failed', 'uncertain', 'dry_run', 'skipped'];
const templateNames = { order_confirmation: 'Order confirmation', tracking: 'Shipment tracking' };

export function requireShopifyStaff({ apiKey, apiSecret, shop }) {
  return async (req, res, next) => {
    try {
      const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(req.get('authorization') || '')?.[1];
      if (!token || !apiKey || !apiSecret || !shop) throw new Error('missing authentication');
      const { payload } = await jwtVerify(token, new TextEncoder().encode(apiSecret), { algorithms: ['HS256'], audience: apiKey, requiredClaims: ['exp', 'nbf', 'iss', 'dest', 'sub'] });
      const dest = new URL(payload.dest); const issuer = new URL(payload.iss);
      if (dest.protocol !== 'https:' || dest.hostname !== shop || dest.port || dest.username || dest.password || dest.pathname !== '/' || dest.search || dest.hash || issuer.protocol !== 'https:' || issuer.hostname !== shop || issuer.port || issuer.username || issuer.password || issuer.pathname !== '/admin' || issuer.search || issuer.hash || typeof payload.sub !== 'string' || !payload.sub) throw new Error('invalid shop');
      next();
    } catch { res.status(401).json({ error: 'shopify_session_required' }); }
  };
}

export function createHistoryHandlers({ repository }) {
  return async (req, res) => {
    try {
      if (!repository.messages) return res.status(503).json({ error: 'history_unavailable' });
      const page = Number(req.query.page || 1); const limit = 25;
      if (!Number.isInteger(page) || page < 1 || page > 10000) return res.status(400).json({ error: 'invalid_page' });
      const { status = '', kind = '', search = '', from = '', to = '' } = req.query;
      if ([status, kind, search, from, to].some(x => typeof x !== 'string') || search.length > 80 || (status && !allowedStatuses.includes(status)) || (kind && !Object.hasOwn(templateNames, kind))) return res.status(400).json({ error: 'invalid_filter' });
      const date = {};
      for (const [value, key] of [[from, '$gte'], [to, '$lt']]) {
        if (!value) continue;
        const validDay = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
        if (!validDay) return res.status(400).json({ error: 'invalid_date' });
        const d = new Date(`${value}T00:00:00+05:30`); if (key === '$lt') d.setUTCDate(d.getUTCDate() + 1); date[key] = d;
      }
      if (date.$gte && date.$lt && date.$gte >= date.$lt) return res.status(400).json({ error: 'invalid_date_range' });
      const base = Object.keys(date).length ? { created_at: date } : {};
      const filter = { ...base, ...(status ? { status } : {}), ...(kind ? { kind } : {}) };
      if (search) {
        const text = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.$or = ['details.order_name', 'details.recipient', 'details.template_id', 'recipient_last4']
          .map(key => ({ [key]: { $regex: text, $options: 'i' } }));
        const orderId = /^(?:gid:\/\/shopify\/Order\/)?(\d+)$/.exec(search)?.[1];
        if (orderId) filter.$or.push({ 'payload.orderId': `gid://shopify/Order/${orderId}` });
      }
      const [rows, total, grouped] = await Promise.all([
        repository.messages.find(filter).sort({ created_at: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
        repository.messages.countDocuments(filter),
        repository.messages.aggregate([{ $match: base }, { $group: { _id: '$status', count: { $sum: 1 } } }]).toArray(),
      ]);
      const counts = Object.fromEntries(allowedStatuses.map(s => [s, 0])); for (const item of grouped) if (Object.hasOwn(counts, item._id)) counts[item._id] = item.count;
      const messages = rows.map(row => ({
        id: String(row._id), kind: row.kind, templateName: templateNames[row.kind] || 'Unknown',
        templateId: row.details?.template_id || null, sender: row.details?.sender || null,
        orderName: row.details?.order_name || null, orderId: row.payload?.orderId || null,
        recipient: row.details?.recipient || null, recipientLast4: row.recipient_last4 || row.payload?.testRecipient?.slice(-4) || null,
        message: row.details?.message || null, carrier: row.payload?.carrier || null,
        trackingNumber: row.payload?.trackingNumber || null,
        manualTest: Boolean(row.payload?.testRecipient),
        status: row.status, deliveryStatus: 'unknown', errorCode: row.error_code || null,
        attempts: row.attempts || 0, createdAt: row.created_at, completedAt: row.completed_at || null,
        history: row.history || [],
      }));
      res.set('Cache-Control', 'no-store').json({ page, pageSize: limit, total, counts, messages });
    } catch { res.status(503).json({ error: 'history_unavailable' }); }
  };
}
