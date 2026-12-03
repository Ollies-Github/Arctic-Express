const form = document.querySelector('#build-form');
const brief = document.querySelector('#brief');
const rowCount = document.querySelector('#row-count');
const keenableBudget = document.querySelector('#keenable-budget');
const claudeBudget = document.querySelector('#claude-budget');
const submit = document.querySelector('#submit');
const status = document.querySelector('#status');
const activity = document.querySelector('#activity');
const sourceList = document.querySelector('#sources');
const outputRows = document.querySelector('#output-rows');
const counts = document.querySelector('#counts');
const downloads = document.querySelector('#downloads');
const conversation = document.querySelector('#conversation');
const newConversation = document.querySelector('#new-conversation');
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
let rejected = 0;
let previousBuild = sessionStorage.getItem('dataset-conversation-build') || null;
let history;
try {
  history = JSON.parse(sessionStorage.getItem('dataset-conversation') || '[]');
} catch {
  history = [];
}
const previewLimit = 30;

brief.value = sessionStorage.getItem('dataset-brief') ?? (previousBuild ? '' : examples.math);
rowCount.value = sessionStorage.getItem('dataset-rows') ?? rowCount.value;
const priorBudget = sessionStorage.getItem('dataset-budget');
if (priorBudget !== null && Number.isFinite(Number(priorBudget))) {
  const cents = Math.round(Number(priorBudget) * 100);
  const keenableCents = Math.round(cents * 0.9);
  keenableBudget.value = (keenableCents / 100).toFixed(2);
  claudeBudget.value = ((cents - keenableCents) / 100).toFixed(2);
}
keenableBudget.value = sessionStorage.getItem('dataset-keenable-budget') ?? keenableBudget.value;
claudeBudget.value = sessionStorage.getItem('dataset-claude-budget') ?? claudeBudget.value;
for (const [input, key] of [
  [brief, 'dataset-brief'], [rowCount, 'dataset-rows'],
  [keenableBudget, 'dataset-keenable-budget'], [claudeBudget, 'dataset-claude-budget'],
]) {
  input.addEventListener('input', () => sessionStorage.setItem(key, input.value));
}
document.querySelectorAll('[data-example]').forEach((button) => {
  button.addEventListener('click', () => {
    brief.value = examples[button.dataset.example];
    sessionStorage.setItem('dataset-brief', brief.value);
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
  history = [...history, {role, text}].slice(-12);
  sessionStorage.setItem('dataset-conversation', JSON.stringify(history));
  drawConversation();
}

drawConversation();
newConversation.addEventListener('click', () => {
  history = [];
  previousBuild = null;
  sessionStorage.removeItem('dataset-conversation');
  sessionStorage.removeItem('dataset-conversation-build');
  sessionStorage.removeItem('dataset-brief');
  brief.value = '';
  drawConversation();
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

function selectStage(name) {
  const index = name === 'complete' ? stageItems.length : stageItems.findIndex((item) => item.dataset.stage === name);
  stageItems.forEach((stage, i) => {
    stage.classList.toggle('done', i < index);
    stage.classList.toggle('active', i === index);
    if (i === index) stage.setAttribute('aria-current', 'step');
    else stage.removeAttribute('aria-current');
  });
}

function updateCounts() {
  counts.textContent = [`${accepted} validated`, `${rejected} rejected`].join(' · ');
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
    showDownloads(manifest.id);
    addMessage('response', `For the ${manifest.rows}-row export: ${document.querySelector('#usage').textContent}. Reading this receipt used no provider calls.`);
  } catch {
    addMessage('response', 'I could not read the saved receipt. Retry when the dataset server is available.');
  }
  return true;
}

function showDownloads(id, filename = 'dataset.jsonl') {
  const link = document.querySelector('#dataset-link');
  link.href = `/download/${id}/${filename}`;
  link.textContent = filename === 'dataset.zip' ? 'Download images ZIP' : 'Download JSONL';
  document.querySelector('#manifest-link').href = `/download/${id}/manifest.json`;
  downloads.hidden = false;
  for (const image of outputRows.querySelectorAll('img[data-filename]')) {
    image.src = `/image/${id}/${image.dataset.filename}`;
  }
}

const initialBuild = previousBuild;
fetch(initialBuild ? `/builds/${encodeURIComponent(initialBuild)}` : '/latest-build').then((response) => response.ok ? response.json() : null).then((latest) => {
  if (latest && initialBuild === previousBuild && status.textContent === 'Ready') {
    counts.textContent = `${initialBuild ? 'Your export' : 'Latest export'} has ${latest.rows.toLocaleString()} rows.`;
    for (const row of latest.preview || []) renderRow(row);
    showDownloads(latest.id, latest.download_filename || undefined);
    showUsage(latest);
  }
}).catch(() => {});

function renderRow(row) {
  const article = element('article', null, 'dataset-row');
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
    for (const [key, value] of Object.entries(row.data).slice(0, 8)) {
      fields.append(element('dt', key));
      const field = element('dd');
      if (key === 'image_url' && typeof value === 'string' && value.startsWith('https://')) {
        field.append(sourceLink({url: value, title: 'Product image'}));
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
      if (accepted < previewLimit) renderRow(data.row);
      accepted += 1;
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
        estimated_api_costs_usd: costs} = data.manifest;
      const reasons = {budget_reached: `${provider} budget reached`, sources_exhausted: 'Usable sources exhausted', provider_error: 'Provider paused the build', filter_applied: 'Follow-up filter applied', no_validated_progress: 'Stopped after three batches with no new verified records'};
      activity.textContent = `${rows.toLocaleString()} of ${requested.toLocaleString()} rows exported · ${formatSpend(costs)}`;
      if (reasons[reason]) activity.textContent += ` · ${reasons[reason]}`;
      if (rows > previewLimit) counts.textContent += ` · Showing the first ${previewLimit}`;
      if (data.manifest.enriched_rows) counts.textContent += ` · ${data.manifest.enriched_rows} enriched with sourced fields`;
      showDownloads(id, data.manifest.download_filename);
      showUsage(data.manifest);
      previousBuild = id;
      sessionStorage.setItem('dataset-conversation-build', id);
      const parts = [];
      if (data.manifest.imported_rows) parts.push(`${data.manifest.imported_rows} imported`);
      if (data.manifest.reused_rows) parts.push(`${data.manifest.reused_rows} reused`);
      if (data.manifest.generated_rows) parts.push(`${data.manifest.generated_rows} generated`);
      if (data.manifest.computed_rows) parts.push(`${data.manifest.computed_rows} counted from the page`);
      const join = data.manifest.atlas_snapshot?.join;
      addMessage('response', `${join ? join + ' ' : ''}Exported ${rows.toLocaleString()} rows${parts.length ? ' (' + parts.join(', ') + ')' : ''}. ${formatSpend(costs)}.`);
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
  sessionStorage.removeItem('dataset-brief');
  submit.disabled = true;
  newConversation.disabled = true;
  if (await answerUsageQuestion(message)) {
    submit.disabled = false;
    newConversation.disabled = false;
    return;
  }
  status.textContent = 'Running';
  status.className = 'status running';
  sourceList.replaceChildren();
  outputRows.replaceChildren();
  document.querySelector('#usage').hidden = true;
  downloads.hidden = true;
  accepted = 0;
  rejected = 0;
  updateCounts();
  selectStage('search');
  activity.textContent = 'Starting the build…';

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
        if (data.event === 'error') addMessage('response', data.message);
        if (data.event === 'complete' || data.event === 'error') finished = true;
      }
    }
    if (!finished) throw new Error('The build disconnected before it produced an export.');
  } catch (error) {
    showError(error.message);
    addMessage('response', error.message);
  } finally {
    submit.disabled = false;
    newConversation.disabled = false;
  }
});
