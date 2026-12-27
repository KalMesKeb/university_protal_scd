import { CONTRACT_VERSION, createLoader, modulesFor } from './loader.js';

const root = document.getElementById('app');
const h = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
};
const load = createLoader({ importer: (url) => import(url), registry: customElements });
let user = null;
let modules = [];
let view = null; // { rail, outlet, status, ticket }

async function api(path, { method = 'GET', body, headers = {} } = {}) {
  if (!path.startsWith('/')) throw new Error('API paths start with /');
  const response = await fetch(`/api${path}`, {
    method, credentials: 'same-origin',
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && user) { user = null; showLogin('Your session ended. Sign in again.'); }
    throw new Error(data?.title ?? `The service is unavailable (${response.status})`);
  }
  return data;
}

function announce(message, tone = 'info') {
  if (!view) return;
  const alert = h('ds-alert', {}, message);
  alert.setAttribute('tone', tone);
  view.status.replaceChildren(alert);
}

function showLogin(message) {
  view = null;
  const username = h('input', { className: 'ds-input', name: 'username', required: true, autocomplete: 'username' });
  const password = h('input', { className: 'ds-input', name: 'password', type: 'password', required: true, autocomplete: 'current-password' });
  const error = h('p', { role: 'alert' }, message ?? '');
  const form = h('form', {},
    h('label', { className: 'ds-field' }, 'Username', username),
    h('label', { className: 'ds-field' }, 'Password', password),
    h('p', {}, h('button', { className: 'ds-button', type: 'submit' }, 'Sign in')), error);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      ({ user } = await api('/identity/session', { method: 'POST', body: { username: username.value, password: password.value } }));
      await start();
    } catch (e) { error.textContent = e.message; }
  });
  root.replaceChildren(h('main', { className: 'ds-narrow' }, h('h1', {}, 'Student portal'), form));
}

async function showInbox(outlet) {
  const { notifications } = await api('/notifications/notifications');
  outlet.replaceChildren(h('h1', {}, 'Notifications'), notifications.length
    ? h('ul', { className: 'inbox' }, ...notifications.map((n) => {
      const mark = !n.read && h('button', { className: 'ds-button ds-button-quiet' }, 'Mark as read');
      if (mark) mark.onclick = async () => { await api(`/notifications/notifications/${n.id}/read`, { method: 'POST' }); await showInbox(outlet); };
      return h('li', {}, h(n.read ? 'span' : 'strong', {}, n.title), h('br'), n.body, h('br'),
        h('small', { className: 'ds-muted' }, new Date(n.createdAt).toLocaleString()), h('br'), mark);
    }))
    : h('p', {}, 'Nothing yet. Enrol in a course or make a payment and updates appear here.'));
}

async function route() {
  if (!view) return;
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  const current = path || modules[0]?.id;
  const ticket = ++view.ticket; // A slow module must not overwrite a newer page.
  const { outlet, rail } = view;
  view.status.replaceChildren();
  for (const link of rail.querySelectorAll('a'))
    link.toggleAttribute('aria-current', false), link.dataset.id === current && link.setAttribute('aria-current', 'page');

  if (current === 'notifications') return showInbox(outlet).catch((e) => announce(e.message, 'error'));
  const entry = modules.find((m) => m.id === current);
  if (!entry) return outlet.replaceChildren(h('p', {}, 'That page does not exist or your role cannot open it.'));

  outlet.replaceChildren(h('p', {}, `Loading ${entry.title}…`));
  const started = performance.now();
  const report = (outcome) => api('/reports/usage', { method: 'POST', body: { module: entry.id, outcome, durationMs: Math.round(performance.now() - started) } }).catch(() => {});
  try {
    const meta = await load(entry);
    if (ticket !== view?.ticket) return;
    const element = document.createElement(entry.element);
    element.context = { contractVersion: CONTRACT_VERSION, user, params: new URLSearchParams(query), api, announce };
    outlet.replaceChildren(element);
    rail.querySelector(`a[data-id="${entry.id}"] small`).textContent = `${entry.team}, v${meta.version}`;
    report('loaded');
  } catch (error) {
    console.error(error);
    if (ticket !== view?.ticket) return;
    const retry = h('button', { className: 'ds-button' }, 'Try again');
    retry.onclick = route;
    const alert = h('ds-alert', {}, `${entry.title} could not be loaded. The rest of the portal still works. `, retry);
    alert.setAttribute('tone', 'error');
    outlet.replaceChildren(alert);
    report('failed');
  }
}

async function start() {
  const manifest = await fetch('/manifest.json', { cache: 'no-store' }).then((r) => r.json());
  modules = modulesFor(manifest, user.role);
  const link = (id, title, detail) => h('a', { href: `#/${id}`, id: `nav-${id}` }, title, h('small', {}, detail));
  const links = [...modules.map((m) => link(m.id, m.title, m.team)), link('notifications', 'Notifications', 'Portal')];
  links.forEach((a) => { a.dataset.id = a.id.slice(4); });
  const rail = h('nav', { className: 'rail' }, h('h1', {}, 'Student portal'), ...links);
  const out = h('button', { className: 'ds-button ds-button-quiet' }, 'Sign out');
  out.onclick = async () => { await api('/identity/session', { method: 'DELETE' }); user = null; history.replaceState(null, '', '/'); showLogin(); };
  const status = h('div');
  const outlet = h('div', { id: 'outlet' });
  view = { rail, outlet, status, ticket: 0 };
  root.replaceChildren(h('div', { className: 'layout' }, rail, h('main', { className: 'content' },
    h('div', { className: 'ds-row userbar' }, h('span', {}, `${user.name} (${user.role})`), out), status, outlet)));
  await route();
}

addEventListener('hashchange', route);
api('/identity/session').then((data) => { user = data.user; return start(); }).catch(() => showLogin());
