export const stages = [
  {key: 1, id: 'plan', shape: 'square', name: 'Plan'},
  {key: 2, id: 'discover', shape: 'circle', name: 'Search'},
  {key: 3, id: 'read', shape: 'document', name: 'Read'},
  {key: 4, id: 'compile', shape: 'diamond', name: 'Compile'},
  {key: 5, id: 'verify', shape: 'hexagon', name: 'Validate'},
  {key: 6, id: 'export', shape: 'tab', name: 'Export'},
  {key: 7, id: 'payment', shape: 'pill', name: 'Deliver'},
];

const stageById = new Map(stages.map(stage => [stage.id, stage]));
const shortTitles = {
  'Accept dataset brief': 'Brief accepted',
  'Interpret the brief': 'Reading brief',
  'Declare output schema': 'Drafting fields',
  'Set the output fields': 'Fields defined',
  'Search with Keenable': 'Keenable search',
  'Shortlist source pages': 'Sources shortlisted',
  'Read source pages': 'Keenable fetch',
  'Check available pages': 'Keenable pages read',
  'Read from the publisher': 'Publisher data',
  'Run compiler pass': 'Compile records',
  'Join and compile tables': 'Join tables',
  'Write dataset and manifest': 'Files written',
  'Quote calculated': 'Quote ready',
};
const height = branch => branch?.height ?? 0;

function branchFor(stage, left = null, right = null) {
  return {stage, left, right, height: 1 + Math.max(height(left), height(right))};
}

function rotateLeft({stage, left, right}) {
  return branchFor(right.stage, branchFor(stage, left, right.left), right.right);
}

function rotateRight({stage, left, right}) {
  return branchFor(left.stage, left.left, branchFor(stage, left.right, right));
}

function insert(branch, stage) {
  if (!branch) return branchFor(stage);
  let {left, right} = branch;
  if (stage.key < branch.stage.key) left = insert(left, stage);
  else right = insert(right, stage);
  const balance = height(left) - height(right);
  if (balance > 1) {
    if (height(left.right) > height(left.left)) left = rotateLeft(left);
    return rotateRight(branchFor(branch.stage, left, right));
  }
  if (balance < -1) {
    if (height(right.left) > height(right.right)) right = rotateRight(right);
    return rotateLeft(branchFor(branch.stage, left, right));
  }
  return branchFor(branch.stage, left, right);
}

