function SmsHistoryTab() {
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [filters, setFilters] = React.useState({ from: '', to: '', kind: '', status: '', search: '' });
  const [applied, setApplied] = React.useState(filters);
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState(null);
  React.useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true); setError('');
      try {
        if (window.top === window.self) throw new Error('Open Jewelry Price Manager from Shopify Admin to view SMS history.');
        if (!window.shopify?.idToken) {
          const response = await fetch('/messaging/app-config');
          if (!response.ok) throw new Error('Messaging service is unavailable.');
          const { apiKey } = await response.json();
          if (!apiKey) throw new Error('Shopify app authentication is not configured.');
          let meta = document.querySelector('meta[name="shopify-api-key"]');
          if (!meta) { meta = document.createElement('meta'); meta.name = 'shopify-api-key'; document.head.appendChild(meta); }
          meta.content = apiKey;
          await new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = 'https://cdn.shopify.com/shopifycloud/app-bridge.js'; script.onload = resolve; script.onerror = reject; document.head.appendChild(script); });
        }
        if (!window.shopify?.idToken) throw new Error('Shopify staff authentication is unavailable. Open this app from Shopify Admin.');
        const token = await window.shopify.idToken();
        const params = new URLSearchParams({ ...applied, page: String(page) });
        const response = await fetch(`/messaging/api/history?${params}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (response.status === 401) throw new Error('Your Shopify session could not be verified. Reopen the app in Shopify Admin.');
        if (!response.ok) throw new Error('SMS history is temporarily unavailable.');
        const result = await response.json(); if (!cancelled) setData(result);
      } catch (e) { if (!cancelled) { setData(null); setError(e.message || 'Could not load SMS history.'); } }
      finally { if (!cancelled) setLoading(false); }
    }
    load(); return () => { cancelled = true; };
  }, [applied, page]);
  const label = s => ({ accepted: 'Accepted by Telinfy', processing: 'Processing', pending: 'Pending', failed: 'Failed', uncertain: 'Uncertain', dry_run: 'Dry run', skipped: 'Skipped' }[s] || s);
  const date = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Unavailable';
  const field = (name, value) => <p><strong>{name}:</strong> {value || 'Unavailable'}</p>;
  return <div className="sms-history">
    <div className="sms-heading"><div><h2>SMS History</h2><p>Messages sent by this service. Times are shown in India time.</p></div><a href="https://hub.telinfy.com/" target="_blank" rel="noreferrer">Open Telinfy Reports ↗</a></div>
    <p>Accepted means Telinfy accepted the request; delivery has not been verified. Older messages may have missing details.</p>
    <form className="sms-filters" onSubmit={e => { e.preventDefault(); setPage(1); setSelected(null); setApplied({ ...filters }); }}>
      <label>From <input type="date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })}/></label>
      <label>To <input type="date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })}/></label>
      <label>Type <select value={filters.kind} onChange={e => setFilters({ ...filters, kind: e.target.value })}><option value="">All</option><option value="order_confirmation">Order confirmation</option><option value="tracking">Tracking</option></select></label>
      <label>Status <select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value })}><option value="">All</option>{['pending','processing','accepted','failed','uncertain','skipped','dry_run'].map(s => <option key={s} value={s}>{label(s)}</option>)}</select></label>
      <label>Search <input placeholder="Order, phone or template ID" value={filters.search} maxLength="80" onChange={e => setFilters({ ...filters, search: e.target.value })}/></label>
      <button type="submit">Apply filters</button>
    </form>
    {error && <p role="alert" className="sms-error">{error}</p>}
    {loading && <p>Loading SMS history…</p>}
    {data && <><div className="sms-counts"><div><strong>{Object.values(data.counts).reduce((a,b) => a + b, 0)}</strong><span>Total in date range</span></div>{Object.entries(data.counts).map(([s,n]) => <div key={s}><strong>{n}</strong><span>{label(s)}</span></div>)}<div><strong>—</strong><span>Delivered: unknown</span></div></div>
      <p>{data.total} matching messages</p><div className="sms-table-wrap"><table className="sms-table"><thead><tr><th>Date</th><th>Order</th><th>Phone</th><th>Template</th><th>Status</th><th>Details</th></tr></thead><tbody>{data.messages.map(m => <tr key={m.id}><td>{date(m.createdAt)}</td><td>{m.orderName || 'Unavailable'}</td><td>{m.recipient || (m.recipientLast4 ? `•••• ${m.recipientLast4}` : 'Unavailable')}</td><td>{m.templateName}</td><td>{label(m.status)}</td><td><button onClick={() => setSelected(m)}>View</button></td></tr>)}</tbody></table></div>
      {data.messages.length === 0 && <p>No messages found for these filters.</p>}
      <div className="sms-pagination"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page}</span><button disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Next</button></div>
      {selected && <section className="sms-details"><h3>Message details</h3><button onClick={() => setSelected(null)}>Close</button>{field('Order', selected.orderName || selected.orderId)}{field('Phone', selected.recipient || (selected.recipientLast4 && `•••• ${selected.recipientLast4}`))}{field('Template', selected.templateName)}{field('Template ID', selected.templateId)}{field('Sender', selected.sender)}{field('Message', selected.message)}{field('Status', label(selected.status))}{field('Delivery', 'Unknown — check Telinfy Reports')}{field('Error', selected.errorCode)}{field('Attempts', String(selected.attempts))}{field('Created', date(selected.createdAt))}{field('Completed', selected.completedAt && date(selected.completedAt))}{selected.kind === 'tracking' && <>{field('Courier', selected.carrier)}{field('Tracking number', selected.trackingNumber)}</>}<h4>Processing history</h4>{selected.history.length ? <ul>{selected.history.map((h,i) => <li key={i}>{date(h.at)} — {label(h.status)} {h.error_code ? `(${h.error_code})` : ''}</li>)}</ul> : <p>No detailed history was recorded for this message.</p>}</section>}
    </>}
  </div>;
}
window.SmsHistoryTab = SmsHistoryTab;
