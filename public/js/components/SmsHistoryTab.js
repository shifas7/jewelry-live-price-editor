const smsStatusLabels = {
  accepted: 'Accepted by Telinfy',
  failed: 'Failed',
  skipped: 'Skipped',
  pending: 'Pending',
  processing: 'Processing',
  uncertain: 'Uncertain',
  dry_run: 'Dry run',
};

const smsEmptyFilters = { from: '', to: '', kind: '', status: '', search: '' };
const smsTestTemplates = { order_confirmation: 'Order confirmation', tracking: 'Shipment tracking' };
const smsDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
});
const smsTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true,
});
const smsNumber = new Intl.NumberFormat('en-IN');

function smsTimestamp(value) {
  return value ? `${smsDate.format(new Date(value))} · ${smsTime.format(new Date(value))}` : 'Unavailable';
}

function smsRecipient(message) {
  return message.recipient || (message.recipientLast4 && `•••• ${message.recipientLast4}`);
}

function smsOrderReference(message) {
  if (message.manualTest) return 'Test SMS';
  if (message.orderName) return message.orderName;
  const id = /^(?:gid:\/\/shopify\/Order\/)?(\d+)$/.exec(String(message.orderId || ''))?.[1];
  return id ? `Shopify order ID ${id}` : null;
}

function SmsStatus({ status }) {
  return <span className="sms-status" data-status={status}>{smsStatusLabels[status] || status}</span>;
}

function SmsMessageDetails({ message, onClose }) {
  const dialog = React.useRef(null);
  React.useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  const fields = [
    ['Recipient', smsRecipient(message)],
    ['Template', message.templateName],
    ['Template ID', message.templateId],
    ['Sender', message.sender],
    ['Created', smsTimestamp(message.createdAt)],
    ['Completed', message.completedAt && smsTimestamp(message.completedAt)],
    ['Attempts', smsNumber.format(message.attempts)],
    ['Delivery', 'Unverified'],
  ];
  if (message.kind === 'tracking') {
    fields.push(['Courier', message.carrier], ['Tracking number', message.trackingNumber]);
  }

  return <dialog
    ref={dialog}
    className="sms-drawer"
    aria-labelledby="sms-detail-title"
    onClose={onClose}
    onClick={event => { if (event.target === event.currentTarget) dialog.current.close(); }}
  >
    <div className="sms-drawer-inner">
      <header className="sms-drawer-header">
        <div>
          <h3 id="sms-detail-title">Message details</h3>
          <p>{smsOrderReference(message) || 'Order unavailable'}</p>
        </div>
        <button type="button" className="sms-button sms-close" aria-label="Close message details" autoFocus onClick={() => dialog.current.close()}>×</button>
      </header>
      <div className="sms-drawer-body">
        <SmsStatus status={message.status} />
        {message.errorCode && <div className="sms-issue">
          <span>Recorded reason</span>
          <code>{message.errorCode}</code>
        </div>}
        <dl className="sms-detail-fields">
          {fields.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value || 'Unavailable'}</dd></div>)}
        </dl>
        <section>
          <h4>SMS text</h4>
          <p className="sms-message-copy">{message.message || 'Message text unavailable.'}</p>
        </section>
        <section>
          <h4>Processing history</h4>
          {message.history.length ? <ol className="sms-timeline">
            {message.history.slice().reverse().map((entry, index) => <li key={index}>
              <time dateTime={entry.at}>{smsTimestamp(entry.at)}</time>
              <SmsStatus status={entry.status} />
              {entry.error_code && <code>{entry.error_code}</code>}
            </li>)}
          </ol> : <p className="sms-muted">No processing history was recorded for this message.</p>}
        </section>
      </div>
    </div>
  </dialog>;
}

