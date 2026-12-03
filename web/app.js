const form = document.querySelector('#build-form');
const brief = document.querySelector('#brief');
const rowCount = document.querySelector('#row-count');
const keenableBudget = document.querySelector('#keenable-budget');
const claudeBudget = document.querySelector('#claude-budget');
const submit = document.querySelector('#submit');
const status = document.querySelector('#status');
const activity = document.querySelector('#activity');
const modelPlanBox = document.querySelector('#model-plan');
const sourceList = document.querySelector('#sources');
const outputRows = document.querySelector('#output-rows');
const counts = document.querySelector('#counts');
const downloads = document.querySelector('#downloads');
const datasetLink = document.querySelector('#dataset-link');
const previewLink = document.querySelector('#preview-link');
const manifestLink = document.querySelector('#manifest-link');
const creemBuildBtn = document.querySelector('#creem-build-checkout');
const creemReceiptLink = document.querySelector('#creem-receipt-link');
const creemBanner = document.querySelector('#creem-banner');
const paywallCard = document.querySelector('#paywall-card');
const paywallPill = document.querySelector('#paywall-pill');
const paywallTitle = document.querySelector('#paywall-title');
const paywallCopy = document.querySelector('#paywall-copy');
const paywallBtn = document.querySelector('#paywall-checkout');
const conversation = document.querySelector('#conversation');
const newConversation = document.querySelector('#new-conversation');
const sessionsToggle = document.querySelector('#sessions-toggle');
const sessionsCount = document.querySelector('#sessions-count');
const datasetsToggle = document.querySelector('#datasets-toggle');
const datasetsCount = document.querySelector('#datasets-count');
const sessionsPanel = document.querySelector('#sessions-panel');
const tabSessions = document.querySelector('#tab-sessions');
const tabDatasets = document.querySelector('#tab-datasets');
const libraryFilter = document.querySelector('#library-filter');
const sessionsList = document.querySelector('#sessions-list');
const sessionsEmpty = document.querySelector('#sessions-empty');
const datasetsList = document.querySelector('#datasets-list');
const datasetsEmpty = document.querySelector('#datasets-empty');
const sessionsNew = document.querySelector('#sessions-new');
const sessionsClose = document.querySelector('#sessions-close');
const stageItems = [...document.querySelectorAll('[data-stage]')];

const examples = {
  fmri: 'Join Haxby fMRI volumes with stimulus events.',
  county: 'Join Alabama air quality with asthma prevalence in 2022.',
  rail: 'Join Rovaniemi train arrivals with station metadata.',
  images: 'Get a dataset of labeled images with dogs and cans of Monster Energy.',
  math: 'Combine grade school math word problems with answers from openai/gsm8k and ChilleD/SVAMP.',
  nike: 'Get a dataset of both positive and negative tweets about Nike.',
  gdal: 'Build a dataset of practical GDAL vector repair tasks. Cover reprojecting coordinates, assigning a missing CRS, and fixing invalid geometries.',
  historical: 'Compare practical GDAL vector repair in 2022 vs 2026. Cover reprojecting a dataset and how to assign a missing coordinate system.',
  python: 'Build a dataset of practical Python itertools examples. Include grouping consecutive values, batching input, and combining iterators.',
};

let accepted = 0;
let previewShown = 0;
let lockedCount = 0;
let rejected = 0;
let activeSessionId = null;
let savedSessions = [];
let savedBuilds = [];
let activeLibraryTab = 'sessions';
let previousBuild = null;
let history = [];
const previewLimit = 30;

// Start fresh on every page load (only keep numeric row/budget preferences if changed).
brief.value = '';
rowCount.value = sessionStorage.getItem('dataset-rows') ?? rowCount.value;
const priorBudget = sessionStorage.getItem('dataset-budget');
if (priorBudget !== null && Number.isFinite(Number(priorBudget))) {
  const cents = Math.round(Number(priorBudget) * 100);
  const keenableCents = Math.round(cents * 0.9);
  keenableBudget.value = (keenableCents / 100).toFixed(2);
  claudeBudget.value = ((cents - keenableCents) / 100).toFixed(2);
}
keenableBudget.value = sessionStorage.getItem('dataset-keenable-budget') ?? keenableBudget.value;
const savedClaudeBudget = sessionStorage.getItem('dataset-claude-budget');
if (savedClaudeBudget && savedClaudeBudget !== '0.10') {
  claudeBudget.value = savedClaudeBudget;
}
for (const [input, key] of [
  [rowCount, 'dataset-rows'],
  [keenableBudget, 'dataset-keenable-budget'], [claudeBudget, 'dataset-claude-budget'],
]) {
  input.addEventListener('input', () => sessionStorage.setItem(key, input.value));
}
document.querySelectorAll('[data-example]').forEach((button) => {
  button.addEventListener('click', () => {
    brief.value = examples[button.dataset.example];
    brief.focus();
  });
});

function element(tag, label, className) {
  const item = document.createElement(tag);
  if (label) item.textContent = label;
  if (className) item.className = className;
  return item;
}

function drawConversation() {
  conversation.replaceChildren();
  for (const message of history) {
    const item = element('li', null, message.role);
    item.append(element('span', message.role === 'request' ? 'You' : 'Dataset Builder', 'message-label'));
    item.append(document.createTextNode(message.text));
    conversation.append(item);
  }
  conversation.hidden = !history.length;
  newConversation.hidden = !history.length;
  conversation.scrollTop = conversation.scrollHeight;
  brief.placeholder = previousBuild ? 'Ask for more rows or refine this dataset.' : 'What data do you need?';
}

