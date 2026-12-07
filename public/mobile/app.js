import * as view from './views.js';
import { createDemo } from './demo.js';
import { copyInvitation } from '../companion/accounts-ui.mjs';

const app = document.getElementById('app');
const sheet = document.getElementById('sheet');
const notification = document.getElementById('toast');
const pages = new Set(['home', 'ideas', 'talks']);
const params = new URLSearchParams(location.search);
const androidTag = /\bCyberHomeAndroid\/([\d.]+)/.exec(navigator.userAgent);
const android = Boolean(androidTag);
const stableVersion = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const installedVersion = stableVersion.test(androidTag?.[1]) ? androidTag[1] : '';
const androidReleaseSource = 'https://github.com/Xiaoshu0553/our-garden/releases/download';
const state = {
  user: null, garden: null, users: [], projects: [], talks: [], archives: [],
  invite: null, csrf: '', page: currentPage(), search: '', filter: 'all',
  authMode: 'login', demo: false, offline: false, android, talksAvailable: null,
};
let demo;
let overlay;
let editorOriginal;
let events;
let toastTimer;
let refreshing = false;
let writing = false;
let revision = 0;
let pendingRefresh = false;

function currentPage() {
  const page = location.hash.slice(1);
  return pages.has(page) ? page : 'home';
}

function today() {
  const date = new Date();
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function toast(text) {
  notification.textContent = text;
  notification.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notification.hidden = true; }, 4000);
}

async function request(path, method = 'GET', body) {
  if (state.demo && path !== '/api/android/release') return demo.request(path, method, body);
  if (android && state.talksAvailable === false && /^\/api\/talks(?:\/|$)/.test(path)) {
    throw new Error(view.talksSetupMessage);
  }
  const controller = typeof AbortSignal.timeout === 'function' ? null : new AbortController();
  const timeout = controller ? setTimeout(() => controller.abort(), 15000) : undefined;
  let response;
  try {
    response = await fetch(path, {
      method, credentials: 'same-origin', cache: 'no-store', signal: controller?.signal ?? AbortSignal.timeout(15000),
      ...(method === 'GET' ? {} : {
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrf },
        body: JSON.stringify(body ?? {}),
      }),
    });
  } catch {
    clearTimeout(timeout);
    throw new Error('暂时连不上小花园，请检查网络后重试。');
  }
  let data;
  try { data = await response.json(); }
  catch { throw new Error('小花园暂时没有正常回应，请稍后重试。'); }
  finally { clearTimeout(timeout); }
  if (!response.ok) {
    const error = new Error(data.error || '这次操作没有完成，请重试。');
    error.status = response.status;
    throw error;
  }
  return data;
}

function setAuth(auth) {
  state.user = auth.user;
  state.garden = auth.garden ?? null;
  state.csrf = auth.csrfToken ?? '';
}

function setData(data) {
  const previousGarden = state.garden?.id;
  state.users = data.users;
  state.garden = data.garden ?? null;
  state.projects = data.projects;
  state.talksAvailable = Array.isArray(data.talks);
  state.talks = state.talksAvailable ? data.talks : [];
  state.archives = data.archives ?? [];
  state.user = state.users.find(person => person.id === state.user.id) ?? state.user;
  state.offline = false;
  if (previousGarden !== state.garden?.id || state.users.length === 2) state.invite = null;
}

function render(error) {
  const searchFocused = document.activeElement?.matches('[name="search"]');
  app.innerHTML = state.user ? view.workspace(state) : view.auth(state, error);
  if (searchFocused) app.querySelector('[name="search"]')?.focus({ preventScroll: true });
}

function setPage(page, updateHash = true) {
  if (!state.user || !pages.has(page)) return;
  if (state.page !== page) {
    state.page = page;
    state.filter = 'all';
    state.search = '';
    render();
    window.scrollTo(0, 0);
  }
  if (updateHash && currentPage() !== page) location.hash = page;
}

function show(content, kind, data = {}) {
  overlay = { kind, ...data };
  sheet.classList.toggle('choice-sheet', kind === 'choice');
  sheet.innerHTML = content;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  sheet.querySelector('#sheet-title')?.setAttribute('tabindex', '-1');
  sheet.querySelector('#sheet-title')?.focus({ preventScroll: true });
}

function closeSheet() {
  overlay = null;
  editorOriginal = null;
  if (sheet.open) sheet.close();
}