function SmsTestDialog({ onClose, onQueued }) {
  const dialog = React.useRef(null);
  const requestId = React.useRef(null);
  const submitting = React.useRef(false);
  const [options, setOptions] = React.useState(null);
  const [kind, setKind] = React.useState('');
  const [error, setError] = React.useState('');
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => {
    const element = dialog.current;
    const request = new AbortController();
    element.showModal();
    async function load() {
      try {
        const token = await window.shopify.idToken();
        const response = await fetch('/messaging/api/test-sms', {
          headers: { Authorization: `Bearer ${token}` }, signal: request.signal,
        });
        if (!response.ok) throw new Error('Could not load test SMS settings.');
        const result = await response.json();
        if (!request.signal.aborted) {
          setOptions(result);
          setKind(result.templates[0] || '');
        }
      } catch {
        if (!request.signal.aborted) setError('Could not load test SMS settings. Reopen the app and try again.');
      }
    }
    load();
    return () => {
      request.abort();
      if (element.open) element.close();
    };
  }, []);

  async function send(event) {
    event.preventDefault();
    if (submitting.current || !options?.templates.includes(kind)) return;
    submitting.current = true;
    setSending(true);
    setError('');
    try {
      requestId.current ||= crypto.randomUUID();
      const token = await window.shopify.idToken();
      const response = await fetch('/messaging/api/test-sms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, requestId: requestId.current }),
      });
      if (response.status === 429) {
        requestId.current = null;
        setError('A test SMS was already queued this minute. Wait a minute before trying again.');
      } else if (response.status === 409) {
        setError('Test SMS is currently unavailable. Check the test recipient and live messaging settings.');
      } else if (response.ok) {
        const result = await response.json();
        onQueued(result.status);
        dialog.current?.close();
      } else {
        setError('Could not confirm the request. Check the message log or retry from this dialog.');
      }
    } catch {
      setError('Could not confirm the request. Check the message log or retry from this dialog.');
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }

  return <dialog ref={dialog} className="sms-drawer" aria-labelledby="sms-test-title" onClose={onClose}
    onCancel={event => { if (submitting.current) event.preventDefault(); }}>
    <div className="sms-drawer-inner">
      <header className="sms-drawer-header">
        <div><h3 id="sms-test-title">Send Test SMS</h3><p>Use a sample order to check Telinfy sending.</p></div>
        <button type="button" className="sms-button sms-close" aria-label="Close test SMS" autoFocus
          disabled={sending} onClick={() => dialog.current.close()}>×</button>
      </header>
      <div className="sms-drawer-body">
        {!options && !error && <p role="status" className="sms-muted">Loading test SMS settings…</p>}
        {options && !options.templates.length && <p>Test SMS needs one number in <code>MESSAGE_RECIPIENT_ALLOWLIST</code> or a dedicated <code>SMS_TEST_RECIPIENT</code>, with live messaging enabled for at least one template.</p>}
        {options?.templates.length > 0 && <form className="sms-test-form" onSubmit={send}>
          <div className="sms-issue">
            <span>Configured recipient</span>
            <strong>+91 ••••••{options.recipientLast4}</strong>
          </div>
          <label>Template
            <select value={kind} disabled={sending || Boolean(requestId.current)} onChange={event => setKind(event.target.value)}>
              {options.templates.map(value => <option key={value} value={value}>{smsTestTemplates[value]}</option>)}
            </select>
          </label>
          <p className="sms-muted">This sends one real SMS using your Telinfy credits.</p>
          <button type="submit" className="sms-button sms-primary" disabled={sending}>
            {sending ? 'Queuing…' : 'Send real SMS'}
          </button>
        </form>}
        {error && <p className="sms-error" role="alert">{error}</p>}
      </div>
    </div>
  </dialog>;
}