function addMessage(role, text) {
  history = [...history, {role, text}].slice(-40);
  drawConversation();
}

function selectStage(name) {
  const index = name === 'complete'
    ? stageItems.length
    : (name ? stageItems.findIndex((item) => item.dataset.stage === name) : -1);
  stageItems.forEach((stage, i) => {
    stage.classList.toggle('done', index >= 0 && i < index);
    stage.classList.toggle('active', index >= 0 && i === index);
    if (index >= 0 && i === index) stage.setAttribute('aria-current', 'step');
    else stage.removeAttribute('aria-current');
  });
}

function resetWorkspace() {
  activePollId += 1;
  activeSessionId = null;
  previousBuild = null;
  history = [];
  accepted = 0;
  previewShown = 0;
  lockedCount = 0;
  rejected = 0;
  brief.value = '';
  drawConversation();
  status.textContent = 'Ready';
  status.className = 'status';
  selectStage(null);
  activity.textContent = 'Describe the dataset to start a build.';
  modelPlanBox.hidden = true;
  modelPlanBox.replaceChildren();
  document.querySelector('#usage').hidden = true;
  sourceList.replaceChildren();
  outputRows.replaceChildren();
  counts.textContent = 'Validated rows will appear here.';
  downloads.hidden = true;
  paywallCard.hidden = true;
  creemBanner.hidden = true;
  renderSessionsList();
  renderBuildsList();
}

function formatSessionTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});
}

function renderSessionsList() {
  sessionsCount.textContent = savedSessions.length ? `(${savedSessions.length})` : '';
  const query = (libraryFilter.value || '').trim().toLowerCase();
  const visible = query
    ? savedSessions.filter((s) => `${s.title || ''} ${s.build_id || ''}`.toLowerCase().includes(query))
    : savedSessions;
  sessionsList.replaceChildren();
  sessionsEmpty.hidden = activeLibraryTab !== 'sessions' || visible.length > 0;
  for (const session of visible) {
    const item = element('li', null, `session-card${session.id === activeSessionId ? ' active' : ''}`);
    const openBtn = element('button', null, 'session-open');
    openBtn.type = 'button';
    openBtn.append(element('span', session.title || 'Untitled session', 'session-title'));
    const metaParts = [];
    if (session.rows != null) metaParts.push(`${session.rows.toLocaleString()} rows`);
    if (session.unlocked) metaParts.push('Unlocked');
    else if (session.build_id) metaParts.push('Preview');
    const when = formatSessionTime(session.updated_at || session.created_at);
    if (when) metaParts.push(when);
    openBtn.append(element('span', metaParts.join(' · ') || session.status || 'Saved', 'session-meta'));
    openBtn.addEventListener('click', () => openSession(session));

    const delBtn = element('button', '×', 'session-delete');
    delBtn.type = 'button';
    delBtn.title = 'Delete saved session';
    delBtn.setAttribute('aria-label', `Delete session ${session.title || ''}`);
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeSession(session.id);
    });

    item.append(openBtn, delBtn);
    sessionsList.append(item);
  }
}

function renderBuildsList() {
  datasetsCount.textContent = savedBuilds.length ? `(${savedBuilds.length})` : '';
  const query = (libraryFilter.value || '').trim().toLowerCase();
  const visible = query
    ? savedBuilds.filter((b) => `${b.brief || ''} ${b.id || ''} ${b.row_type || ''}`.toLowerCase().includes(query))
    : savedBuilds;
  datasetsList.replaceChildren();
  datasetsEmpty.hidden = activeLibraryTab !== 'datasets' || visible.length > 0;
  for (const b of visible) {
    const item = element('li', null, `session-card${b.id === previousBuild ? ' active' : ''}`);
    const body = element('div', null, 'session-open');
    const openBtn = element('button', null, 'session-open');
    openBtn.type = 'button';
    openBtn.append(element('span', b.brief || b.id, 'session-title'));
    const metaParts = [`${b.rows.toLocaleString()} rows`, b.has_images ? 'ZIP + photos' : 'JSONL'];
    if (b.sources_count) metaParts.push(`${b.sources_count} sources`);
    const when = formatSessionTime(b.created_at);
    if (when) metaParts.push(when);
    openBtn.append(element('span', metaParts.join(' · '), 'session-meta'));
    openBtn.addEventListener('click', () => openSavedDataset(b));

    const actions = element('div', null, 'dataset-card-actions');
    actions.append(element('span', b.unlocked ? 'Unlocked' : 'Free preview', `mini-badge${b.unlocked ? ' paid' : ''}`));
    const dlLink = element('a', b.unlocked ? (b.has_images ? 'Download ZIP' : 'Download JSONL') : (b.has_images ? 'Preview ZIP' : 'Preview JSONL'), 'mini-link');
    dlLink.href = b.unlocked
      ? `/download/${b.id}/${b.download_filename || 'dataset.jsonl'}`
      : `/download/${b.id}/${b.has_images ? 'preview.zip' : 'preview.jsonl'}`;
    dlLink.setAttribute('download', '');
    actions.append(dlLink);

    const mfLink = element('a', 'Manifest', 'mini-link');
    mfLink.href = `/download/${b.id}/manifest.json`;
    mfLink.setAttribute('download', '');
    actions.append(mfLink);

    body.append(openBtn, actions);
    item.append(body);
    datasetsList.append(item);
  }
}