function isNewerVersion(candidate, installed) {
  const current = installed.split('.').map(Number);
  const next = candidate.split('.').map(Number);
  const difference = next.findIndex((part, index) => part !== current[index]);
  return difference >= 0 && next[difference] > current[difference];
}

async function checkAndroidUpdate() {
  show(view.androidUpdate({ installedVersion }), 'android-update');
  const checking = overlay;
  let result;
  try {
    const { release } = await request('/api/android/release');
    if (release === null) {
      result = { status: 'empty' };
    } else {
      const version = release?.version;
      const expectedUrl = `${androidReleaseSource}/v${version}/Cyber-Home-Android-${version}.apk`;
      if (!stableVersion.test(version) || release.asset?.url !== expectedUrl) {
        throw new Error('暂时无法读取 Android 版本信息。');
      }
      result = { status: installedVersion && !isNewerVersion(version, installedVersion) ? 'current' : 'available', release };
    }
  } catch (error) {
    result = { status: 'error', message: [401, 404].includes(error.status) ? '当前服务器暂未提供 Android 版本信息。' : error.message };
  }
  if (overlay === checking) show(view.androidUpdate({ installedVersion, ...result }), 'android-update');
}

function items(kind) {
  return kind === 'idea' ? state.projects : state.talks;
}

function collection(kind) {
  return kind === 'idea' ? '/api/projects' : '/api/talks';
}

function find(kind, id) {
  return items(kind).find(item => item.id === id);
}

function readDrafts() {
  return [...sheet.querySelectorAll('.inline-form')].map(form => [form.dataset.form, Object.fromEntries(new FormData(form))]);
}

