import {createBuildTree, evidenceLink} from './build-tree.js';
import {createDatasetShop} from './shop.js';
import {setupFrontPage} from './front-page.js';

const byId = id => document.getElementById(id);
const form = byId('build-form');
const brief = byId('dataset-brief');
const rowsInput = byId('row-count');
const submit = byId('submit');
const status = byId('status');
const checkoutButton = byId('creem-build-checkout');
const subscribeButton = byId('creem-subscribe');
const sessionsButton = byId('sessions-toggle');
const sessionsDialog = byId('sessions-dialog');
const views = ['brief', 'trace', 'dataset', 'shop'];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const numbers = new Intl.NumberFormat('en-US');
const tree = createBuildTree({container: byId('build-tree'), size: byId('tree-size')});
const shop = createDatasetShop({jsonRequest, formatPrice, formatBytes,
  renderRecords: (rows, container) => renderRecords(rows, null, container)});

const stopLabels = {
  target_reached: 'Requested row count reached.',
  sources_exhausted: 'Available sources exhausted.',
  budget_reached: 'A provider budget was reached.',
  provider_error: 'A provider interrupted the build.',
  filter_applied: 'The requested filter was applied.',
  no_validated_progress: 'The search stopped producing new verified records.',
  partial_evidence: 'Fields without source evidence are left blank.',
};

let buildId = null;
let currentBuild = null;
let activeSessionId = null;
let running = false;
let currentView;
const checkoutModes = {
  export: {button: checkoutButton, endpoint: '/creem/checkout', storage: 'pending-creem-order',
    notice: 'creem-banner', quote: 'checkout_quote', cycle: 0},
  subscription: {button: subscribeButton, endpoint: '/creem/subscription', storage: 'pending-creem-subscription',
    notice: 'subscription-notice', quote: 'subscription_quote', cycle: 0},
};
let logEntries = [];