function setLibraryTab(tab) {
  activeLibraryTab = tab;
  const isSessions = tab === 'sessions';
  tabSessions.classList.toggle('active', isSessions);
  tabSessions.setAttribute('aria-selected', String(isSessions));
  tabDatasets.classList.toggle('active', !isSessions);
  tabDatasets.setAttribute('aria-selected', String(!isSessions));
  sessionsList.hidden = !isSessions;
  datasetsList.hidden = isSessions;
  renderSessionsList();
  renderBuildsList();
}

async function refreshLibrary() {
  await Promise.all([refreshSessions(), refreshBuilds()]);
}

async function refreshBuilds() {
  try {
    const response = await fetch('/builds');
    if (!response.ok) return;
    const data = await response.json();
    savedBuilds = Array.isArray(data.builds) ? data.builds : [];
    renderBuildsList();
  } catch {}
}

async function openSavedDataset(buildSummary) {
  resetWorkspace();
  const matching = savedSessions.find((s) => s.build_id === buildSummary.id);
  if (matching) {
    await openSession(matching);
    return;
  }
  const loaded = await loadBuild(buildSummary.id);
  if (!loaded) return;
  const promptText = loaded.brief || buildSummary.brief || buildSummary.id;
  history = [
    {role: 'request', text: promptText},
    {role: 'response', text: `Loaded saved dataset (${loaded.rows.toLocaleString()} rows). Ask a follow-up to extend or refine it.`},
  ];
  drawConversation();
  renderBuildsList();
  sessionsPanel.hidden = true;
}

async function refreshSessions() {
  try {
    const response = await fetch('/sessions');
    if (!response.ok) return;
    const data = await response.json();
    savedSessions = Array.isArray(data.sessions) ? data.sessions : [];
    renderSessionsList();
  } catch {}
}

async function persistActiveSession(extra = {}) {
  if (!history.length && !previousBuild && !activeSessionId) return null;
  try {
    const response = await fetch('/sessions', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        ...(activeSessionId ? {id: activeSessionId} : {}),
        messages: history,
        build_id: extra.build_id !== undefined ? extra.build_id : previousBuild,
        activity: extra.activity !== undefined ? extra.activity : activity.textContent,
        status: extra.status !== undefined ? extra.status : status.textContent,
      }),
    });
    if (!response.ok) return null;
    const saved = await response.json();
    activeSessionId = saved.id;
    const idx = savedSessions.findIndex((s) => s.id === saved.id);
    if (idx >= 0) savedSessions.splice(idx, 1);
    savedSessions.unshift(saved);
    renderSessionsList();
    return saved;
  } catch {
    return null;
  }
}

async function openSession(session) {
  resetWorkspace();
  activeSessionId = session.id;
  history = Array.isArray(session.messages) ? [...session.messages] : [];
  previousBuild = session.build_id || null;
  drawConversation();
  if (session.activity) activity.textContent = session.activity;
  if (session.status) {
    status.textContent = session.status;
    status.className = session.status === 'Complete' ? 'status complete'
      : (session.status === 'Build stopped' ? 'status error' : 'status');
  }
  if (session.build_id) {
    await loadBuild(session.build_id);
  }
  renderSessionsList();
  sessionsPanel.hidden = true;
}

async function removeSession(sessionId) {
  try {
    const response = await fetch(`/sessions/${encodeURIComponent(sessionId)}`, {method: 'DELETE'});
    if (!response.ok) return;
    savedSessions = savedSessions.filter((s) => s.id !== sessionId);
    if (activeSessionId === sessionId) {
      resetWorkspace();
    } else {
      renderSessionsList();
    }
  } catch {}
}

sessionsToggle.addEventListener('click', async () => {
  const opening = sessionsPanel.hidden || activeLibraryTab !== 'sessions';
  setLibraryTab('sessions');
  sessionsPanel.hidden = !opening;
  if (opening) await refreshLibrary();
});
datasetsToggle.addEventListener('click', async () => {
  const opening = sessionsPanel.hidden || activeLibraryTab !== 'datasets';
  setLibraryTab('datasets');
  sessionsPanel.hidden = !opening;
  if (opening) await refreshLibrary();
});
tabSessions.addEventListener('click', () => setLibraryTab('sessions'));
tabDatasets.addEventListener('click', () => setLibraryTab('datasets'));
libraryFilter.addEventListener('input', () => {
  renderSessionsList();
  renderBuildsList();
});
sessionsClose.addEventListener('click', () => {
  sessionsPanel.hidden = true;
});
sessionsNew.addEventListener('click', () => {
  resetWorkspace();
  sessionsPanel.hidden = true;
  brief.focus();
});
newConversation.addEventListener('click', () => {
  resetWorkspace();
  brief.focus();
});

function sourceLink(source) {
  const url = new URL(source.url);
  const title = source.title || url.hostname;
  if (url.protocol !== 'https:') return element('span', title);
  const link = element('a', title);
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function updateCounts() {
  const parts = [`${accepted} validated`, `${rejected} rejected`];
  if (lockedCount > 0) parts.push(`${previewShown} shown in free preview · ${lockedCount} locked`);
  counts.textContent = parts.join(' · ');
}

function formatSpend(costs) {
  const usd = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 4});
  return `Keenable list-price estimate ${usd.format(Number(costs.keenable))} · Claude estimate ${usd.format(Number(costs.claude))}`;
}

