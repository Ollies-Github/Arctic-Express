export const stages = [
  {key: 1, id: 'plan', name: 'Plan', description: 'Interpret the brief and define the required fields.'},
  {key: 2, id: 'discover', name: 'Discover', description: 'Locate candidate datasets, publisher pages, and images.'},
  {key: 3, id: 'read', name: 'Read', description: 'Retrieve source data and identify usable evidence.'},
  {key: 4, id: 'compile', name: 'Compile', description: 'Convert evidence into records and join compatible data.'},
  {key: 5, id: 'verify', name: 'Validate', description: 'Check the records against the brief and their citations.'},
  {key: 6, id: 'export', name: 'Export', description: 'Write the dataset and its provenance manifest.'},
  {key: 7, id: 'payment', name: 'Deliver', description: 'Quote and release the full export through Creem.'},
];

export function binaryIndex(entries, start = 0, end = entries.length) {
  if (start >= end) return null;
  const mid = start + Math.floor((end - start) / 2);
  return {stage: entries[mid], left: binaryIndex(entries, start, mid), right: binaryIndex(entries, mid + 1, end)};
}

function element(tag, label, name) {
  const part = document.createElement(tag);
  if (label) part.textContent = label;
  if (name) part.className = name;
  return part;
}

export function evidenceLink(url, name) {
  try {
    const address = new URL(url);
    if (address.protocol === 'https:') {
      const link = element('a', name || address.hostname);
      link.href = address.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return link;
    }
  } catch {
    // Older exports may contain incomplete source metadata.
  }
  return element('span', name || 'Source unavailable');
}

export function createBuildTree({container, heading, description, count, log}) {
  const nodes = new Map();
  const events = new Map();
  let selected = 'compile';
  let active = null;
  let mode = 'ready';
  let manual = false;

  function renderBranch(branch) {
    const {stage, left, right} = branch;
    const item = element('li', '', 'bst-subtree');
    const button = element('button', '', 'bst-node');
    button.type = 'button';
    button.setAttribute('aria-controls', log.id);
    const name = element('strong', stage.name);
    const state = element('span', '', 'node-state');
    button.append(element('span', String(stage.key).padStart(2, '0'), 'node-key'), name, state);
    button.addEventListener('click', event => {
      manual = true;
      select(stage.id);
      if (event.detail > 0 && window.matchMedia('(max-width: 820px)').matches) {
        heading.scrollIntoView({block: 'nearest'});
      }
    });
    item.append(button);
    nodes.set(stage.id, {button, state});
    if (left || right) {
      const children = element('ol', '', 'bst-children');
      if (left) children.append(renderBranch(left));
      if (right) children.append(renderBranch(right));
      item.append(children);
    }
    return item;
  }

  function stateFor(stageId) {
    const entries = events.get(stageId) || [];
    if (!entries.length) return mode === 'complete' || mode === 'failed' ? 'No trace' : 'Waiting';
    if (mode === 'running' && active === stageId) return 'Running';
    if (mode === 'failed' && active === stageId) return 'Stopped';
    if (entries.at(-1)?.state === 'pending') return 'Pending';
    if (entries.at(-1)?.state === 'notice') return 'Review';
    return mode === 'complete' ? 'Recorded' : 'Observed';
  }

  function refreshNodes() {
    for (const stage of stages) {
      const {button, state} = nodes.get(stage.id);
      const label = stateFor(stage.id);
      state.textContent = label;
      button.dataset.state = label.toLowerCase().replaceAll(' ', '-');
      button.setAttribute('aria-pressed', String(stage.id === selected));
    }
  }

  function describe(entry) {
    const item = element('li', '', 'stage-event');
    item.append(entry.link ? evidenceLink(entry.link, entry.title) : element('strong', entry.title));
    if (entry.detail) item.append(element('p', entry.detail));
    if (entry.children?.length) {
      const list = element('ol');
      entry.children.forEach(child => list.append(describe(child)));
      item.append(list);
    }
    return item;
  }

  function refreshInspector() {
    const stage = stages.find(entry => entry.id === selected);
    const visible = events.get(selected) || [];
    heading.textContent = `${String(stage.key).padStart(2, '0')} ${stage.name}`;
    description.textContent = stage.description;
    count.textContent = visible.length ? `${visible.length.toLocaleString()} ${visible.length === 1 ? 'event' : 'events'}` : '';
    log.replaceChildren();
    if (!visible.length) {
      log.append(element('li', 'No events recorded for this stage.', 'empty-log'));
      return;
    }
    for (const entry of visible.slice(-80)) log.append(describe(entry));
    if (visible.length > 80) log.prepend(element('li', 'Showing the most recent 80 events.', 'empty-log'));
  }

  function select(stageId) {
    selected = stageId;
    refreshNodes();
    refreshInspector();
  }

  function normalize(entry) {
    if (entry.phase !== 'sources') return entry;
    return {...entry, phase: entry.title.includes('Search') || entry.title.includes('dataset') ? 'discover' : 'read'};
  }

  function add(raw, follow = true) {
    const entry = normalize(raw);
    if (!nodes.has(entry.phase)) return;
    if (!events.has(entry.phase)) events.set(entry.phase, []);
    const group = events.get(entry.phase);
    const same = entry.phase === 'payment' && group.findIndex(event => event.title === entry.title);
    if (typeof same === 'number' && same >= 0) group[same] = entry;
    else group.push(entry);
    if (follow && mode === 'running') active = entry.phase;
    if (follow && !manual && active) selected = active;
    refreshNodes();
    if (selected === entry.phase || (follow && !manual)) refreshInspector();
  }

  const root = element('ol', '', 'bst-root');
  root.append(renderBranch(binaryIndex(stages)));
  container.append(root);
  refreshNodes();
  refreshInspector();

  return {
    add,
    reset(nextMode = 'ready') {
      events.clear();
      active = null;
      manual = false;
      mode = nextMode;
      select(nextMode === 'running' ? 'plan' : 'compile');
    },
    finish(nextMode) {
      mode = nextMode;
      refreshNodes();
    },
    restore(steps) {
      this.reset('complete');
      steps.forEach(entry => add(entry, false));
      select(events.has('compile') ? 'compile' : 'export');
    },
  };
}
