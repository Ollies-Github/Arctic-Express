import {renderTide} from './tide-print.mjs';

export function setupFrontPage(brief) {
  function markStarter() {
    for (const button of document.querySelectorAll('[data-brief]')) {
      button.classList.toggle('chosen', button.dataset.brief === brief.value);
    }
  }
  for (const button of document.querySelectorAll('[data-brief]')) {
    button.addEventListener('click', () => {
      brief.value = button.dataset.brief;
      brief.dispatchEvent(new Event('input', {bubbles: true}));
      brief.focus();
    });
  }
  brief.addEventListener('input', markStarter);

  const get = id => document.getElementById(id);
  const surface = get('tide-surface');
  const rows = get('tide-rows');
  const printButton = get('show-print');
  const rowsButton = get('show-rows');
  const angleLabel = get('tide-angle-control');
  const angle = get('tide-angle');
  const canvas = get('tide-canvas');
  const poster = get('tide-poster');
  const notice = get('tide-notice');
  let sample;
  let load;
  let frame;

  function readSample() {
    if (!load) load = fetch('/tide-sample.json').then(response => {
      if (!response.ok) throw new Error('Sample unavailable');
      return response.json();
    }).then(data => {
      sample = data;
      const body = get('tide-table-body');
      for (const reading of data.rows) {
        const tr = body.insertRow();
        for (const value of [reading.utc, reading.observed, reading.predicted, reading.residual]) {
          tr.insertCell().textContent = typeof value === 'number' ? value.toFixed(3) : value;
        }
      }
      angleLabel.hidden = surface.hidden;
      notice.hidden = true;
    }).catch(() => {
      load = undefined;
      notice.textContent = 'The sample could not load. Select Rows to retry.';
      notice.hidden = false;
    });
    return load;
  }

  function showRows(open) {
    surface.hidden = open;
    rows.hidden = !open;
    angleLabel.hidden = open || !sample;
    rowsButton.setAttribute('aria-pressed', String(open));
    printButton.setAttribute('aria-pressed', String(!open));
    if (open && !sample) readSample();
  }
  printButton.addEventListener('click', () => showRows(false));
  rowsButton.addEventListener('click', () => showRows(true));

  function paint() {
    const value = Number(angle.value);
    canvas.hidden = !value;
    poster.style.visibility = value ? 'hidden' : '';
    if (!value || !sample) return;
    const context = canvas.getContext('2d');
    if (!context) { canvas.hidden = true; poster.style.visibility = ''; angleLabel.hidden = true; return; }
    const width = Math.min(750, Math.max(220, Math.round(poster.getBoundingClientRect().width)));
    canvas.width = width;
    canvas.height = Math.round(width * 650 / 1220);
    const pixels = renderTide(width, canvas.height, sample.hourly, value / 100);
    context.putImageData(new ImageData(pixels, width, canvas.height), 0, 0);
  }
  angle.addEventListener('input', () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(paint);
  });
  readSample();
}
