import {evidenceLink} from './build-tree.js';

function element(tag, label, name) {
  const part = document.createElement(tag);
  if (label != null) part.textContent = label;
  if (name) part.className = name;
  return part;
}

export function createDatasetShop({jsonRequest, formatPrice, formatBytes, renderRecords}) {
  const products = document.querySelector('#shop-products');
  const notice = document.querySelector('#shop-notice');
  const cards = new Map();
  let loading = null;
  let polling = null;
  let pending;
  try {
    pending = JSON.parse(sessionStorage.getItem('derive-shop-order') || 'null');
  } catch {
    pending = null;
  }

  function showNotice(message, tone = '') {
    notice.replaceChildren(document.createTextNode(message));
    notice.dataset.tone = tone;
    notice.hidden = !message;
  }

  function resumeLink(url) {
    const link = evidenceLink(url, 'Open Creem checkout');
    notice.append(document.createTextNode(' '), link);
  }

  function profile(data) {
    const graph = element('div', null, 'release-profile');
    graph.setAttribute('role', 'img');
    graph.setAttribute('aria-label', data.category === 'Transport'
      ? 'Relative mean train delays in ten periods'
      : 'Relative mean observed water levels in ten periods');
    data.profile.forEach(value => {
      const bar = element('span');
      bar.style.setProperty('--level', `${Math.max(4, value)}%`);
      graph.append(bar);
    });
    return graph;
  }

  function renderCard(data) {
    const card = element('article', null, 'release-card');
    card.dataset.category = data.category;
    const body = element('div', null, 'release-body');
    const header = element('div', null, 'release-meta');
    header.append(element('span', data.category), element('span', data.version, 'version'));
    body.append(header, element('h2', data.title), element('p', data.description, 'release-description'), profile(data));

    const stats = element('dl', null, 'release-stats');
    for (const [label, value] of [['Records', data.rows.toLocaleString()], ['Fields', data.fields.length.toLocaleString()],
      ['Archive', formatBytes(data.bytes)]]) {
      const stat = element('div');
      stat.append(element('dt', label), element('dd', value));
      stats.append(stat);
    }
    body.append(stats);

    const facts = element('dl', null, 'release-facts');
    for (const [term, value] of [['Publisher', data.publisher], ['Coverage', data.coverage], ['License', data.license]]) {
      facts.append(element('dt', term), element('dd', value));
    }
    body.append(facts);

    const controls = element('div', null, 'release-controls');
    const expand = element('button', 'Preview dataset', 'button secondary');
    expand.type = 'button';
    expand.setAttribute('aria-expanded', 'false');
    const preview = element('div', null, 'release-preview');
    preview.id = `preview-${data.slug}`;
    preview.hidden = true;
    expand.setAttribute('aria-controls', preview.id);
    expand.addEventListener('click', () => {
      preview.hidden = !preview.hidden;
      expand.setAttribute('aria-expanded', String(!preview.hidden));
      expand.textContent = preview.hidden ? 'Preview dataset' : 'Hide preview';
      if (!preview.hidden && !preview.childElementCount) {
        preview.append(element('h3', 'Sample records'));
        const table = element('div', null, 'table-scroll');
        table.tabIndex = 0;
        table.setAttribute('aria-label', `${data.title} sample records`);
        renderRecords(data.preview, table);
        const sources = element('ul', null, 'release-sources');
        data.sources.forEach((url, index) => {
          const item = element('li');
          item.append(evidenceLink(url, index ? `Source ${index + 1}` : data.publisher));
          sources.append(item);
        });
        preview.append(table, sources);
      }
    });
    controls.append(expand);
    const buy = element('button', data.price ? `Buy for ${formatPrice(data.price.amount, data.price.currency)}`
      : 'Checkout unavailable', 'button primary');
    buy.type = 'button';
    buy.disabled = !data.price;
    buy.addEventListener('click', () => buyDataset(data, buy));
    controls.append(buy);
    body.append(controls);
    card.append(body, preview);
    cards.set(data.slug, data);
    return card;
  }

  async function loadCatalog() {
    products.replaceChildren(element('p', 'Loading dataset releases…', 'muted'));
    try {
      const data = await jsonRequest('/shop/catalog');
      const mode = document.querySelector('#shop-mode');
      mode.textContent = data.mode === 'test' ? 'Creem test mode' : 'Creem checkout';
      mode.hidden = false;
      const storefront = document.querySelector('#shop-storefront');
      if (data.storefront) {
        storefront.href = data.storefront;
        storefront.hidden = false;
      }
      products.replaceChildren(...data.items.map(renderCard));
    } catch (error) {
      loading = null;
      const retry = element('button', 'Retry catalog', 'button secondary');
      retry.type = 'button';
      retry.addEventListener('click', open);
      products.replaceChildren(element('p', error.message, 'muted'), retry);
    }
  }

  function open() {
    loading ||= loadCatalog();
    return loading;
  }

  async function poll(order) {
    for (let attempt = 0; attempt < 75; attempt++) {
      if (pending?.token !== order.token) return;
      try {
        const verified = await jsonRequest(`/creem/order/${encodeURIComponent(order.token)}`);
        if (pending?.token !== order.token) return;
        if (verified?.shop_slug !== order.slug) throw new Error('Creem returned an order for a different release.');
        if (verified.paid) {
          const title = cards.get(order.slug)?.title || 'Your dataset';
          showNotice(`${title} purchased. The download is available through your Creem receipt and customer portal.`, 'success');
          sessionStorage.removeItem('derive-shop-order');
          pending = null;
          if (new URLSearchParams(location.search).has('shop_item')) history.replaceState({}, '', '/#shop');
          return;
        }
        if (verified.status === 'expired' || verified.status === 'price_mismatch') {
          sessionStorage.removeItem('derive-shop-order');
          pending = null;
          showNotice(verified.status === 'expired' ? 'The checkout expired. Open a new one.'
            : 'Creem could not verify the order price.', 'error');
          return;
        }
      } catch (error) {
        showNotice(error.message, 'error');
        if (order.url) resumeLink(order.url);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    showNotice('This checkout is still awaiting payment.');
    if (order.url) resumeLink(order.url);
  }

  function monitor(order) {
    pending = order;
    sessionStorage.setItem('derive-shop-order', JSON.stringify(order));
    showNotice('Waiting for Creem to confirm payment.');
    if (order.url) resumeLink(order.url);
    if (polling === order.token) return;
    polling = order.token;
    poll(order).finally(() => {
      if (polling === order.token) polling = null;
    });
  }

  async function buyDataset(data, button) {
    const popup = window.open('', '_blank');
    if (popup) popup.opener = null;
    button.disabled = true;
    try {
      const order = pending?.slug === data.slug && pending.url ? pending : await jsonRequest('/shop/checkout', {slug: data.slug});
      const address = new URL(order.checkout_url || order.url);
      if (address.protocol !== 'https:' || !/(^|\.)creem\.io$/.test(address.hostname)) {
        throw new Error('Creem returned an invalid checkout address.');
      }
      if (popup) popup.location.replace(address.href);
      monitor({slug: data.slug, token: order.token, url: address.href});
    } catch (error) {
      popup?.close();
      showNotice(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  return {
    open,
    async resume(query) {
      await open();
      const slug = query.get('shop_item');
      const token = query.get('creem_order');
      if (slug && token && cards.has(slug)) {
        monitor({slug, token, url: pending?.token === token ? pending.url : null});
      } else if (pending && cards.has(pending.slug)) monitor(pending);
    },
  };
}