export function observedTree(observed) {
  let tree = null;
  for (const id of observed.keys()) {
    const stage = stageById.get(id);
    if (stage) tree = insert(tree, stage);
  }
  return tree;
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

export function createBuildTree({container, size}) {
  const nodes = new Map();
  const events = new Map();
  let plan = null;
  let providerUsage = null;
  let selected = null;
  let active = null;
  let mode = 'ready';
  let topology = null;
  let layoutFrame = null;
  let linkFrame = null;
  let linkMotionEnd = 0;
  let detailFrame = null;
  const links = element('canvas', '', 'bst-links');
  links.setAttribute('aria-hidden', 'true');
  const ink = links.getContext('2d');
  const root = element('ol', '', 'bst-root');
  container.append(links, root);
  container.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !selected) return;
    event.preventDefault();
    nodes.get(selected).button.focus({preventScroll: true});
    select(null);
  });

  function drawLinks() {
    linkFrame = null;
    const bounds = links.getBoundingClientRect();
    if (!ink || !bounds.width || !bounds.height) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(bounds.width * ratio);
    const height = Math.round(bounds.height * ratio);
    if (links.width !== width) links.width = width;
    if (links.height !== height) links.height = height;
    ink.setTransform(ratio, 0, 0, ratio, 0, 0);
    ink.clearRect(0, 0, bounds.width, bounds.height);
    if (!topology) return;
    const colors = getComputedStyle(container);
    const muted = colors.getPropertyValue('--connector').trim();
    const boxes = new Map([...nodes].map(([id, {glyph}]) => [id, glyph.getBoundingClientRect()]));
    const tones = new Map([...nodes].map(([id, {button}]) =>
      [id, getComputedStyle(button).getPropertyValue('--node-ink').trim()]));

    function connect(parent) {
      const start = boxes.get(parent.stage.id);
      for (const child of [parent.right, parent.left].sort((a, b) => Number(onPath(a)) - Number(onPath(b)))) {
        if (!child) continue;
        const end = boxes.get(child.stage.id);
        const x1 = start.left + start.width / 2 - bounds.left;
        const x2 = end.left + end.width / 2 - bounds.left;
        const y1 = nodes.get(parent.stage.id).card.getBoundingClientRect().bottom - bounds.top;
        const y2 = end.top - bounds.top;
        const elbow = (y1 + y2) / 2;
        ink.strokeStyle = tones.get(child.stage.id) || muted;
        ink.globalAlpha = onPath(child) ? .95 : .48;
        ink.lineWidth = onPath(child) ? 1.6 : 1;
        ink.beginPath();
        ink.moveTo(x1, y1);
        ink.lineTo(x1, elbow);
        ink.lineTo(x2, elbow);
        ink.lineTo(x2, y2);
        ink.stroke();
        connect(child);
      }
    }

    function onPath(branch) {
      return branch && nodes.get(branch.stage.id).card.parentElement.dataset.path === 'true';
    }

    connect(topology);
    if (performance.now() < linkMotionEnd) scheduleLinks();
  }

  function scheduleLinks() {
    if (linkFrame === null) linkFrame = requestAnimationFrame(drawLinks);
  }

  new ResizeObserver(scheduleLinks).observe(container);

  function nodeFor(stage) {
    if (nodes.has(stage.id)) return nodes.get(stage.id);
    const card = element('div', '', 'bst-stage');
    card.dataset.stage = stage.id;
    const button = element('button', '', 'bst-node');
    button.type = 'button';
    const summary = element('span', '', 'node-summary');
    summary.id = `${container.id}-${stage.id}-summary`;
    const preview = element('span', '', 'node-preview');
    preview.id = `${container.id}-${stage.id}-preview`;
    const detail = element('div', '', 'node-detail');
    detail.id = `${container.id}-${stage.id}-details`;
    detail.hidden = true;
    detail.tabIndex = 0;
    detail.setAttribute('role', 'region');
    detail.setAttribute('aria-label', `${stage.name} details`);
    button.setAttribute('aria-controls', detail.id);
    button.setAttribute('aria-describedby', `${summary.id} ${preview.id}`);
    button.setAttribute('aria-expanded', 'false');
    const glyph = element('span', '', 'node-glyph');
    glyph.dataset.shape = stage.shape;
    glyph.setAttribute('aria-hidden', 'true');
    button.append(glyph, element('span', stage.name, 'node-label'), summary, preview);
    button.addEventListener('click', () => select(selected === stage.id ? null : stage.id));
    card.append(button, detail);
    const node = {card, button, glyph, summary, preview, detail};
    nodes.set(stage.id, node);
    return node;
  }

  function renderBranch(branch, side) {
    const {stage, left, right} = branch;
    const item = element('li', '', 'bst-subtree');
    item.dataset.stage = stage.id;
    item.dataset.side = side;
    item.append(nodeFor(stage).card);
    if (left || right) {
      const children = element('ol', '', 'bst-children');
      if (left) children.append(renderBranch(left, 'left'));
      if (right) children.append(renderBranch(right, 'right'));
      item.append(children);
    }
    return item;
  }

  function paint(animate = false) {
    if (layoutFrame !== null) cancelAnimationFrame(layoutFrame);
    layoutFrame = null;
    const motion = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mounted = [...root.querySelectorAll('.bst-stage')];
    const before = motion ? new Map(mounted.map(card => [card, card.getBoundingClientRect()])) : new Map();
    for (const card of mounted) card.getAnimations().forEach(animation => animation.cancel());
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    topology = observedTree(events);
    root.replaceChildren();
    container.dataset.empty = String(!topology);
    container.dataset.open = String(Boolean(selected));
    size.textContent = events.size ? `${events.size} of ${stages.length}` : '';
    linkMotionEnd = 0;
    if (!topology) {
      scheduleLinks();
      return;
    }
    root.append(renderBranch(topology, 'root'));
    if (focused && root.contains(focused)) focused.focus({preventScroll: true});
    refreshNodes();
    if (motion) {
      for (const card of root.querySelectorAll('.bst-stage')) {
        const previous = before.get(card);
        if (!previous) {
          card.animate([{opacity: .45}, {opacity: 1}], {duration: 95, easing: 'ease-out'});
          continue;
        }
        const now = card.getBoundingClientRect();
        const x = previous.left - now.left;
        const y = previous.top - now.top;
        if (Math.abs(x) > .5 || Math.abs(y) > .5) {
          const duration = 140;
          card.animate(
            [{transform: `translate(${x}px, ${y}px)`}, {transform: 'none'}],
            {duration, easing: 'cubic-bezier(.2,.8,.2,1)'},
          );
          linkMotionEnd = performance.now() + duration + 16;
        }
      }
    }
  }

  function schedulePaint() {
    if (layoutFrame === null) layoutFrame = requestAnimationFrame(() => paint(true));
  }

  function stateFor(stageId) {
    const entries = events.get(stageId) || [];
    if (mode === 'running' && active === stageId) return 'Running';
    if (mode === 'failed' && active === stageId) return 'Stopped';
    if (entries.at(-1)?.state === 'pending') return 'Pending';
    if (entries.at(-1)?.state === 'notice') return 'Review';
    return mode === 'complete' ? 'Recorded' : 'Observed';
  }

  function summaryFor(id) {
    const entries = events.get(id);
    const last = entries.at(-1);
    if (id === 'plan' && plan?.tables?.length) {
      const fields = new Set(plan.tables.flatMap(table => (table.fields || []).map(field => field.name))).size;
      if (fields) return `${fields} ${fields === 1 ? 'field' : 'fields'} planned`;
    }
    if (id === 'discover') {
      const recordedQueries = entries.filter(entry => entry.title === 'Search with Keenable' &&
        entry.detail && !/^Compiler pass \d+\.$/.test(entry.detail)).length;
      const queries = mode === 'complete' ? providerUsage?.search_calls ?? recordedQueries
        : Math.max(recordedQueries, providerUsage?.search_calls || 0);
      if (queries) return `${queries} Keenable ${queries === 1 ? 'search' : 'searches'}`;
    }
    if (id === 'read') {
      const requested = entries.reduce((total, entry) => {
        if (!['Read source pages', 'Fetch with Keenable'].includes(entry.title)) return total;
        return total + Number(entry.detail?.match(/^Requested (\d+) pages/)?.[1] || 0);
      }, 0);
      const pages = mode === 'complete' ? providerUsage?.pages_requested ?? requested
        : Math.max(requested, providerUsage?.pages_requested || 0);
      if (pages) return `Keenable · ${pages} requested`;
      const sources = new Set(entries.filter(entry => entry.link && entry.state !== 'notice').map(entry => entry.link)).size;
      if (sources) return `${sources} ${sources === 1 ? 'source' : 'sources'} read`;
    }
    if (id === 'compile') {
      const match = last.detail?.match(/\b([\d,]+) output rows/);
      if (match) return `${match[1]} rows joined`;
    }
    if (id === 'verify') {
      const match = last.detail?.match(/^([\d,]+) exported rows\./);
      if (match) return `${match[1]} validated`;
    }
    if (id === 'export' && /^dataset\.(jsonl|zip)$/.test(last.detail || '')) return last.detail;
    return shortTitles[last.title] || last.title;
  }

  function previewFor(id) {
    const entries = events.get(id);
    const last = entries.at(-1);
    if (id === 'plan') {
      const fields = plan?.tables?.flatMap(table => (table.fields || []).map(field => field.name.replaceAll('_', ' '))) || [];
      return fields.length ? fields.slice(0, 3).join(', ') : last.detail;
    }
    if (id === 'discover') {
      return entries.findLast(entry => entry.title === 'Search with Keenable' && !/^Compiler pass \d+\.$/.test(entry.detail || ''))?.detail || last.detail;
    }
    if (id === 'read') return entries.findLast(entry => entry.link)?.title || last.detail;
    if (id === 'verify') return last.detail?.match(/([\d,]+) rejected\./)?.[0] || last.detail;
    return /^Compiler pass \d+\.$/.test(last.detail || '') ? '' : last.detail;
  }

  function refreshNodes() {
    const key = stageById.get(selected || active)?.key;
    const path = new Set();
    for (let cursor = topology; key && cursor; cursor = key < cursor.stage.key ? cursor.left : cursor.right) {
      path.add(cursor.stage.id);
      if (key === cursor.stage.key) break;
    }
    for (const [id, {card, button, summary, preview, detail}] of nodes) {
      if (!root.contains(button)) continue;
      const label = stateFor(id);
      card.dataset.state = label.toLowerCase().replaceAll(' ', '-');
      button.setAttribute('aria-label', `${stageById.get(id).name}, ${label.toLowerCase()}`);
      card.parentElement.dataset.path = String(path.has(id));
      button.setAttribute('aria-expanded', String(id === selected));
      detail.hidden = id !== selected;
      const caption = summaryFor(id);
      if (summary.textContent !== caption) {
        summary.textContent = caption;
        summary.title = caption;
      }
      const example = previewFor(id)?.trim() || '';
      if (preview.textContent !== example) {
        preview.textContent = example;
        preview.title = example;
      }
      preview.hidden = !example || example === caption;
    }
    scheduleLinks();
  }

  function describe(entry) {
    const item = element('li', '', 'node-event');
    const title = shortTitles[entry.title] || entry.title;
    item.append(entry.link ? evidenceLink(entry.link, title) : element('strong', title));
    if (entry.detail) item.append(element('p', entry.detail));
    if (entry.children?.length) {
      const list = element('ol');
      entry.children.forEach(child => list.append(describe(child)));
      item.append(list);
    }
    return item;
  }

  function refreshDetails() {
    if (detailFrame !== null) cancelAnimationFrame(detailFrame);
    detailFrame = null;
    const node = nodes.get(selected);
    if (!node) return;
    const entries = events.get(selected);
    const {detail} = node;
    const scroll = detail.scrollTop;
    const activeLink = detail.contains(document.activeElement) ? document.activeElement.href : null;
    const list = element('ol', '', 'node-events');
    const visible = entries.filter(entry => entry.title !== 'Run compiler pass' && !/^Compiler pass \d+\.$/.test(entry.detail || ''));
    const eventsToShow = visible.length ? visible : entries;
    detail.replaceChildren();
    if (selected === 'plan' && plan?.reasoning) {
      const full = plan.reasoning.trim();
      const compact = full.split(/\s+/).length > 34 ? full.replace(/\s*\([^()]*\)/g, '') : full;
      const words = compact.trim().split(/\s+/);
      const note = element('p', words.slice(0, 34).join(' ') + (words.length > 34 ? '…' : ''), 'node-plan');
      note.title = full;
      detail.append(note);
    }
    for (const entry of eventsToShow.slice(-80).reverse()) list.append(describe(entry));
    if (eventsToShow.length > 80) list.append(element('li', 'Most recent 80 events', 'node-event'));
    detail.append(list);
    detail.scrollTop = scroll;
    if (activeLink) [...detail.querySelectorAll('a')].find(link => link.href === activeLink)?.focus({preventScroll: true});
  }

  function setPlan(value) {
    plan = value ?? null;
    refreshNodes();
    if (selected === 'plan') refreshDetails();
  }

  function select(stageId) {
    selected = stageId;
    refreshDetails();
    paint(true);
    if (stageId && container.clientWidth > container.parentElement.clientWidth) {
      nodes.get(stageId).card.scrollIntoView({block: 'nearest', inline: 'nearest'});
    }
  }

  function normalize(entry) {
    if (entry.phase !== 'sources') return entry;
    return {...entry, phase: entry.title.includes('Search') || entry.title.includes('dataset') ? 'discover' : 'read'};
  }

  function add(raw, follow = true, restoring = false) {
    const entry = normalize(raw);
    if (!stageById.has(entry.phase)) return;
    const first = !events.has(entry.phase);
    if (first) events.set(entry.phase, []);
    const group = events.get(entry.phase);
    const same = entry.phase === 'payment' && group.findIndex(event => event.title === entry.title);
    if (typeof same === 'number' && same >= 0) group[same] = entry;
    else group.push(entry);
    if (follow && mode === 'running') active = entry.phase;
    if (restoring) return;
    if (first) {
      if (mode === 'running') schedulePaint();
      else paint();
    }
    refreshNodes();
    if (selected === entry.phase && detailFrame === null) {
      detailFrame = requestAnimationFrame(refreshDetails);
    }
  }

  paint();

  return {
    add,
    setPlan,
    setProviderUsage(value) {
      if (providerUsage === value) return;
      providerUsage = value;
      refreshNodes();
    },
    reset(nextMode = 'ready') {
      events.clear();
      nodes.clear();
      selected = null;
      active = null;
      mode = nextMode;
      plan = null;
      providerUsage = null;
      refreshDetails();
      paint();
    },
    finish(nextMode) {
      mode = nextMode;
      if (layoutFrame !== null) paint(true);
      else refreshNodes();
    },
    restore(steps) {
      this.reset('complete');
      steps.forEach(entry => add(entry, false, true));
      paint();
    },
  };
}
