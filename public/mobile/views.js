import { renderAccountForm, renderArchive, renderArchiveLinks, renderPairing, renderUnlinkConfirmation } from '../companion/accounts-ui.mjs';

export const stages = { idea: '待讨论', exploring: '一起探索', active: '进行中', completed: '已完成', paused: '暂缓' };
export const kinds = { idea: '未来想法', talk: '深聊' };
export const talksSetupMessage = '当前连接的小花园服务尚未支持深聊。请联系部署者更新服务，或连接已支持深聊的服务器。';
const serverLink = '<a class="text-button" href="cyberhome://server">服务器地址</a>';
const downloadLink = '<a class="text-button" href="/download/">下载小花园</a>';
const pages = { home: ['首页', 'home'], ideas: ['未来想法', 'idea'], talks: ['深聊', 'talk'] };
const filters = {
  home: [['all', '全部'], ['idea', '未来想法'], ['talk', '深聊']],
  ideas: [['all', '全部'], ...Object.entries(stages)],
  talks: [],
};

export function escape(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

const shapes = {
  mark: '<path d="M4 18h16M6 18V7.5a1.5 1.5 0 0 1 1.5-1.5H17a1 1 0 0 1 1 1v11M9 6V4m0 9 2-2 2 2 3-3"/>',
  home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 21v-7h6v7"/>',
  idea: '<path d="m12 2 9 9-9 11-9-11ZM3 11h18M9 11l3-9 3 9-3 11z"/>',
  talk: '<path d="M21 11.5a7.5 7.5 0 0 1-7.5 7.5H8l-5 3V11.5A7.5 7.5 0 0 1 10.5 4h3a7.5 7.5 0 0 1 7.5 7.5ZM8 10h8m-8 4h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  diagonal: '<path d="M6 18 18 6M8 6h10v10"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  people: '<circle cx="8" cy="7" r="3"/><path d="M2 20v-2a6 6 0 0 1 12 0v2M17 4a3 3 0 0 1 0 6m0 4a5 5 0 0 1 5 5v1"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
};

export function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[name]}</svg>`;
}

export function dateLabel(value, year = false) {
  if (!value) return '';
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (!Number.isFinite(+date)) return '';
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', ...(year ? { year: 'numeric' } : {}) }).format(date);
}

function button(action, label, attrs = '', className = 'btn soft') {
  return `<button type="button" class="${className}" data-action="${action}" ${attrs}>${label}</button>`;
}

function brand() {
  return `<button type="button" class="brand" data-page="home"><span class="brand-mark">${icon('mark')}</span><span><span class="brand-name">小花园</span><span class="brand-sub">我们的共同记录</span></span></button>`;
}

function avatar(person, other = false) {
  return `<span class="avatar ${other ? 'other' : ''}" aria-hidden="true">${escape(Array.from(person.name)[0] || '我')}</span>`;
}

function header(state) {
  const members = state.garden?.members ?? [];
  const download = state.android ? '' : `<a class="icon-button" href="/download/" aria-label="下载小花园">${icon('download')}</a>`;
  return `<header class="topbar">${brand()}${state.user ? `<div class="header-actions">${download}${button('settings', members.length ? `<span class="avatar-stack">${members.map(person => avatar(person, person.id !== state.user.id)).join('')}${members.length === 1 ? '<span class="avatar avatar-empty" aria-hidden="true">+</span>' : ''}</span>` : icon('people'), 'aria-label="我们的设置"', 'icon-button pair-button')}</div>` : ''}</header>`;
}

function hero() {
  return `<section class="hero"><img class="hero-photo" src="/mobile/cover.webp" alt="" fetchpriority="high"><div class="hero-copy"><div class="hero-kicker">${icon('lock')} 两个人的空间</div><h1><span>把重要的事，</span><span>留给我们的未来。</span></h1><p>想一起做的事，和认真聊过的话。</p></div></section>`;
}

function actionCards() {
  return `<div class="action-grid">${Object.entries(kinds).map(([kind, label]) => button('new', `<span class="action-icon">${icon(kind)}</span><span class="action-title">记${kind === 'idea' ? '一个未来想法' : '一次深聊'}</span><span class="action-copy">${kind === 'idea' ? '共同事业、生活选择与计划' : '聊了什么、理解了什么'}</span><span class="action-arrow">${icon('diagonal')}</span>`, `data-kind="${kind}"`, `action-card ${kind}-action`)).join('')}</div>`;
}

function sectionHead(title, action = '') {
  return `<div class="section-head"><div class="section-title"><h2>${title}</h2></div>${action}</div>`;
}

function filterRow(state) {
  return `<div class="filter-row" aria-label="筛选记录">${filters[state.page].map(([value, label]) => `<button class="filter-button" type="button" data-filter="${value}" aria-pressed="${state.filter === value}">${label}</button>`).join('')}</div>`;
}

function recordCard(item, kind) {
  const info = kind === 'idea' ? (item.capture?.originalText || item.description || item.goal) : (item.summary || item.takeaways || item.nextStep);
  const date = dateLabel(kind === 'talk' ? item.occurredOn || item.createdAt : item.updatedAt);
  return `<button type="button" class="record-card ${kind}-card" data-action="record" data-kind="${kind}" data-id="${escape(item.id)}"><span class="record-icon">${icon(kind)}</span><span class="record-content"><span class="record-meta">${kind === 'idea' ? `${kinds.idea} <span aria-hidden="true">·</span> ${stages[item.stage]}` : kinds.talk}${date ? ` <span aria-hidden="true">·</span> ${date}` : ''}</span><span class="record-title">${escape(item.title)}</span>${info ? `<span class="record-excerpt">${escape(info)}</span>` : ''}</span><span class="record-arrow">${icon('chevron')}</span></button>`;
}

export function recordList(state) {
  const { page, filter, search, projects, talks } = state;
  if (state.android && state.talksAvailable === false && (page === 'talks' || (page === 'home' && filter === 'talk'))) {
    return `<div class="empty-state">${icon('talk')}<h3>此服务器尚未支持深聊</h3><p>${talksSetupMessage}</p>${serverLink}</div>`;
  }
  const ideas = projects.map(item => ({ item, kind: 'idea' }));
  const conversations = talks.map(item => ({ item, kind: 'talk' }));
  const entries = page === 'ideas' ? ideas : page === 'talks' ? conversations : [...ideas, ...conversations];
  const query = search.trim().toLocaleLowerCase();
  const selected = entries.filter(({ item, kind }) => {
    const category = page === 'ideas' ? item.stage : kind;
    if (filter !== 'all' && category !== filter) return false;
    const fields = [item.title, item.description, item.goal, item.capture?.originalText, item.summary, item.takeaways, item.nextStep, ...item.notes.map(note => note.text)];
    return !query || fields.some(field => field?.toLocaleLowerCase().includes(query));
  }).sort((a, b) => page === 'talks'
    ? (b.item.occurredOn || b.item.createdAt.slice(0, 10)).localeCompare(a.item.occurredOn || a.item.createdAt.slice(0, 10)) || b.item.updatedAt.localeCompare(a.item.updatedAt)
    : b.item.updatedAt.localeCompare(a.item.updatedAt));
  if (selected.length) return selected.map(({ item, kind }) => recordCard(item, kind)).join('');
  const emptyLabel = query ? '没有找到相关记录' : '这里还没有记录';
  const emptyCopy = query ? '换个关键词试试。' : filter !== 'all' ? '试试查看全部记录。' : page === 'ideas' ? '从一件你想和对方认真讨论的事开始。' : page === 'talks' ? '记下一次你们想留待以后回看的对话。' : '第一个想法或第一次深聊，会留在这里。';
  return `<div class="empty-state">${icon(page === 'talks' ? 'talk' : 'idea')}<h3>${emptyLabel}</h3><p>${emptyCopy}</p></div>`;
}

function nav(page) {
  const items = Object.entries(pages).map(([value, [label, symbol]]) => `<button type="button" class="nav-item" data-page="${value}" ${page === value ? 'aria-current="page"' : ''}>${icon(symbol)}<span>${label}</span></button>`);
  return `<nav class="bottom-nav" aria-label="主导航">${items.slice(0, 2).join('')}${button('choose', `<span class="nav-add-icon">${icon('plus')}</span><span>记录</span>`, 'aria-label="新建记录"', 'nav-item nav-add')}${items[2]}${button('settings', `${icon('people')}<span>我们</span>`, '', 'nav-item')}</nav>`;
}

export function workspace(state) {
  const { page, demo, offline } = state;
  const isHome = page === 'home';
  const kind = page === 'talks' ? 'talk' : 'idea';
  const pageCopy = page === 'talks' ? '留下重要的对话、彼此的理解和聊完后的决定。' : '把关于生活、事业和共同未来的念头，写成可以一起推进的事。';
  const tools = page === 'talks' && state.android && state.talksAvailable === false ? '' :
    `<div class="record-tools"><label class="search-field">${icon('search')}<input type="search" name="search" placeholder="搜索${kinds[kind]}" aria-label="搜索${kinds[kind]}" value="${escape(state.search)}"></label>${button('new', `${icon('plus')} 记录`, `data-kind="${kind}"`, 'btn soft record-create')}</div>`;
  return `<div class="mobile-shell">${header(state)}<main class="workspace" id="main-content">${demo ? `<div class="demo-strip"><span>示例空间 · 记录仅保留在当前页面</span>${button('exit-demo', '退出体验', '', 'text-button')}</div>` : ''}${offline ? '<p class="notice" role="status">暂时无法同步。网络恢复后会重新连接。</p>' : ''}
    ${isHome ? `${hero()}<section class="home-section">${sectionHead('开始记录')}${actionCards()}</section>` : `<section class="page-heading"><h1>${kinds[kind]}</h1><p>${pageCopy}</p></section>`}
    <section class="${isHome ? 'home-section' : 'records-section'}">${isHome ? sectionHead('最近记录') : tools}${filters[page].length ? filterRow(state) : ''}<div id="records" class="record-list">${recordList(state)}</div></section>
    </main>${nav(page)}</div>`;
}

export function auth(state, error = '') {
  const demoLink = button('demo', '先看看示例空间', '', 'text-button demo-link');
  const links = `<div class="form-actions">${demoLink}${state.android ? serverLink + button('check-android-update', '检查更新', '', 'text-button') : downloadLink}</div>`;
  return `<main class="auth-shell">${header(state)}${hero()}<section class="auth-panel"><h2>打开共同记录</h2><p>各自登录账号，用邀请码连接彼此。</p>${links}${renderAccountForm(state.authMode, error)}</section></main>`;
}

function sheetHeader(title, copy = '', kicker = '') {
  return `<header class="sheet-header"><div class="sheet-heading">${kicker ? `<span class="sheet-kicker">${kicker}</span>` : ''}<h2 id="sheet-title">${escape(title)}</h2>${copy ? `<p>${escape(copy)}</p>` : ''}</div>${button('close', icon('close'), 'aria-label="关闭"', 'icon-button')}</header>`;
}

function input(label, name, value = '', attrs = '') {
  return `<label class="field"><span>${label}</span><input name="${name}" value="${escape(value)}" ${attrs}></label>`;
}

function textarea(label, name, value = '', attrs = '') {
  return `<label class="field"><span>${label}</span><textarea name="${name}" ${attrs}>${escape(value)}</textarea></label>`;
}

const errorBox = '<p class="form-error" role="alert" data-error hidden></p>';
const submit = label => `<button class="btn primary" type="submit">${label}</button>`;

export function choice() {
  return `${sheetHeader('记下一件重要的事')}<div class="sheet-body">${actionCards()}</div>`;
}

export function talksSetup() {
  return `${sheetHeader('此服务器尚未支持深聊', talksSetupMessage)}<div class="sheet-body">${serverLink}</div>`;
}

export function androidUpdate({ installedVersion, status = 'checking', message, release }) {
  const copy = {
    checking: '正在检查 Android 版本…',
    available: installedVersion ? `可以更新到 ${release?.version}。` : `可下载版本 ${release?.version}。`,
    current: '当前已经是最新版本。',
    empty: '暂时还没有发布 Android 安装包。',
    error: message,
  };
  return `${sheetHeader('Android 更新', installedVersion ? `当前版本 ${installedVersion}` : '')}<div class="sheet-body">
    <p class="${status === 'error' ? 'form-error' : 'muted'}" role="status">${escape(copy[status])}</p>
    ${status === 'available' && release.notes ? paragraph('本次更新', release.notes) : ''}
    ${status === 'available' ? `<a class="btn primary" href="${escape(release.asset.url)}">${icon('download')} 下载 APK</a><p class="muted">下载后打开 APK，按系统提示更新。</p>` : ''}
    ${status === 'empty' || status === 'error' ? `<div class="sheet-actions">${downloadLink}${button('check-android-update', '再检查一次')}</div>` : ''}
    </div>`;
}

export function editor(kind, record, today) {
  const talk = kind === 'talk';
  const title = record ? `编辑${kinds[kind]}` : talk ? '记一次深聊' : '记一个未来想法';
  const copy = talk ? '留下这次对话里值得再想一想的事。' : '从一件你们想认真讨论的事开始。';
  const fields = talk
    ? `${input('对话日期', 'occurredOn', record ? record.occurredOn : today, 'type="date"')}${textarea('聊了什么', 'summary', record?.summary, 'maxlength="8000" rows="4" placeholder="这次对话从哪里开始？"')}${textarea('新的理解或共识', 'takeaways', record?.takeaways, 'maxlength="4000" rows="3" placeholder="哪些事想明白了？哪些还想再聊？"')}${textarea('想留到下一步的事', 'nextStep', record?.nextStep, 'maxlength="1000" rows="2" placeholder="有一个决定、一件要做的事，或下次再谈的话题吗？"')}`
    : `${textarea('这个想法是什么', 'description', record?.description, 'maxlength="4000" rows="5" placeholder="我们想做什么？为什么值得一起讨论？"')}${record ? `${textarea('共同目标', 'goal', record.goal, 'maxlength="4000" rows="3" placeholder="如果一起做，我们想实现什么？"')}${input('下次回看日期', 'nextReviewAt', record.nextReviewAt?.slice(0, 10), 'type="date"')}` : ''}`;
  return `${sheetHeader(title, copy)}<form class="sheet-body" data-form="record" data-kind="${kind}" data-id="${escape(record?.id)}">${input('标题', 'title', record?.title, `maxlength="120" required placeholder="${talk ? '例如：我们想要怎样的工作与生活节奏' : '例如：一起做一个周末工作室'}"`)}${fields}${errorBox}<div class="sheet-actions">${submit('保存记录')}</div></form>`;
}

const paragraph = (title, text) => text ? `<section class="detail-section"><h3>${title}</h3><p class="record-text">${escape(text)}</p></section>` : '';
const memberName = (users, id) => users.find(person => person.id === id)?.name || '共同成员';

function noteList(record, kind, state) {
  const title = kind === 'talk' ? '各自补记' : '讨论与决定';
  const copy = kind === 'talk' ? '之后想到的，也可以补在这里。' : '给对方留下一段讨论或记下共同决定。';
  return `<section class="detail-section"><h3>${title}</h3>${record.notes.length ? `<div class="reflection-list">${record.notes.map(note => {
    let resource = '';
    try { if (['http:', 'https:'].includes(new URL(note.url).protocol)) resource = note.url; } catch { /* optional link */ }
    return `<article class="reflection"><div class="detail-meta">${escape(memberName(state.users, note.authorId))} · ${dateLabel(note.createdAt)}${note.kind === 'decision' ? ' · 共同决定' : ''}</div><p class="record-text">${escape(note.text)}</p>${resource ? `<a href="${escape(resource)}" target="_blank" rel="noopener noreferrer">查看关联资料</a>` : ''}</article>`;
  }).join('')}</div>` : `<p class="muted">${copy}</p>`}
  <form class="inline-form" data-form="note" data-kind="${kind}" data-id="${escape(record.id)}">${textarea(kind === 'talk' ? '补充一点' : '写下讨论', 'text', '', 'maxlength="8000" rows="2" required')}${kind === 'idea' ? '<label class="field"><span>记录类型</span><select name="kind"><option value="comment">讨论</option><option value="decision">共同决定</option></select></label>' : ''}${errorBox}${submit('添加记录')}</form></section>`;
}

function projectProgress(record, state) {
  const mine = record.consents.includes(state.user.id);
  const ready = state.users.length === 2 && state.users.every(person => record.consents.includes(person.id));
  const attrs = `data-kind="idea" data-id="${escape(record.id)}"`;
  return `<section class="detail-section"><h3>共同推进</h3><div class="people-row">${state.users.map(person => `<span>${escape(person.name)} · ${record.consents.includes(person.id) ? '已确认' : '待确认'}</span>`).join('')}</div>
  ${button('consent', mine ? '撤回我的确认' : '我想一起做', `${attrs} aria-pressed="${mine}"`)}
  ${!ready ? '<p class="muted">双方确认后，可以更新推进阶段。</p>' : `<label class="field"><span>推进阶段</span><select data-stage="${escape(record.id)}">${Object.entries(stages).map(([value, label]) => `<option value="${value}" ${value === record.stage ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`}</section>
  <section class="detail-section"><h3>下一步</h3>${record.tasks.length ? `<ul class="task-list">${record.tasks.map(task => `<li class="task-row"><label><input type="checkbox" data-task="${escape(task.id)}" data-id="${escape(record.id)}" ${task.done ? 'checked' : ''}><span>${escape(task.text)}</span></label><span class="muted">${task.assigneeId ? escape(memberName(state.users, task.assigneeId)) : '待分工'}</span></li>`).join('')}</ul>` : '<p class="muted">有了可以行动的一步，就写下来。</p>'}
  <form class="inline-form" data-form="task" data-id="${escape(record.id)}">${input('这一步要做什么', 'text', '', 'maxlength="300" required')}<label class="field"><span>负责人</span><select name="assigneeId"><option value="">待分工</option>${state.users.map(person => `<option value="${escape(person.id)}">${escape(person.name)}</option>`).join('')}</select></label>${errorBox}${submit('添加下一步')}</form></section>`;
}

export function detail(kind, record, state) {
  const talk = kind === 'talk';
  const attrs = `data-kind="${kind}" data-id="${escape(record.id)}"`;
  const date = dateLabel(talk ? record.occurredOn || record.createdAt : record.createdAt, true);
  const original = record.capture?.originalText;
  return `${sheetHeader(record.title, '', icon(kind) + ' ' + kinds[kind])}<div class="sheet-body">
    <div class="detail-meta">${escape(memberName(state.users, record.authorId))} 记录${date ? ` · ${date}` : ''}${talk ? '' : ` · ${stages[record.stage]}`}</div>
    ${talk ? paragraph('聊了什么', record.summary) + paragraph('新的理解或共识', record.takeaways) + paragraph('下一步', record.nextStep) :
      paragraph('我们的想法', record.description || original) + paragraph('最初的记录', original && record.description && original !== record.description ? original : '') + paragraph('共同目标', record.goal) + paragraph('下次回看', dateLabel(record.nextReviewAt, true))}
    <div class="detail-actions">${button('edit', '编辑记录', attrs)}${record.authorId === state.user.id ? button('confirm-delete', '删除记录', attrs, 'text-button danger') : ''}</div>
    ${talk ? '' : projectProgress(record, state)}${noteList(record, kind, state)}</div>`;
}

export function settings(state, unlink = false) {
  const links = state.android ? `${serverLink}${button('check-android-update', '检查更新', '', 'text-button')}${downloadLink}` :
    `${downloadLink}${state.demo ? '' : '<a class="text-button" href="/?view=desktop">打开桌面网页</a>'}`;
  return `${sheetHeader('我们的空间', state.demo ? '你正在查看示例记录。' : '管理你们的连接和共同记录。')}<div class="sheet-body settings-body">${state.demo ? button('exit-demo', '退出示例空间') : `
    <section class="detail-section garden-pairing">${unlink ? renderUnlinkConfirmation() : renderPairing(state.garden, state.invite)}</section>
    ${renderArchiveLinks(state.archives)}
    <section class="detail-section"><h3>我的账号</h3><p>${escape(state.user.name)}</p>${button('logout', '退出登录')}</section>`}
    <div class="form-actions">${links}</div></div>`;
}

export function archiveView(archive) {
  return `${sheetHeader('共同记录归档')}<div class="sheet-body">${renderArchive(archive)}</div>`;
}

export function deleteConfirmation(kind, record) {
  return `${sheetHeader('删除这条记录？', '这条记录和附带内容会从共同空间移除。')}<form class="sheet-body" data-form="delete" data-kind="${kind}" data-id="${escape(record.id)}"><p class="record-text">${escape(record.title)}</p>${errorBox}<div class="sheet-actions">${button('record', '取消', `data-kind="${kind}" data-id="${escape(record.id)}"`)}<button class="btn danger" type="submit">确认删除</button></div></form>`;
}