function SmsHistoryTab() {
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [filters, setFilters] = React.useState(smsEmptyFilters);
  const [applied, setApplied] = React.useState(smsEmptyFilters);
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState(null);
  const [showTest, setShowTest] = React.useState(false);
  const [testNotice, setTestNotice] = React.useState('');

  React.useEffect(() => {
    const request = new AbortController();
    async function load() {
      setLoading(true);
      setError('');
      try {
        if (window.top === window.self) throw new Error('Open Jewelry Price Manager from Shopify Admin to view SMS history.');
        if (!window.shopify?.idToken) throw new Error('Shopify staff authentication did not initialize. Reopen this app from Shopify Admin.');
        const token = await window.shopify.idToken();
        const params = new URLSearchParams({ ...applied, page: String(page) });
        const response = await fetch(`/messaging/api/history?${params}`, {
          headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: request.signal,
        });
        if (response.status === 401) throw new Error('Your Shopify session could not be verified. Reopen the app in Shopify Admin.');
        if (!response.ok) throw new Error('SMS history is temporarily unavailable.');
        const result = await response.json();
        if (!request.signal.aborted) setData(result);
      } catch (error) {
        if (!request.signal.aborted) {
          setData(null);
          setError(error.message || 'Could not load SMS history.');
        }
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => request.abort();
  }, [applied, page]);

  function applyFilters(values) {
    setFilters(values);
    setSelected(null);
    setPage(1);
    setApplied({ ...values });
  }

  const filterChanged = key => event => setFilters({ ...filters, [key]: event.target.value });
  const hasFilters = Object.values(filters).some(Boolean) || Object.values(applied).some(Boolean);
  const counts = data?.counts || {};
  const metrics = [
    ['total', 'Total messages', Object.values(counts).reduce((sum, count) => sum + count, 0)],
    ['accepted', 'Accepted by Telinfy', counts.accepted],
    ['failed', 'Failed', counts.failed],
    ['skipped', 'Skipped', counts.skipped],
  ];
  const first = data ? (data.page - 1) * data.pageSize + 1 : 0;
  const last = data ? first + data.messages.length - 1 : 0;

  return <section className="sms-history" aria-labelledby="sms-history-title">
    <header className="sms-heading">
      <div>
        <h2 id="sms-history-title">SMS History</h2>
        <p>Review order confirmations and shipment tracking messages.</p>
      </div>
      <div className="sms-heading-actions">
        <a className="sms-button" href="https://hub.telinfy.com/" target="_blank" rel="noreferrer">
          Telinfy Reports <span aria-hidden="true">↗</span>
        </a>
        {data && <button type="button" className="sms-button sms-primary" onClick={() => setShowTest(true)}>Send Test SMS</button>}
      </div>
    </header>
    {testNotice && <div className="sms-test-notice">
      <p role="status">{testNotice}</p>
      <button className="sms-button" type="button" onClick={() => setApplied({ ...applied })}>Refresh messages</button>
    </div>}

    {data && <section className="sms-overview" aria-label="Message summary for the selected date range">
      <div className="sms-counts">
        {metrics.map(([key, title, value]) => <div className="sms-metric" data-status={key} key={key}>
          <span>{title}</span>
          <strong>{smsNumber.format(value ?? 0)}</strong>
        </div>)}
      </div>
      <div className="sms-overview-footer">
        <ul className="sms-secondary-counts">
          {['pending', 'processing', 'uncertain', 'dry_run'].map(status => <li key={status}>
            <SmsStatus status={status} /><strong>{smsNumber.format(counts[status] ?? 0)}</strong>
          </li>)}
        </ul>
        <p>{applied.from || applied.to ? 'Counts for the selected dates' : 'Counts across all dates'}</p>
      </div>
    </section>}

    <section className="sms-panel" aria-labelledby="sms-log-title">
      <div className="sms-panel-heading">
        <h3 id="sms-log-title">Message log</h3>
        <span className="sms-muted">India Standard Time</span>
      </div>
      <form className="sms-filters" onSubmit={event => {
        event.preventDefault();
        applyFilters({ ...filters, search: filters.search.trim() });
      }}>
        <label className="sms-search">Search
          <input type="search" value={filters.search} onChange={filterChanged('search')} placeholder="Order, phone or template ID" maxLength="80" />
        </label>
        <label>From <input type="date" value={filters.from} onChange={filterChanged('from')} max={filters.to || undefined} /></label>
        <label>To <input type="date" value={filters.to} onChange={filterChanged('to')} min={filters.from || undefined} /></label>
        <label>Type
          <select value={filters.kind} onChange={filterChanged('kind')}>
            <option value="">All types</option>
            <option value="order_confirmation">Order confirmation</option>
            <option value="tracking">Tracking</option>
          </select>
        </label>
        <label>Status
          <select value={filters.status} onChange={filterChanged('status')}>
            <option value="">All statuses</option>
            {Object.entries(smsStatusLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
          </select>
        </label>
        <div className="sms-filter-actions">
          <button className="sms-button sms-primary" type="submit">Apply filters</button>
          {hasFilters && <button className="sms-button sms-quiet" type="button" onClick={() => applyFilters(smsEmptyFilters)}>Reset</button>}
        </div>
      </form>

      <div aria-busy={loading}>
        {loading && <p className="sms-feedback" role="status">Loading SMS history…</p>}
        {error && <p className="sms-feedback sms-error" role="alert">{error}</p>}
        {!loading && data && (data.messages.length ?
          <div className="sms-table-wrap">
            <table className="sms-table" role="table" aria-label="SMS messages">
              <thead role="rowgroup"><tr role="row">
                <th scope="col" role="columnheader">Date &amp; time</th>
                <th scope="col" role="columnheader">Order &amp; recipient</th>
                <th scope="col" role="columnheader">Template</th>
                <th scope="col" role="columnheader">Status</th>
                <th scope="col" role="columnheader">Details</th>
              </tr></thead>
              <tbody role="rowgroup">{data.messages.map(message => <tr role="row" key={message.id}>
                <td role="cell" className="sms-date-cell">
                  <strong>{message.createdAt ? smsDate.format(new Date(message.createdAt)) : 'Unavailable'}</strong>
                  {message.createdAt && <span className="sms-cell-secondary">{smsTime.format(new Date(message.createdAt))}</span>}
                </td>
                <td role="cell"><strong>{smsOrderReference(message) || 'Order unavailable'}</strong>
                  <span className="sms-cell-secondary">{smsRecipient(message) || 'Recipient unavailable'}</span>
                </td>
                <td role="cell"><span>{message.templateName}</span>
                  {message.templateId && <span className="sms-cell-secondary sms-template-id">{message.templateId}</span>}
                </td>
                <td role="cell"><SmsStatus status={message.status} />
                  {message.errorCode && <code className="sms-cell-secondary sms-error-code">{message.errorCode}</code>}
                </td>
                <td role="cell"><button className="sms-button sms-view" type="button" onClick={() => setSelected(message)}
                  aria-label={`View ${message.templateName.toLowerCase()} details${message.orderName ? ` for ${message.orderName}` : ''}`}
                >View <span aria-hidden="true">›</span></button></td>
              </tr>)}</tbody>
            </table>
          </div>
        : <div className="sms-feedback sms-empty" role="status">
          <strong>No messages found</strong>
          <p>{Object.values(applied).some(Boolean) ? 'Try a different date range, status or search.' : 'Messages will appear here as the service processes them.'}</p>
        </div>)}
      </div>
      {data && (data.messages.length > 0 || data.page > 1) && <div className="sms-pagination">
        <p className="sms-muted">{data.messages.length > 0
          ? `${smsNumber.format(first)}–${smsNumber.format(last)} of ${smsNumber.format(data.total)} messages`
          : `${smsNumber.format(data.total)} matching messages`}</p>
        <nav aria-label="Message pages">
          <button className="sms-button" type="button" disabled={loading || data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
          <button className="sms-button" type="button" disabled={loading || last >= data.total} onClick={() => setPage(data.page + 1)}>Next</button>
        </nav>
      </div>}
    </section>
    <p className="sms-footnote">Accepted messages have been received by Telinfy. Check Telinfy Reports for delivery. Older messages may have missing details.</p>
    {selected && <SmsMessageDetails message={selected} onClose={() => setSelected(null)} />}
    {showTest && <SmsTestDialog onClose={() => setShowTest(false)} onQueued={status => {
      setTestNotice(status === 'queued' ? 'Test SMS queued. Refresh the message log to see the result.' : 'Test request already submitted. Check the message log for its status.');
      applyFilters(smsEmptyFilters);
    }} />}
  </section>;
}

window.SmsHistoryTab = SmsHistoryTab;