function readStorage(key, fallback) {
  try {
    return JSON.parse(sessionStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function element(tag, label, name) {
  const part = document.createElement(tag);
  if (label != null) part.textContent = label;
  if (name) part.className = name;
  return part;
}

rowsInput.value = sessionStorage.getItem('dataset-rows') ?? rowsInput.value;
rowsInput.addEventListener('input', () => sessionStorage.setItem('dataset-rows', rowsInput.value));

function showView(view, {focus = false, changeAddress = false} = {}) {
  const active = views.includes(view) ? view : view === 'build' ? 'trace' : 'brief';
  if (changeAddress && location.hash !== `#${active}`) {
    if (changeAddress === 'replace') history.replaceState({}, '', `#${active}`);
    else history.pushState({}, '', `#${active}`);
  }
  const previous = currentView;
  const panel = byId(`${active}-view`);
  if (active === 'shop' && previous !== 'shop') shop.resume(new URLSearchParams(location.search));
  currentView = active;
  document.body.dataset.route = active;
  byId('workflow-view').hidden = active === 'shop';
  for (const name of views) byId(`${name}-view`).hidden = name !== active;
  for (const link of document.querySelectorAll('[data-view]')) {
    if (link.dataset.view === active) link.setAttribute('aria-current', active === 'shop' ? 'page' : 'step');
    else link.removeAttribute('aria-current');
  }
  if (previous !== active) {
    window.scrollTo({top: 0, behavior: 'instant'});
    if (previous && !reducedMotion.matches) {
      const direction = views.indexOf(active) > views.indexOf(previous) ? 1 : -1;
      panel.getAnimations().forEach(animation => animation.cancel());
      panel.animate([{opacity: .65, transform: `translateX(${direction * 8}px)`},
        {opacity: 1, transform: 'none'}], {duration: 160, easing: 'cubic-bezier(.2,.8,.2,1)'});
    }
  }
  if (focus) byId(`${active}-heading`).focus({preventScroll: true});
}

for (const link of document.querySelectorAll('a[href^="#"]')) {
  link.addEventListener('click', event => {
    event.preventDefault();
    showView(link.hash.slice(1), {focus: true, changeAddress: true});
  });
}
window.addEventListener('popstate', () => showView(location.hash.slice(1), {focus: true}));

function drawHistory() {
  const list = byId('conversation');
  list.replaceChildren();
  for (const item of logEntries) {
    if (typeof item?.text !== 'string') continue;
    const message = element('li');
    message.append(element('strong', item.role === 'request' ? 'Brief' : 'Build'), element('p', item.text));
    list.append(message);
  }
  byId('conversation-panel').hidden = !list.childElementCount;
}

function appendHistory(role, text) {
  logEntries = [...logEntries, {role, text}].slice(-12);
  drawHistory();
}

function formatPrice(cents, code = 'USD') {
  if (!Number.isFinite(cents)) return 'Price unavailable';
  return new Intl.NumberFormat('en-US', {style: 'currency', currency: code || 'USD'}).format(cents / 100);
}

function formatBytes(bytes) {
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${numbers.format(bytes)} bytes`;
}

function setStatus(text, tone = '') {
  status.textContent = text;
  status.dataset.tone = tone;
  byId('trace-details').hidden = text === 'Ready';
  byId('trace-empty').hidden = text !== 'Ready';
}

function showNotice(id, text, tone = '') {
  const notice = byId(id);
  notice.textContent = text;
  notice.dataset.tone = tone;
  notice.hidden = !text;
}

function setMetric(id, value) {
  byId(id).textContent = Number.isFinite(value) ? numbers.format(value) : '—';
}

function renderMetrics({rows, rejected_rows, keenable_usage}) {
  setMetric('metric-rows', rows);
  setMetric('metric-rejected', rejected_rows);
  setMetric('metric-searches', keenable_usage?.search_calls);
  setMetric('metric-pages', keenable_usage?.pages_requested);
  tree.setProviderUsage(keenable_usage);
}

const costUSD = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 6});

function renderUsage({claude_usage: tokens, estimated_api_costs_usd: costs}) {
  const panel = byId('usage-panel');
  panel.hidden = !tokens && !costs;
  if (panel.hidden) return;
  const list = byId('usage');
  list.replaceChildren();
  const costsLabel = value => value !== null && value !== undefined && Number.isFinite(Number(value))
    ? costUSD.format(Number(value)) : 'Unreported';
  for (const [label, value] of [
    ['Model input', tokens?.input_tokens], ['Model output', tokens?.output_tokens],
    ['Model estimate', costsLabel(costs?.claude)], ['Keenable estimate', costsLabel(costs?.keenable)],
  ]) {
    const row = element('div');
    const display = typeof value === 'number' ? `${numbers.format(value)} tokens` : value ?? 'Unreported';
    row.append(element('dt', label), element('dd', display));
    list.append(row);
  }
}

async function jsonRequest(path, body) {
  const options = body === undefined ? undefined : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
  };
  const response = await fetch(path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'The dataset server could not complete the request.');
  return data;
}

function attachDelivery(build, stage = 'quote') {
  const {checkout_quote: quote, creem_receipt: receipt} = build;
  if (quote) tree.add({phase: 'payment', title: 'Quote calculated', state: 'done',
    detail: `${formatBytes(quote.bytes)} export`}, false);
  if (stage === 'pending') tree.add({phase: 'payment', title: 'Checkout opened', state: 'pending',
    detail: 'Waiting for Creem to confirm payment.'}, false);
  if (build.unlocked && receipt) tree.add({phase: 'payment', title: 'Payment verified', state: 'done',
    detail: [formatPrice(receipt.amount, receipt.currency), receipt.order_id].filter(Boolean).join(' · ')}, false);
}

function rowFields(row) {
  if (row.data && typeof row.data === 'object' && !Array.isArray(row.data)) return row.data;
  if (row.answers) return {
    question: row.question,
    ...Object.fromEntries(row.answers.map(item => [String(item.year || 'Answer'), item.answer])),
  };
  return Object.fromEntries(['question', 'answer', 'text', 'sentiment', 'labels', 'published_at']
    .filter(key => row[key] != null).map(key => [key, row[key]]));
}

function displayField(cell, value) {
  if (value == null || value === '') {
    cell.append(element('span', '—', 'missing-value'));
    return;
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length <= 135) {
    cell.textContent = text;
    return;
  }
  const more = element('details', '', 'cell-detail');
  more.append(element('summary', text.slice(0, 108) + '…'), element('p', text));
  cell.append(more);
}

function sourceReferences(row) {
  const references = [row.reference, ...(row.references || []), ...(row.answers || []).map(item => item.reference),
    row.post_url && {url: row.post_url, title: 'Original post'},
    (row.source_url || row.image_source_url) && {url: row.source_url || row.image_source_url, title: row.creator}].filter(Boolean);
  return [...new Map(references.filter(source => source.url).map(source => [source.url, source])).values()];
}

function renderRecords(rows, id, output = byId('output-rows')) {
  output.replaceChildren();
  if (!rows.length) {
    output.append(element('p', 'No preview rows are available.', 'empty-log'));
    return;
  }
  const fields = rows.map(rowFields);
  const columns = [...new Set(fields.flatMap(row => Object.keys(row)))];
  const hasImages = rows.some(row => typeof row.image === 'string');
  const table = element('table', '', 'records-table');
  const head = table.createTHead().insertRow();
  for (const label of ['Row', ...(hasImages ? ['Image'] : []), ...columns.map(column => column.replaceAll('_', ' ')), 'Sources']) {
    const cell = element('th', label);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  rows.forEach((row, index) => {
    const line = body.insertRow();
    const rowNumber = element('th', numbers.format(index + 1), 'row-number');
    rowNumber.scope = 'row';
    line.append(rowNumber);
    if (hasImages) {
      const cell = line.insertCell();
      const filename = row.image?.split('/').at(-1);
      if (/^row-\d{4,6}\.(?:jpg|png)$/.test(filename)) {
        const image = element('img', null, 'preview-image');
        image.src = `/image/${id}/${filename}`;
        image.alt = row.labels?.join(', ') || 'Dataset image';
        image.loading = 'lazy';
        cell.append(image);
      } else {
        displayField(cell, null);
      }
    }
    for (const field of columns) {
      const cell = line.insertCell();
      displayField(cell, fields[index][field]);
      const reference = row.field_sources?.[field];
      if (reference?.url) {
        const citation = element('span', '', 'field-citation');
        citation.append(evidenceLink(reference.url, reference.provider || 'Field source'));
        cell.append(citation);
      }
    }
    const sourceCell = line.insertCell();
    const references = sourceReferences(row);
    if (references.length) {
      const list = element('ul', '', 'table-sources');
      references.forEach(source => {
        const item = element('li');
        item.append(evidenceLink(source.url, source.title));
        list.append(item);
      });
      sourceCell.append(list);
    } else displayField(sourceCell, null);
  });
  output.append(table);
}

function renderExport(build) {
  const ready = Boolean(build);
  const observations = build?.daily_observations;
  const summary = byId('observation-summary');
  const coverage = byId('coverage-summary');
  const fields = Object.keys(build?.missing_field_counts || {});
  coverage.hidden = !fields.length || build.rows >= build.requested_rows;
  coverage.textContent = fields.length ? `Evidence gaps included ${fields.map(field => field.replaceAll('_', ' ')).join(', ')}.` : '';
  summary.hidden = !observations && !build?.analysis_note;
  if (observations) {
    summary.textContent = `Mean daily precipitation was ${numbers.format(observations.mean_daily_rainfall_mm)} mm across ${observations.complete_days} complete days. Train counts cover observed passenger trains at Helsinki Central.`;
  } else summary.textContent = build?.analysis_note || '';
  byId('dataset-empty').hidden = ready;
  byId('dataset-content').hidden = !ready;
  byId('inspect-dataset').hidden = !ready;
  byId('refine').hidden = !ready;
  if (!ready) {
    byId('counts').textContent = 'Validated records appear here after a build.';
    showNotice('creem-banner', '');
    showNotice('subscription-notice', '');
    return;
  }

  const {id, rows, preview, unlocked, checkout_quote: quote, creem_receipt: receipt} = build;
  const recurring = build.subscription_quote;
  byId('subscription-panel').hidden = !recurring;
  if (recurring) {
    subscribeButton.disabled = Boolean(build.test_subscription);
    subscribeButton.textContent = build.test_subscription ? 'Test subscription confirmed'
      : `Test subscribe for ${formatPrice(recurring.amount, recurring.currency)}/mo`;
    showNotice('subscription-notice', build.test_subscription ? 'Creem confirmed the test subscription.' : '', 'success');
  }
  const filename = build.download_filename || 'dataset.jsonl';
  const zip = filename === 'dataset.zip';
  const output = `/download/${id}`;
  const totals = rows < build.requested_rows
    ? `${numbers.format(rows)} of ${numbers.format(build.requested_rows)} requested rows verified.`
    : `${numbers.format(rows)} rows verified.`;
  byId('counts').textContent = preview.length < rows
    ? `${totals} Showing ${numbers.format(preview.length)} in the ${unlocked ? 'table' : 'free preview'}.` : totals;
  for (const [id, count] of [['sources-seen', build.sources_seen], ['unstructured-lines-parsed', build.unstructured_lines_parsed]]) {
    byId(id).textContent = Number.isSafeInteger(count) ? numbers.format(count) : 'Not recorded';
  }
  byId('manifest-link').href = `${output}/manifest.json`;
  byId('dataset-link').href = `${output}/${filename}`;
  byId('dataset-link').textContent = zip ? 'Download ZIP' : 'Download JSONL';
  byId('dataset-link').hidden = !unlocked;
  byId('preview-link').href = `${output}/preview.${zip ? 'zip' : 'jsonl'}`;
  byId('preview-link').hidden = unlocked;
  byId('creem-receipt-link').href = `${output}/creem_receipt.json`;
  byId('creem-receipt-link').hidden = !unlocked || !receipt;
  checkoutButton.hidden = unlocked;
  checkoutButton.disabled = !quote;
  checkoutButton.textContent = quote ? `Unlock for ${formatPrice(quote.amount, quote.currency)}` : 'Price unavailable';
  byId('export-summary').textContent = unlocked
    ? `Full ${zip ? 'ZIP' : 'JSONL'} export available.`
    : quote ? `${formatBytes(quote.bytes)} export · Price before tax` : 'Checkout needs a complete export.';
  if (unlocked && receipt) showNotice('creem-banner',
    `Creem payment verified · ${formatPrice(receipt.amount, receipt.currency)}`, 'success');
  else showNotice('creem-banner', '');
  renderRecords(preview, id);
}

function inspectBuild(build, {live = false} = {}) {
  currentBuild = build;
  buildId = build.id;
  byId('new-build').hidden = false;
  byId('run-brief').textContent = build.brief || `Build ${build.id}`;
  byId('brief-context').textContent = `Follow-up to export ${build.id}.`;
  byId('brief-context').hidden = false;
  if (!live) tree.restore(build.workflow || []);
  tree.setPlan(build.model_plan);
  if (!live && !build.workflow?.length) tree.add({phase: 'export', title: 'Saved export', state: 'done',
    detail: `${numbers.format(build.rows)} records. This export predates the recorded build trace.`}, false);
  attachDelivery(build);
  renderMetrics(build);
  renderUsage(build);
  renderExport(build);
  const partial = build.rows < build.requested_rows;
  setStatus(partial ? 'Partial result' : build.unlocked ? 'Unlocked' : 'Complete', partial ? 'partial' : 'success');
  showNotice('run-notice', stopLabels[build.stop_reason] || '');
}

function resetWorkspace() {
  for (const mode of Object.values(checkoutModes)) mode.cycle++;
  buildId = null;
  currentBuild = null;
  activeSessionId = null;
  logEntries = [];
  brief.value = '';
  brief.dispatchEvent(new Event('input'));
  byId('brief-context').hidden = true;
  byId('new-build').hidden = true;
  byId('run-brief').textContent = 'Sources and validation activity appear here.';
  showNotice('run-notice', '');
  setStatus('Ready');
  tree.reset();
  renderMetrics({});
  renderUsage({});
  renderExport(null);
  drawHistory();
}

function newBuild() {
  if (running) return;
  resetWorkspace();
  history.replaceState({}, '', '/console#brief');
  showView('brief');
  sessionsDialog.close();
  brief.focus();
}

async function persistSession() {
  if (!logEntries.length) return;
  try {
    const saved = await jsonRequest('/sessions', {
      ...(activeSessionId ? {id: activeSessionId} : {}),
      messages: logEntries,
      build_id: buildId,
      activity: byId('run-brief').textContent,
      status: status.textContent,
    });
    activeSessionId = saved.id;
  } catch (error) {
    showNotice('session-notice', `Could not save this session. ${error.message}`, 'error');
  }
}

async function openSession(session) {
  const build = session.build_id ? await jsonRequest(`/builds/${session.build_id}`) : null;
  resetWorkspace();
  history.replaceState({}, '', '/console#brief');
  activeSessionId = session.id || null;
  logEntries = session.messages || [];
  drawHistory();
  if (build) inspectBuild(build);
  else {
    byId('run-brief').textContent = session.activity;
    byId('new-build').hidden = false;
    setStatus(session.status === 'Running' ? 'Interrupted' : session.status, 'error');
    showNotice('run-notice', logEntries.findLast(item => item.role === 'response')?.text || '');
  }
  sessionsDialog.close();
  showView(build ? 'dataset' : 'trace', {focus: true, changeAddress: 'replace'});
}

let libraryView = 'sessions';
let libraryItems = [];
let librarySessions = [];
let libraryRequest = 0;
const libraryFilter = byId('library-filter');

function renderLibrary() {
  const list = byId('sessions-list');
  const message = byId('sessions-message');
  const query = libraryFilter.value.trim().toLowerCase();
  const items = libraryItems.filter(item =>
    [item.title || item.brief, item.id, item.build_id, item.row_type].join(' ').toLowerCase().includes(query));
  list.replaceChildren();
  message.textContent = items.length ? '' : query ? 'No matching results.' :
    libraryView === 'sessions' ? 'Saved sessions appear here.' : 'Completed builds appear here.';
  for (const record of items) {
    const isSession = libraryView === 'sessions';
    const title = record.title || record.brief || record.id;
    const item = element('li');
    const open = element('button', null, 'session-open');
    open.type = 'button';
    const meta = Number.isInteger(record.rows)
      ? [`${numbers.format(record.rows)} records`, record.has_images ? 'ZIP' : null,
        record.unlocked ? 'Unlocked' : 'Preview'].filter(Boolean).join(' · ')
      : record.status;
    open.append(element('strong', title), element('span', meta, 'muted'));
    open.addEventListener('click', async () => {
      open.disabled = true;
      const session = isSession ? record : librarySessions.find(entry => entry.build_id === record.id) || {
        build_id: record.id,
        messages: [{role: 'request', text: title}],
      };
      try {
        await openSession(session);
      } catch (error) {
        message.textContent = error.message;
        open.disabled = false;
      }
    });
    item.append(open);

    if (isSession) {
      const remove = element('button', 'Delete', 'button secondary');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Delete session ${title}`);
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete the saved session “${title}”?`)) return;
        try {
          const response = await fetch(`/sessions/${record.id}`, {method: 'DELETE'});
          if (!response.ok) throw new Error('Could not delete the saved session.');
          if (activeSessionId === record.id) activeSessionId = null;
          await refreshLibrary('sessions');
        } catch (error) {
          message.textContent = error.message;
        }
      });
      item.append(remove);
    } else {
      const extension = record.has_images ? 'zip' : 'jsonl';
      const link = element('a', record.unlocked ? 'Download' : 'Sample', 'button secondary');
      link.href = `/download/${record.id}/${record.unlocked ? 'dataset' : 'preview'}.${extension}`;
      link.download = '';
      item.append(link);
    }
    list.append(item);
  }
}

async function refreshLibrary(view) {
  const request = ++libraryRequest;
  libraryView = view;
  libraryItems = [];
  for (const button of sessionsDialog.querySelectorAll('[data-library]')) {
    button.setAttribute('aria-pressed', String(button.dataset.library === view));
  }
  byId('sessions-list').replaceChildren();
  byId('sessions-message').textContent = 'Loading…';
  try {
    const data = await jsonRequest('/' + view);
    if (request !== libraryRequest) return;
    libraryItems = data[view];
    if (view === 'sessions') librarySessions = libraryItems;
    renderLibrary();
  } catch (error) {
    if (request === libraryRequest) byId('sessions-message').textContent = error.message;
  }
}

libraryFilter.addEventListener('input', renderLibrary);
for (const button of sessionsDialog.querySelectorAll('[data-library]')) {
  button.addEventListener('click', () => refreshLibrary(button.dataset.library));
}
sessionsButton.addEventListener('click', () => {
  sessionsDialog.showModal();
  refreshLibrary(libraryView);
});

async function completeCheckout(token, target, kind = 'export') {
  const mode = checkoutModes[kind];
  const cycle = ++mode.cycle;
  for (let i = 0; i < 90 && cycle === mode.cycle; i++) {
    try {
      const order = await jsonRequest('/creem/order/' + encodeURIComponent(token));
      if (cycle !== mode.cycle) return;
      if ((order.kind === 'subscription') !== (kind === 'subscription') || (target && order.build_id !== target)) {
        throw new Error('Creem returned an order for a different checkout.');
      }
      if (order.paid) {
        sessionStorage.removeItem(mode.storage);
        const id = order.build_id;
        if (!running && id && (!buildId || buildId === id)) {
          inspectBuild(await jsonRequest('/builds/' + id), {live: Boolean(currentBuild)});
          history.replaceState({}, '', '/console?build_id=' + encodeURIComponent(id) + '#dataset');
          showView('dataset');
        }
        return;
      }
      if (['expired', 'price_mismatch'].includes(order.status)) {
        sessionStorage.removeItem(mode.storage);
        showNotice(mode.notice, order.status === 'expired' ? 'The checkout expired. Start a new checkout.'
          : 'Creem could not verify the quoted price.', 'error');
        return;
      }
    } catch (error) {
      if (cycle === mode.cycle) showNotice(mode.notice, error.message, 'error');
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}

for (const [kind, mode] of Object.entries(checkoutModes)) {
  mode.button.addEventListener('click', async () => {
    const target = currentBuild?.id;
    if (!target || !currentBuild[mode.quote]) return;
    const pending = readStorage(mode.storage);
    const alreadyOpen = pending?.build_id === target && pending?.url;
    const popup = alreadyOpen ? null : window.open('', '_blank');
    if (popup) popup.opener = null;
    mode.button.disabled = true;
    try {
      const order = alreadyOpen ? pending : await jsonRequest(mode.endpoint, {build_id: target});
      const url = new URL(order.checkout_url || order.url);
      if (url.protocol !== 'https:' || !/(^|\.)creem\.io$/.test(url.hostname)
          || (kind === 'subscription' && !url.pathname.startsWith('/test/checkout/'))) {
        throw new Error('Creem returned an invalid checkout address.');
      }
      sessionStorage.setItem(mode.storage, JSON.stringify({token: order.token, build_id: target, url: url.href}));
      if (popup) popup.location.replace(url.href);
      const notice = byId(mode.notice);
      notice.dataset.tone = '';
      notice.replaceChildren(document.createTextNode('Waiting for Creem. '), evidenceLink(url.href, 'Open checkout'));
      notice.hidden = false;
      if (kind === 'export') attachDelivery(currentBuild, 'pending');
      await completeCheckout(order.token, target, kind);
    } catch (error) {
      popup?.close();
      showNotice(mode.notice, error.message, 'error');
    } finally {
      if (currentBuild?.id === target) mode.button.disabled = !currentBuild[mode.quote] ||
        (kind === 'subscription' && Boolean(currentBuild.test_subscription));
    }
  });
}

async function readEvents(response, consume) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    pending += next.value;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) if (line) consume(JSON.parse(line));
  }
  if (pending.trim()) consume(JSON.parse(pending));
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (running) return;
  const message = brief.value.trim();
  if (!message) return;

  const previous = buildId;
  running = true;
  for (const mode of Object.values(checkoutModes)) mode.cycle++;
  submit.disabled = true;
  byId('new-build').disabled = true;
  sessionsButton.disabled = true;
  renderExport(null);
  byId('run-brief').textContent = message;
  setStatus('Running', 'active');
  renderUsage({});
  showNotice('run-notice', '');
  showNotice('session-notice', '');
  showView('trace', {focus: true, changeAddress: true});
  tree.reset('running');
  let accepted = 0;
  let rejected = 0;
  let completion;
  let failure;
  let usage = {};
  renderMetrics({rows: accepted, rejected_rows: rejected});
  appendHistory('request', message);
  const sessionStarted = persistSession();

  try {
    const response = await fetch('/build', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({brief: message, rows: Number(rowsInput.value), previous_build_id: previous}),
    });
    if (response.status === 409) throw new Error('Another build is running. Try again when it completes.');
    if (!response.ok || !response.body) throw new Error('The dataset server could not start the build.');
    await readEvents(response, event => {
      if (event.event === 'workflow') tree.add(event.step);
      if (event.event === 'model_plan') tree.setPlan(event.plan);
      if (event.event === 'row' || event.event === 'row_locked') accepted += 1;
      if (event.event === 'row_rejected') rejected += 1;
      if (event.event === 'usage') {
        usage = event;
        renderUsage(event);
      }
      if (event.event === 'complete') completion = event.manifest;
      if (event.event === 'error') failure = event.message;
      if (['catalog', 'dataset_target'].includes(event.event) && event.requested) rowsInput.value = event.requested;
      renderMetrics({...usage, rows: accepted, rejected_rows: rejected});
    });
    if (!completion) throw new Error(failure || 'The build disconnected before writing an export.');
    inspectBuild(await jsonRequest(`/builds/${completion.id}`), {live: true});
    tree.finish('complete');
    appendHistory('response', `Exported ${numbers.format(completion.rows)} records.`);
    brief.value = '';
    brief.dispatchEvent(new Event('input'));
    if (currentView === 'trace' && [document.body, byId('trace-heading')].includes(document.activeElement)) {
      showView('dataset', {focus: true, changeAddress: 'replace'});
    }
  } catch (error) {
    tree.finish('failed');
    setStatus('Stopped', 'error');
    byId('new-build').hidden = false;
    showNotice('run-notice', error.message, 'error');
    appendHistory('response', error.message);
  } finally {
    await sessionStarted;
    await persistSession();
    running = false;
    submit.disabled = false;
    byId('new-build').disabled = false;
    sessionsButton.disabled = false;
  }
});

byId('new-build').addEventListener('click', newBuild);
const mcpDialog = byId('mcp-dialog');
function openMcp() {
  byId('mcp-copy-status').textContent = '';
  mcpDialog.showModal();
}
byId('open-mcp').addEventListener('click', openMcp);
byId('copy-mcp-skill').addEventListener('click', async () => {
  const notice = byId('mcp-copy-status');
  try {
    await navigator.clipboard.writeText(byId('mcp-skill-content').value);
    notice.textContent = 'Copied. Paste the skill into your Codex chat.';
  } catch {
    notice.textContent = 'Copy was unavailable. Use Download SKILL.md to save the same file.';
  }
});
byId('trace-example').addEventListener('click', () => {
  if (running) return;
  const starter = document.querySelector('.starter[data-brief*="Haxby"]');
  brief.value = starter.dataset.brief;
  brief.dispatchEvent(new Event('input'));
  rowsInput.value = '5';
  form.requestSubmit();
});
byId('refine').addEventListener('click', () => {
  showView('brief', {changeAddress: true});
  brief.focus({preventScroll: true});
});

async function init() {
  const query = new URLSearchParams(location.search);
  if (query.get('connect') === 'mcp') openMcp();
  const shopReturn = query.has('shop_item');
  const destination = shopReturn ? 'shop' : location.hash.slice(1);
  showView(destination, {changeAddress: shopReturn});
  drawHistory();
  const returnKind = query.get('kind') === 'subscription' ? 'subscription' : 'export';
  const pendingOrders = Object.entries(checkoutModes).map(([kind, mode]) => [kind, readStorage(mode.storage, {})]);
  const linkedBuild = query.get('build_id') || pendingOrders.find(([, order]) => order.build_id)?.[1].build_id;
  try {
    let build = null;
    if (linkedBuild) {
      try { build = await jsonRequest('/builds/' + encodeURIComponent(linkedBuild)); } catch { }
    }
    if (!running && build) inspectBuild(build);
    if (shopReturn) return;
    if (query.get('creem_order')) {
      showView('dataset', {changeAddress: true});
      completeCheckout(query.get('creem_order'), linkedBuild, returnKind);
      return;
    }
    for (const [kind, pending] of pendingOrders) {
      if (pending.token && pending.build_id === build?.id) completeCheckout(pending.token, build.id, kind);
    }
  } catch (error) {
    if (currentView === 'trace') showNotice('run-notice', error.message, 'error');
  }
}

setupFrontPage(brief);
init();