function showUsage(receipt) {
  const panel = document.querySelector('#usage');
  const costs = receipt.estimated_api_costs_usd;
  const tokens = receipt.claude_usage;
  if (!costs || !tokens || receipt.claude_calls == null) {
    panel.hidden = true;
    return;
  }
  const calls = receipt.claude_calls;
  panel.textContent = `${formatSpend(costs)} · ${calls} Claude ${calls === 1 ? 'response' : 'responses'} · ${tokens.input_tokens.toLocaleString()} input tokens · ${tokens.output_tokens.toLocaleString()} output tokens`;
  const k = receipt.keenable_usage;
  if (k) {
    const usd = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 6});
    const searches = k.search_calls === 1 ? 'search' : 'searches';
    panel.textContent += ` · ${k.search_calls} ${searches}, ${k.fetch_calls} fetch calls, ${k.pages_requested} pages requested · Free allowance used ${usd.format(Number(k.free_allowance_value_usd))} · Confirmed prepaid spend ${usd.format(Number(k.prepaid_spend_usd))}`;
    if (k.unconfirmed_units) panel.textContent += ` · Missing billing details for ${k.unconfirmed_units} requested units`;
  }
  panel.hidden = false;
}

async function answerUsageQuestion(message) {
  const question = message.toLowerCase().trim().replace(/[?.!]+$/, '');
  if (!/^(?:what did (?:it|this|that|the build) cost|how much did (?:it|this|that|the build) cost|(?:show|show me) (?:the |my )?(?:costs?|api usage|usage receipt)|how many tokens (?:did (?:it|this|we) use|were used))$/.test(question)) return false;
  if (!previousBuild) {
    addMessage('response', 'Build a dataset first. Each export keeps its own API usage receipt.');
    return true;
  }
  try {
    const response = await fetch(`/download/${encodeURIComponent(previousBuild)}/manifest.json`);
    if (!response.ok) throw new Error();
    const manifest = await response.json();
    if (!manifest.claude_usage || !manifest.estimated_api_costs_usd || manifest.claude_calls == null) {
      addMessage('response', 'This older export has an incomplete API receipt. Open its manifest to see which fields were recorded.');
      return true;
    }
    showUsage(manifest);
    await loadBuild(manifest.id);
    addMessage('response', `For the ${manifest.rows}-row export: ${document.querySelector('#usage').textContent}. Reading this receipt used no provider calls.`);
  } catch {
    addMessage('response', 'I could not read the saved receipt. Retry when the dataset server is available.');
  }
  return true;
}

function formatCreemAmount(amount, currency) {
  if (amount == null) return '$5.00';
  try {
    return new Intl.NumberFormat('en-US', {style: 'currency', currency: currency || 'USD'}).format(Number(amount) / 100);
  } catch {
    return `${(Number(amount) / 100).toFixed(2)} ${currency || 'USD'}`;
  }
}

function showCreemBanner(text, tone = '') {
  creemBanner.textContent = text;
  creemBanner.className = `creem-banner${tone ? ' ' + tone : ''}`;
  creemBanner.hidden = false;
}

function renderModelPlan(plan) {
  if (!plan || !plan.tables || !plan.tables.length) {
    modelPlanBox.hidden = true;
    return;
  }
  modelPlanBox.replaceChildren();
  const modeLabel = plan.needs_bridge_join && plan.join_strategy?.bridge_field
    ? `Multi-source synthesis on ${plan.join_strategy.bridge_field}`
    : (plan.include_images ? 'Multimodal photo + structured attributes' : 'Autonomous Claude orchestration');
  const photoSuffix = plan.include_images && plan.needs_bridge_join ? ' + verified photos' : '';
  modelPlanBox.append(element('h3', `Orchestrator Plan · ${plan.task_type} (${modeLabel}${photoSuffix})`));
  if (plan.reasoning) modelPlanBox.append(element('p', plan.reasoning));
  const list = element('ul');
  for (const table of plan.tables) {
    const item = element('li');
    const fieldList = (table.fields || []).map((f) => f.unit ? `${f.name} (${f.unit})` : f.name).join(', ');
    item.append(element('strong', `${table.name}: `), document.createTextNode(fieldList));
    list.append(item);
  }
  modelPlanBox.append(list);
  modelPlanBox.hidden = false;
}

function hydratePreviewImages(id) {
  for (const image of outputRows.querySelectorAll('img[data-filename]')) {
    image.src = `/image/${id}/${image.dataset.filename}`;
  }
}

function updatePaywallUI({id, totalRows, shownRows, lockedRows, unlocked, receipt, downloadFilename}) {
  const filename = downloadFilename || 'dataset.jsonl';
  const isZip = filename === 'dataset.zip';
  manifestLink.href = `/download/${id}/manifest.json`;
  previewLink.href = isZip ? `/download/${id}/preview.zip` : `/download/${id}/preview.jsonl`;
  previewLink.textContent = isZip ? 'Download free preview ZIP' : 'Download free preview JSONL';
  datasetLink.href = `/download/${id}/${filename}`;
  downloads.hidden = false;
  hydratePreviewImages(id);

  if (unlocked) {
    paywallCard.hidden = true;
    creemBuildBtn.hidden = true;
    previewLink.hidden = true;
    datasetLink.hidden = false;
    datasetLink.textContent = isZip
      ? `Download images ZIP (${totalRows.toLocaleString()} rows)`
      : `Download JSONL (${totalRows.toLocaleString()} rows)`;
    creemReceiptLink.href = `/download/${id}/creem_receipt.json`;
    creemReceiptLink.hidden = false;
    if (receipt) {
      const amt = formatCreemAmount(receipt.amount, receipt.currency);
      const idPart = receipt.order_id ? `Order ${receipt.order_id}` : `Checkout ${receipt.checkout_id || ''}`;
      showCreemBanner(`Dataset unlocked via Creem · ${idPart} · ${amt}${receipt.customer_email ? ` · ${receipt.customer_email}` : ''}`, 'paid');
    }
    return;
  }

  datasetLink.hidden = true;
  creemReceiptLink.hidden = true;
  previewLink.hidden = false;
  creemBuildBtn.hidden = false;
  creemBuildBtn.disabled = false;
  creemBuildBtn.textContent = `Unlock all ${totalRows.toLocaleString()} rows ($5) ↗`;

  paywallPill.textContent = `Free preview · ${shownRows} of ${totalRows.toLocaleString()} validated rows`;
  paywallTitle.textContent = lockedRows > 0
    ? `${lockedRows.toLocaleString()} more validated ${lockedRows === 1 ? 'row is' : 'rows are'} locked`
    : `Unlock full ${isZip ? 'images ZIP' : 'JSONL'} export`;
  paywallCopy.textContent = `You are viewing the free sample rows and provenance manifest. Complete Creem checkout ($5 test mode) to unlock all validated rows and download ${filename}.`;
  paywallBtn.disabled = false;
  paywallBtn.textContent = 'Unlock full dataset ($5) ↗';
  paywallCard.hidden = false;
}