function showDetail(kind, id, keepDrafts = false) {
  const record = find(kind, id);
  if (!record) {
    closeSheet();
    toast('这条记录已移除。');
    return;
  }
  const scroll = sheet.scrollTop;
  const drafts = keepDrafts ? readDrafts() : [];
  const active = document.activeElement;
  const formType = active?.form?.dataset.form;
  const focusKey = formType ? active.name : active?.dataset.task;
  show(view.detail(kind, record, state), 'detail', { recordKind: kind, id, renderedRecord: record });
  for (const [type, fields] of drafts) {
    const form = sheet.querySelector(`[data-form="${type}"]`);
    for (const [name, value] of Object.entries(fields)) {
      const input = form?.elements.namedItem(name);
      if (input) input.value = value;
    }
    if (type === formType && focusKey) form?.elements.namedItem(focusKey)?.focus({ preventScroll: true });
  }
  if (keepDrafts) {
    if (!formType && focusKey) sheet.querySelector(`[data-task="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
    sheet.scrollTop = scroll;
  }
}

function openEditor(kind, record) {
  if (!view.kinds[kind]) return;
  if (kind === 'talk' && android && state.talksAvailable === false) {
    show(view.talksSetup(), 'talks-setup');
    return;
  }
  show(view.editor(kind, record, today()), 'editor', { recordKind: kind, id: record?.id });
  editorOriginal = Object.fromEntries(new FormData(sheet.querySelector('form')));
}

function put(kind, record) {
  const records = items(kind);
  const index = records.findIndex(item => item.id === record.id);
  if (index === -1) records.push(record);
  else records[index] = record;
  render();
}

async function changeRecord(kind, path, method, body) {
  const result = await request(path, method, body);
  const record = result.project ?? result.talk;
  if (record) put(kind, record);
  return record;
}

async function refresh() {
  if (!state.user || state.demo || document.hidden) return;
  if (writing || refreshing) { pendingRefresh = true; return; }
  const started = revision;
  refreshing = true;
  try {
    const data = await request('/api/state');
    if (started !== revision) return;
    const capabilityChanged = android && state.talksAvailable !== Array.isArray(data.talks);
    const changed = state.offline || capabilityChanged || JSON.stringify([state.garden, state.projects, state.talks, state.archives]) !== JSON.stringify([data.garden, data.projects, data.talks ?? [], data.archives ?? []]);
    const gardenChanged = state.garden?.id !== data.garden?.id;
    const membersChanged = JSON.stringify(state.users) !== JSON.stringify(data.users);
    setData(data);
    if (changed) render();
    if (gardenChanged) {
      closeSheet();
      listen();
      return;
    }
    if (membersChanged && overlay?.kind === 'settings' && !overlay.unlink && !sheet.querySelector('.garden-join-form input')?.value) {
      show(view.settings(state), 'settings');
    }
    if (overlay?.kind === 'detail' && (membersChanged || JSON.stringify(overlay.renderedRecord) !== JSON.stringify(find(overlay.recordKind, overlay.id)))) {
      const editing = sheet.contains(document.activeElement) && document.activeElement.closest('.inline-form');
      if (!editing) showDetail(overlay.recordKind, overlay.id, true);
    }
  } catch (error) {
    if (started !== revision) return;
    if (error.status === 401 && !overlay) {
      resetSession();
      render(error.message);
    } else if (!state.offline) {
      state.offline = true;
      render();
    }
  } finally {
    refreshing = false;
    runPendingRefresh();
  }
}

function runPendingRefresh() {
  if (!pendingRefresh || writing || refreshing) return;
  pendingRefresh = false;
  void refresh();
}

function listen() {
  events?.close();
  if (!state.user || state.demo) return;
  events = new EventSource('/api/companion/events');
  events.addEventListener('ready', refresh);
  events.addEventListener('changed', refresh);
}

function resetSession() {
  revision += 1;
  Object.assign(state, {
    user: null, garden: null, users: [], projects: [], talks: [], archives: [], invite: null,
    csrf: '', page: 'home', filter: 'all', search: '', authMode: 'login', offline: false, talksAvailable: null,
  });
  closeSheet();
  listen();
}

async function connect(auth) {
  setAuth(auth);
  render();
  listen();
  try { setData(await request('/api/state')); }
  catch { state.offline = true; }
  render();
}

function startDemo() {
  demo = createDemo(today());
  events?.close();
  state.demo = true;
  state.user = demo.user;
  setData(demo.snapshot());
  render();
}

async function stopDemo() {
  state.demo = false;
  demo = null;
  resetSession();
  const url = new URL(location.href);
  url.searchParams.delete('demo');
  url.hash = '';
  history.replaceState(null, '', url);
  await initialize();
}

function report(error, form) {
  const area = form?.querySelector('[data-error]');
  if (area) {
    area.textContent = error.message;
    area.hidden = false;
  } else if (sheet.open) {
    let message = sheet.querySelector('[data-action-error]');
    if (!message) {
      message = document.createElement('p');
      message.className = 'form-error';
      message.dataset.actionError = '';
      message.setAttribute('role', 'alert');
      sheet.querySelector('.sheet-body')?.prepend(message);
    }
    message.textContent = error.message;
    message.scrollIntoView({ block: 'nearest' });
  } else toast(error.message);
}

async function run(target, action, form) {
  if (writing) return;
  writing = true;
  revision += 1;
  if (target) target.disabled = true;
  const oldError = form?.querySelector('[data-error]');
  if (oldError) oldError.hidden = true;
  sheet.querySelector('[data-action-error]')?.remove();
  try { await action(); }
  catch (error) { report(error, form); }
  finally {
    writing = false;
    if (target) target.disabled = false;
    runPendingRefresh();
  }
}

document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || writing) return;
  const { action, page, kind, id, filter, mode } = target.dataset;
  if (page) { setPage(page); return; }
  if (filter) {
    state.filter = filter;
    for (const button of app.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', button === target);
    app.querySelector('#records').innerHTML = view.recordList(state);
    return;
  }
  if (!action) return;
  const record = kind && id ? find(kind, id) : null;
  switch (action) {
    case 'auth-mode': state.authMode = mode; render(); break;
    case 'demo': startDemo(); break;
    case 'exit-demo': void run(target, stopDemo); break;
    case 'check-android-update': if (android) void checkAndroidUpdate(); break;
    case 'close': closeSheet(); void refresh(); break;
    case 'choose': show(view.choice(), 'choice'); break;
    case 'new': openEditor(kind); break;
    case 'record': showDetail(kind, id); break;
    case 'edit': if (record) openEditor(kind, record); break;
    case 'confirm-delete': if (record) show(view.deleteConfirmation(kind, record), 'delete'); break;
    case 'settings':
    case 'unlink-cancel':
    case 'archive-back': show(view.settings(state), 'settings'); break;
    case 'unlink-open': show(view.settings(state, true), 'settings', { unlink: true }); break;
    case 'create-invite': void run(target, async () => {
      state.invite = (await request('/api/garden/invite', 'POST')).invite;
      show(view.settings(state), 'settings');
    }); break;
    case 'copy-invite': void run(target, async () => {
      const code = state.invite?.code;
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        const original = target.textContent;
        target.textContent = '已复制';
        setTimeout(() => { target.textContent = original; }, 2000);
      } catch { await copyInvitation(state.invite); }
    }); break;
    case 'archive-open': void run(target, async () => {
      const { archive } = await request(`/api/garden/archives/${encodeURIComponent(id)}`);
      show(view.archiveView(archive), 'archive');
    }); break;
    case 'consent': void run(target, async () => {
      await changeRecord('idea', `${collection('idea')}/${id}/consent`, 'POST');
      showDetail('idea', id, true);
    }); break;
    case 'logout': void run(target, async () => {
      await request('/api/auth/logout', 'POST');
      resetSession();
      render();
    }); break;
    default: break;
  }
});

app.addEventListener('input', event => {
  if (!event.target.matches('[name="search"]')) return;
  state.search = event.target.value;
  app.querySelector('#records').innerHTML = view.recordList(state);
});

sheet.addEventListener('change', event => {
  const target = event.target;
  if (writing) return;
  const { stage, task, id } = target.dataset;
  if (!task && !stage) return;
  const record = find('idea', stage || id);
  if (!record) return;
  const original = stage ? record.stage : record.tasks.find(item => item.id === task)?.done;
  const path = task ? `/api/projects/${id}/tasks/${task}` : `/api/projects/${stage}`;
  void run(target, async () => {
    try { await changeRecord('idea', path, 'PATCH', stage ? { stage: target.value } : { done: target.checked }); }
    catch (error) {
      if (stage) target.value = original;
      else target.checked = original;
      throw error;
    }
    showDetail('idea', record.id, true);
  });
});

document.addEventListener('submit', event => {
  const form = event.target;
  const { form: action, kind, id } = form.dataset;
  if (!action) return;
  event.preventDefault();
  if (writing) return;
  const values = Object.fromEntries(new FormData(form));
  const path = kind ? `${collection(kind)}${id ? '/' + id : ''}` : '';
  void run(event.submitter || form.querySelector('[type="submit"]'), async () => {
    switch (action) {
      case 'login':
      case 'register': await connect(await request(`/api/auth/${action}`, 'POST', values)); break;
      case 'garden-join':
      case 'garden-unlink': {
        const joining = action === 'garden-join';
        const body = joining ? { code: values.code, shareExisting: values.shareExisting === 'yes' } : { confirm: values.confirm === 'yes' };
        const auth = await request(`/api/garden/${joining ? 'join' : 'unlink'}`, 'POST', body);
        closeSheet();
        state.invite = null;
        state.projects = [];
        state.talks = [];
        state.archives = [];
        state.users = [];
        await connect(auth);
        toast(joining ? '已经连接到共同空间。' : '过去的共同记录已归档。');
        break;
      }
      case 'record': {
        const edits = id ? Object.fromEntries(Object.entries(values).filter(([key, value]) => editorOriginal[key] !== value)) : values;
        for (const key of ['occurredOn', 'nextReviewAt']) if (edits[key] === '') edits[key] = null;
        const record = Object.keys(edits).length ? await changeRecord(kind, path, id ? 'PATCH' : 'POST', edits) : find(kind, id);
        showDetail(kind, record.id);
        break;
      }
      case 'delete':
        await request(path, 'DELETE');
        if (kind === 'idea') state.projects = state.projects.filter(item => item.id !== id);
        else state.talks = state.talks.filter(item => item.id !== id);
        closeSheet();
        render();
        toast('记录已删除。');
        break;
      case 'note':
        await changeRecord(kind, `${path}/notes`, 'POST', values);
        form.reset();
        showDetail(kind, id, true);
        break;
      case 'task':
        await changeRecord('idea', `/api/projects/${id}/tasks`, 'POST', { ...values, assigneeId: values.assigneeId || null });
        form.reset();
        showDetail('idea', id, true);
        break;
      default: break;
    }
  }, form);
});

sheet.addEventListener('cancel', event => {
  event.preventDefault();
  if (!writing) { closeSheet(); void refresh(); }
});
window.addEventListener('hashchange', () => setPage(currentPage(), false));
window.addEventListener('online', refresh);
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 20000);

async function initialize() {
  if (new URLSearchParams(location.search).get('demo') === '1') { startDemo(); return; }
  try {
    const auth = await request('/api/auth/state');
    if (auth.user) {
      await connect(auth);
      const projectId = params.get('project');
      if (projectId && find('idea', projectId)) showDetail('idea', projectId);
    } else {
      if (auth.setupRequired) state.authMode = 'register';
      render();
    }
  } catch (error) { render(error.message); }
}

void initialize();
if (!android && 'serviceWorker' in navigator) navigator.serviceWorker.register('/mobile/sw.js').catch(() => {});
