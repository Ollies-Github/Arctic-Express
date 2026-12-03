export const stages = [
  {key: 1, id: 'plan', shape: 'square', name: 'Plan', description: 'Interpret the brief and define the required fields.'},
  {key: 2, id: 'discover', shape: 'circle', name: 'Search', description: 'Locate candidate datasets, publisher pages, and images.'},
  {key: 3, id: 'read', shape: 'document', name: 'Read', description: 'Retrieve source data and identify usable evidence.'},
  {key: 4, id: 'compile', shape: 'diamond', name: 'Compile', description: 'Convert evidence into records and join compatible data.'},
  {key: 5, id: 'verify', shape: 'hexagon', name: 'Validate', description: 'Check the records against the brief and their citations.'},
  {key: 6, id: 'export', shape: 'tab', name: 'Export', description: 'Write the dataset and its provenance manifest.'},
  {key: 7, id: 'payment', shape: 'pill', name: 'Deliver', description: 'Quote and release the full export through Creem.'},
];

const stageById = new Map(stages.map(stage => [stage.id, stage]));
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

export function createBuildTree({container, heading, resetFilter, log, size, plan}) {
  const nodes = new Map();
  const events = new Map();
  const timeline = [];
  let selected = null;
  let active = null;
  let mode = 'ready';
  let topology = null;
  let layoutFrame = null;
  let linkFrame = null;
  let linkMotionEnd = 0;
  let activityFrame = null;
  const links = element('canvas', '', 'bst-links');
  links.setAttribute('aria-hidden', 'true');
  const ink = links.getContext('2d');
  const root = element('ol', '', 'bst-root');
  container.append(links, root);
  resetFilter.addEventListener('click', () => select(null));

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
        const y1 = nodes.get(parent.stage.id).button.getBoundingClientRect().bottom - bounds.top;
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
      return branch && nodes.get(branch.stage.id).button.parentElement.dataset.path === 'true';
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
    const button = element('button', '', 'bst-node');
    button.type = 'button';
    button.setAttribute('aria-controls', log.id);
    button.dataset.stage = stage.id;
    const glyph = element('span', '', 'node-glyph');
    glyph.dataset.shape = stage.shape;
    glyph.setAttribute('aria-hidden', 'true');
    button.append(glyph, element('span', stage.name, 'node-label'));
    button.addEventListener('click', () => select(selected === stage.id ? null : stage.id));
    const node = {button, glyph};
    nodes.set(stage.id, node);
    return node;
  }

  function renderBranch(branch, side) {
    const {stage, left, right} = branch;
    const item = element('li', '', 'bst-subtree');
    item.dataset.stage = stage.id;
    item.dataset.side = side;
    item.append(nodeFor(stage).button);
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
    const mounted = [...root.querySelectorAll('.bst-node')];
    const before = motion ? new Map(mounted.map(button => [button, button.getBoundingClientRect()])) : new Map();
    for (const button of mounted) button.getAnimations().forEach(animation => animation.cancel());
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    topology = observedTree(events);
    root.replaceChildren();
    container.dataset.empty = String(!topology);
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
      for (const button of root.querySelectorAll('.bst-node')) {
        const previous = before.get(button);
        if (!previous) {
          button.animate([{opacity: .45}, {opacity: 1}], {duration: 95, easing: 'ease-out'});
          continue;
        }
        const now = button.getBoundingClientRect();
        const x = previous.left - now.left;
        const y = previous.top - now.top;
        if (Math.abs(x) > .5 || Math.abs(y) > .5) {
          const duration = 140;
          button.animate(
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

  function refreshNodes() {
    const key = stageById.get(selected || active)?.key;
    const path = new Set();
    for (let cursor = topology; key && cursor; cursor = key < cursor.stage.key ? cursor.left : cursor.right) {
      path.add(cursor.stage.id);
      if (key === cursor.stage.key) break;
    }
    for (const [id, {button}] of nodes) {
      if (!root.contains(button)) continue;
      const label = stateFor(id);
      button.dataset.state = label.toLowerCase().replaceAll(' ', '-');
      button.setAttribute('aria-label', `${stageById.get(id).name}, ${label.toLowerCase()}`);
      button.parentElement.dataset.path = String(path.has(id));
      button.setAttribute('aria-pressed', String(id === selected));
    }
    scheduleLinks();
  }

  function describe(entry, showStage = false) {
    const item = element('li', '', 'stage-event');
    const stage = stageById.get(entry.phase);
    if (showStage && stage) item.append(element('span', stage.name, 'activity-stage'));
    item.append(entry.link ? evidenceLink(entry.link, entry.title) : element('strong', entry.title));
    if (entry.detail) item.append(element('p', entry.detail));
    if (entry.children?.length) {
      const list = element('ol');
      entry.children.forEach(child => list.append(describe(child)));
      item.append(list);
    }
    return item;
  }

  function refreshActivity() {
    if (activityFrame !== null) cancelAnimationFrame(activityFrame);
    activityFrame = null;
    const stage = stageById.get(selected);
    const visible = stage ? events.get(stage.id) : timeline;
    heading.textContent = stage ? `${stage.name} activity` : 'Activity';
    resetFilter.hidden = !stage;
    log.replaceChildren();
    if (!visible.length) {
      log.append(element('li', 'No events recorded yet.', 'empty-log'));
      return;
    }
    for (const entry of visible.slice(-80).reverse()) log.append(describe(entry, !stage));
    if (visible.length > 80) log.append(element('li', 'Showing the most recent 80 events.', 'empty-log'));
  }

  function setPlan(value) {
    const full = typeof value === 'string' ? value.trim() : '';
    const limit = 34;
    const compact = full.split(/\s+/).length > limit ? full.replace(/\s*\([^()]*\)/g, '') : full;
    const words = compact.trim() ? compact.trim().split(/\s+/) : [];
    plan.textContent = words.slice(0, limit).join(' ') + (words.length > limit ? '…' : '');
    plan.title = full;
    plan.parentElement.hidden = !plan.textContent;
  }

  function select(stageId) {
    selected = stageId;
    refreshNodes();
    refreshActivity();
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
    if (typeof same === 'number' && same >= 0) {
      timeline[timeline.indexOf(group[same])] = entry;
      group[same] = entry;
    } else {
      group.push(entry);
      timeline.push(entry);
    }
    if (follow && mode === 'running') active = entry.phase;
    if (restoring) return;
    if (first) {
      if (mode === 'running') schedulePaint();
      else paint();
    }
    refreshNodes();
    if ((!selected || selected === entry.phase) && activityFrame === null) {
      activityFrame = requestAnimationFrame(refreshActivity);
    }
  }

  paint();
  refreshActivity();

  return {
    add,
    setPlan,
    reset(nextMode = 'ready') {
      events.clear();
      nodes.clear();
      timeline.length = 0;
      active = null;
      mode = nextMode;
      setPlan();
      paint();
      select(null);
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
      refreshActivity();
    },
  };
}