let activePollId = 0;

async function pollCreemOrder(orderToken, targetBuildId, {maxAttempts = 90, intervalMs = 2000} = {}) {
  const pollId = ++activePollId;
  showCreemBanner('Waiting for Creem test checkout completion… (complete payment in the Creem tab; this page unlocks automatically)');
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (pollId !== activePollId) return false;
    try {
      const response = await fetch(`/creem/order/${encodeURIComponent(orderToken)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Order verification failed.');
      if (data.paid) {
        const unlockBuild = data.build_id || targetBuildId || previousBuild;
        if (unlockBuild) {
          await loadBuild(unlockBuild);
        } else {
          const amt = formatCreemAmount(data.amount, data.currency);
          showCreemBanner(`Creem test payment verified · Order ${data.order_id} · ${amt}`, 'paid');
        }
        addMessage('response', `Creem payment verified (${data.order_id}, ${formatCreemAmount(data.amount, data.currency)}). Full dataset unlocked for download.`);
        persistActiveSession({build_id: unlockBuild});
        sessionStorage.removeItem('pending-creem-order');
        if (window.location.search.includes('creem_order=')) {
          window.history.replaceState({}, '', '/');
        }
        return true;
      }
      if (data.status === 'expired') {
        showCreemBanner('That Creem test checkout expired before payment completed.', 'error');
        sessionStorage.removeItem('pending-creem-order');
        return false;
      }
    } catch (error) {
      showCreemBanner(`Could not verify Creem order: ${error.message}`, 'error');
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
}

async function startCreemCheckout(button) {
  if (!previousBuild) {
    showCreemBanner('Build a dataset first so Creem can unlock its full export.', 'error');
    return;
  }
  const originalLabel = button.textContent;
  creemBuildBtn.disabled = true;
  paywallBtn.disabled = true;
  button.textContent = 'Opening Creem…';
  try {
    const response = await fetch('/creem/checkout', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        build_id: previousBuild,
        rows: accepted || Number(rowCount.value) || null,
        units: 1,
      }),
    });
    const data = await response.json();
    if (!response.ok || !data.checkout_url) {
      throw new Error(data.error || 'Could not start Creem test checkout.');
    }
    sessionStorage.setItem('pending-creem-order', JSON.stringify({token: data.token, build_id: previousBuild}));
    const popup = window.open(data.checkout_url, '_blank', 'noopener');
    if (!popup) {
      window.location.assign(data.checkout_url);
      return;
    }
    creemBuildBtn.disabled = false;
    paywallBtn.disabled = false;
    button.textContent = originalLabel;
    await pollCreemOrder(data.token, previousBuild);
  } catch (error) {
    showCreemBanner(`Creem checkout error: ${error.message}`, 'error');
    creemBuildBtn.disabled = false;
    paywallBtn.disabled = false;
    button.textContent = originalLabel;
  }
}

creemBuildBtn.addEventListener('click', () => startCreemCheckout(creemBuildBtn));
paywallBtn.addEventListener('click', () => startCreemCheckout(paywallBtn));

async function loadBuild(buildId = null) {
  const endpoint = buildId ? `/builds/${encodeURIComponent(buildId)}` : '/latest-build';
  const response = await fetch(endpoint);
  if (!response.ok) return null;
  const latest = await response.json();
  if (!latest) return null;
  previousBuild = latest.id;
  accepted = latest.rows;
  previewShown = (latest.preview || []).length;
  lockedCount = latest.locked_rows || 0;
  selectStage('complete');
  status.textContent = 'Complete';
  status.className = 'status complete';
  if (latest.estimated_api_costs_usd) {
    const req = latest.requested_rows || latest.rows;
    activity.textContent = `${latest.rows.toLocaleString()} of ${req.toLocaleString()} rows compiled · ${formatSpend(latest.estimated_api_costs_usd)}`;
  }
  sourceList.replaceChildren();
  for (const src of (latest.sources || []).slice(0, previewLimit)) {
    if (!src?.url) continue;
    const item = element('li');
    item.append(sourceLink(src));
    if (src.provider) item.append(element('span', src.provider));
    sourceList.append(item);
  }
  outputRows.replaceChildren();
  for (const row of latest.preview || []) renderRow(row);
  if (latest.unlocked) {
    counts.textContent = `Unlocked export · ${latest.rows.toLocaleString()} validated rows${latest.rows > previewShown ? ` · Showing the first ${previewShown}` : ''}.`;
  } else {
    counts.textContent = `Free preview · Showing ${previewShown} of ${latest.rows.toLocaleString()} validated rows${lockedCount > 0 ? ` (${lockedCount.toLocaleString()} locked)` : ''}.`;
  }
  if (latest.enriched_rows) counts.textContent += ` · ${latest.enriched_rows} enriched with sourced fields`;
  updatePaywallUI({
    id: latest.id,
    totalRows: latest.rows,
    shownRows: previewShown,
    lockedRows: lockedCount,
    unlocked: Boolean(latest.unlocked),
    receipt: latest.creem_receipt,
    downloadFilename: latest.download_filename,
  });
  showUsage(latest);
  renderModelPlan(latest.model_plan);
  return latest;
}

async function initWorkspace() {
  sessionStorage.removeItem('dataset-conversation');
  sessionStorage.removeItem('dataset-conversation-build');
  sessionStorage.removeItem('dataset-brief');
  resetWorkspace();
  await refreshLibrary();

  const params = new URLSearchParams(window.location.search);
  const orderToken = params.get('creem_order');
  const returnedBuildId = params.get('build_id');
  if (orderToken) {
    if (returnedBuildId) previousBuild = returnedBuildId;
    await pollCreemOrder(orderToken, previousBuild, {maxAttempts: 10, intervalMs: 1500});
  }
}

initWorkspace();

function renderRow(row) {
  const article = element('article', null, 'dataset-row');
  if (row.image && row.data && !row.question) {
    article.classList.add('image-row');
    const image = element('img', null, 'dataset-image');
    image.alt = (row.labels || []).join(', ') || 'Dataset photo';
    image.loading = 'lazy';
    image.dataset.filename = row.image.split('/').pop();
    const details = element('div');
    if (row.labels?.length) details.append(element('h3', row.labels.join(' + ')));
    const fields = element('dl', null, 'record-fields');
    for (const [key, value] of Object.entries(row.data).slice(0, 14)) {
      fields.append(element('dt', key));
      const field = element('dd');
      if (value === null || value === undefined) {
        field.append(element('span', 'null (not stated in source)', 'null-val'));
      } else if (Array.isArray(value)) {
        const text = value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', ');
        field.textContent = text.length > 360 ? `${text.slice(0, 360)}…` : text;
      } else {
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        field.textContent = text?.length > 360 ? `${text.slice(0, 360)}…` : text;
      }
      if (row.field_sources?.[key]) {
        field.append(document.createTextNode(' '), sourceLink({
          ...row.field_sources[key], title: row.field_sources[key].provider || 'Field source',
        }));
      }
      fields.append(field);
    }
    details.append(fields);
    const imgRef = row.image_reference || row.reference;
    const citation = element('div', null, 'citation');
    if (row.width && row.height && imgRef?.license) {
      citation.append(element('span', `Photo: ${row.width} × ${row.height} px · ${imgRef.license}`));
    }
    if (imgRef?.url) {
      citation.append(sourceLink({title: 'Open source photo', url: imgRef.url}));
    }
    details.append(citation);
    article.append(image, details);
    outputRows.append(article);
    return;
  }
  if (row.image) {
    article.classList.add('image-row');
    const image = element('img', null, 'dataset-image');
    image.alt = row.labels.join(', ');
    image.loading = 'lazy';
    image.dataset.filename = row.image.split('/').pop();
    const details = element('div');
    details.append(element('h3', row.labels.join(' + ')));
    details.append(element('p', `${row.width} × ${row.height} px · ${row.reference.license}`, 'row-text'));
    if (row.reference.url) {
      details.append(sourceLink({title: 'Open source image', url: row.reference.url}));
    }
    article.append(image, details);
    outputRows.append(article);
    return;
  }
  if (row.sentiment) {
    article.append(element('h3', row.sentiment === 'positive' ? 'Positive post' : 'Negative post'));
    if (row.text) article.append(element('p', row.text, 'row-text'));
    const citation = element('div', null, 'citation');
    citation.append(sourceLink({title: 'Open original X post', url: row.post_url}));
    if (row.text_type === 'paraphrase') citation.append(element('span', 'Paraphrase'));
    if (row.published_at) citation.append(element('span', row.published_at.slice(0, 10)));
    article.append(citation);
    outputRows.append(article);
    return;
  }
  if (row.data && !row.question) {
    const fields = element('dl', null, 'record-fields');
    for (const [key, value] of Object.entries(row.data).slice(0, 14)) {
      fields.append(element('dt', key));
      const field = element('dd');
      if (value === null || value === undefined) {
        field.append(element('span', 'null (not stated in source)', 'null-val'));
      } else if (key === 'image_url' && typeof value === 'string' && value.startsWith('https://')) {
        field.append(sourceLink({url: value, title: 'Product image'}));
      } else if (Array.isArray(value)) {
        const text = value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', ');
        field.textContent = text.length > 360 ? `${text.slice(0, 360)}…` : text;
      } else {
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        field.textContent = text?.length > 360 ? `${text.slice(0, 360)}…` : text;
      }
      if (row.field_sources?.[key]) {
        field.append(document.createTextNode(' '), sourceLink({
          ...row.field_sources[key], title: row.field_sources[key].provider || 'Field source',
        }));
      }
      fields.append(field);
    }
    article.append(fields);
    if (row.reference) article.append(sourceLink(row.reference));
    outputRows.append(article);
    return;
  }
  article.append(element('h3', row.question));
  const answerGrid = element('div', null, row.answers ? 'answer-grid comparison' : 'answer-grid');
  (row.answers || [row]).forEach(({year, answer, reference}) => {
    const cell = element('div', null, 'answer');
    if (year) cell.append(element('h4', String(year)));
    cell.append(element('p', answer));
    const citation = element('div', null, 'citation');
    citation.append(sourceLink(reference));
    if (reference.release) citation.append(element('span', reference.release, 'release'));
    cell.append(citation);
    answerGrid.append(cell);
  });
  article.append(answerGrid);
  outputRows.append(article);
}

function renderEvent(data) {
  switch (data.event) {
    case 'orchestrator_step':
      selectStage(data.rows > 0 ? 'validate' : 'search');
      activity.textContent = `Claude orchestrating research (step ${data.turn}/${data.max_turns}, ${data.rows}/${data.target} rows verified)…`;
      break;
    case 'orchestrator_tools':
      activity.textContent = `Claude running ${(data.tools || []).join(', ')}…`;
      break;
    case 'monitor_created':
      activity.textContent = `Created live Keenable monitor: ${data.monitor?.name || 'active'}.`;
      break;
    case 'model_plan':
      selectStage('search');
      renderModelPlan(data.plan);
      activity.textContent = data.plan?.needs_bridge_join
        ? `Compiling 2 source tables and joining on ${data.plan.join_strategy?.bridge_field || 'shared key'}…`
        : 'Compiling structured records for your model…';
      break;
    case 'requirements':
      selectStage('search');
      activity.textContent = data.status === 'planning'
        ? 'Claude is planning how to produce the requested records…'
        : `Checking required fields: ${data.fields.join(', ') || 'fields in your brief'}.`;
      break;
    case 'page_analysis':
      selectStage(data.status === 'reading' ? 'fetch' : 'generate');
      activity.textContent = data.status === 'reading' ? 'Reading the page specified in your brief…'
        : `Counted ${data.words.toLocaleString()} words across the page body. Saving ${data.rows} ranked records…`;
      break;
    case 'replan':
      selectStage('search');
      activity.textContent = 'Claude is revising the source search after no new records passed validation…';
      break;
    case 'enrichment_evidence':
      activity.textContent = `Read ${data.count} evidence records for missing fields.`;
      break;
    case 'enrichment_review':
      selectStage('validate');
      activity.textContent = `Claude is matching ${data.rows} records against ${data.sources} sources…`;
      break;
    case 'enrichment_audit':
      selectStage('validate');
      activity.textContent = `Claude is checking ${data.count} proposed field matches independently…`;
      break;
    case 'coverage':
      activity.textContent = `${data.complete} of ${data.checked} reviewed records had evidence for every required field.`;
      break;
    case 'import_audit':
      selectStage('validate');
      activity.textContent = `Checking ${data.count} shortlisted records against your inclusion and exclusion rules…`;
      break;
    case 'catalog':
      selectStage('search');
      activity.textContent = data.follow_up ? 'Checking the previous export for matching rows…' : 'Looking for reusable datasets…';
      rowCount.value = data.requested;
      sessionStorage.setItem('dataset-rows', String(data.requested));
      break;
    case 'atlas':
      activity.textContent = `${data.available} matching snapshot rows. ${data.join}`;
      break;
    case 'usage':
      showUsage(data);
      break;
    case 'dataset_source': {
      if (sourceList.childElementCount >= previewLimit) break;
      const item = element('li');
      item.append(sourceLink(data.source));
      item.append(element('span', `Dataset API · ${data.source.license}`));
      sourceList.append(item);
      break;
    }
    case 'review':
      selectStage('validate');
      activity.textContent = `Claude is checking ${data.count} existing rows against the brief…`;
      break;
    case 'image_search':
      selectStage('search');
      activity.textContent = `Finding reusable photos for ${data.labels.join(' + ')}…`;
      break;
    case 'image_review':
      selectStage('validate');
      activity.textContent = `Claude is checking ${data.count} images for ${data.labels.join(' + ')}…`;
      break;
    case 'import_progress':
      rejected = data.rejected;
      updateCounts();
      activity.textContent = `${data.imported + data.reused} matching rows from existing data.`;
      break;
    case 'search':
      selectStage('search');
      activity.textContent = 'Keenable is finding primary sources…';
      break;
    case 'search_complete':
      activity.textContent = `Keenable found ${data.matches} results and shortlisted ${data.selected} source pages.`;
      break;
    case 'fetch':
      selectStage('fetch');
      activity.textContent = `Reading ${data.count} source pages…`;
      break;
    case 'fetch_complete':
      activity.textContent = `Keenable retrieved ${data.available} of ${data.count} pages. Selecting usable evidence…`;
      break;
    case 'direct_evidence':
      activity.textContent = `Using ${data.count} indexed records or publisher files directly.`;
      break;
    case 'source': {
      if (sourceList.childElementCount >= previewLimit) break;
      const row = element('li');
      row.append(sourceLink(data.source));
      const version = data.source.release ? `${data.source.release} · ` : '';
      row.append(element('span', `${version}${data.evidence_blocks} passages`));
      sourceList.append(row);
      break;
    }
    case 'source_skipped':
      if (sourceList.childElementCount < previewLimit) {
        sourceList.append(element('li', `Skipped: ${data.source.title}`));
      }
      break;
    case 'generate':
      selectStage('generate');
      activity.textContent = `Claude is generating up to ${data.requested} rows from ${data.passages} evidence passages…`;
      break;
    case 'batch_reduced':
      activity.textContent = `Using a smaller batch of ${data.requested} rows.`;
      break;
    case 'generation_review':
      selectStage('validate');
      activity.textContent = `Checking ${data.count} generated rows against their source evidence…`;
      break;
    case 'row':
      selectStage('validate');
      activity.textContent = data.row.image ? 'Saving verified image files…' : 'Checking evidence and references…';
      if (previewShown < previewLimit) {
        renderRow(data.row);
        previewShown += 1;
      }
      accepted += 1;
      updateCounts();
      break;
    case 'row_locked':
      selectStage('validate');
      activity.textContent = 'Validating additional rows (locked until Creem unlock)…';
      accepted += 1;
      lockedCount += 1;
      updateCounts();
      break;
    case 'row_rejected':
      selectStage('validate');
      rejected += 1;
      updateCounts();
      break;
    case 'progress':
      activity.textContent = `${data.rows.toLocaleString()} of ${data.requested.toLocaleString()} rows written · ${formatSpend(data.estimated_api_costs_usd)}`;
      break;
    case 'complete': {
      selectStage('complete');
      status.textContent = 'Complete';
      status.className = 'status complete';
      const {id, requested_rows: requested, rows, stop_reason: reason, budget_provider: provider,
        estimated_api_costs_usd: costs, unlocked, locked_rows: lockedRows = 0} = data.manifest;
      const reasons = {
        budget_reached: `${provider} budget reached`,
        sources_exhausted: 'Usable sources exhausted',
        provider_error: 'Provider paused the build',
        filter_applied: 'Follow-up filter applied',
        no_validated_progress: 'Stopped after three batches with no new verified records',
        partial_evidence: 'Unverified fields left null',
      };
      activity.textContent = `${rows.toLocaleString()} of ${requested.toLocaleString()} rows compiled · ${formatSpend(costs)}`;
      if (reasons[reason]) activity.textContent += ` · ${reasons[reason]}`;
      lockedCount = lockedRows;
      previousBuild = id;
      if (unlocked) {
        counts.textContent = `Unlocked export · ${rows.toLocaleString()} validated rows${rows > previewShown ? ` · Showing the first ${previewShown}` : ''}.`;
      } else {
        counts.textContent = `Free preview · Showing ${previewShown} of ${rows.toLocaleString()} validated rows${lockedRows > 0 ? ` (${lockedRows.toLocaleString()} locked)` : ''}.`;
      }
      if (data.manifest.enriched_rows) counts.textContent += ` · ${data.manifest.enriched_rows} enriched with sourced fields`;
      updatePaywallUI({
        id,
        totalRows: rows,
        shownRows: previewShown,
        lockedRows,
        unlocked: Boolean(unlocked),
        receipt: null,
        downloadFilename: data.manifest.download_filename,
      });
      showUsage(data.manifest);
      const parts = [];
      if (data.manifest.imported_rows) parts.push(`${data.manifest.imported_rows} imported`);
      if (data.manifest.reused_rows) parts.push(`${data.manifest.reused_rows} reused`);
      if (data.manifest.generated_rows) parts.push(`${data.manifest.generated_rows} generated`);
      if (data.manifest.computed_rows) parts.push(`${data.manifest.computed_rows} counted from the page`);
      const join = data.manifest.atlas_snapshot?.join;
      const unlockNote = unlocked ? '' : ` Showing ${previewShown} free preview rows — unlock the full export via Creem ($5).`;
      addMessage('response', `${join ? join + ' ' : ''}Compiled ${rows.toLocaleString()} rows${parts.length ? ' (' + parts.join(', ') + ')' : ''}. ${formatSpend(costs)}.${unlockNote}`);
      persistActiveSession({build_id: id, status: 'Complete', activity: activity.textContent});
      refreshBuilds();
      break;
    }
    case 'error':
      showError(data.message);
      break;
  }
}

function showError(message) {
  status.textContent = 'Build stopped';
  status.className = 'status error';
  activity.textContent = message;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const message = brief.value.trim();
  addMessage('request', message);
  brief.value = '';
  submit.disabled = true;
  newConversation.disabled = true;
  if (await answerUsageQuestion(message)) {
    await persistActiveSession();
    submit.disabled = false;
    newConversation.disabled = false;
    return;
  }
  status.textContent = 'Running';
  status.className = 'status running';
  sourceList.replaceChildren();
  outputRows.replaceChildren();
  modelPlanBox.hidden = true;
  document.querySelector('#usage').hidden = true;
  downloads.hidden = true;
  paywallCard.hidden = true;
  creemBanner.hidden = true;
  accepted = 0;
  previewShown = 0;
  lockedCount = 0;
  rejected = 0;
  updateCounts();
  selectStage('search');
  activity.textContent = 'Starting the build…';
  await persistActiveSession({status: 'Running', activity: 'Starting the build…'});

  try {
    const response = await fetch('/build', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        brief: message,
        rows: Number(rowCount.value),
        keenable_budget: keenableBudget.value,
        claude_budget: claudeBudget.value,
        previous_build_id: previousBuild,
      }),
    });
    if (response.status === 409) throw new Error('Another build is running. Try again when it finishes.');
    if (!response.ok || !response.body) throw new Error('The dataset server could not start the build.');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    let finished = false;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const data = JSON.parse(line);
        renderEvent(data);
        if (data.event === 'error') {
          addMessage('response', data.message);
          persistActiveSession({status: 'Build stopped', activity: data.message});
        }
        if (data.event === 'complete' || data.event === 'error') finished = true;
      }
    }
    if (!finished) throw new Error('The build disconnected before it produced an export.');
  } catch (error) {
    showError(error.message);
    addMessage('response', error.message);
    await persistActiveSession({status: 'Build stopped', activity: error.message});
  } finally {
    submit.disabled = false;
    newConversation.disabled = false;
  }
});
