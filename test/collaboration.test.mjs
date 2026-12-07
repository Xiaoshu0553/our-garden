import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server.mjs';
import core from '../desktop/core.cjs';
const password='Collaboration-fixture-2026!';
async function fixture(t, makeClient = origin => new core.GardenClient({ origin })){
 const dir=await mkdtemp(join(tmpdir(),'garden-collaboration-'));const server=createApp({dataDir:dir,cookieSecure:false});server.listen(0,'127.0.0.1');await once(server,'listening');const origin=`http://127.0.0.1:${server.address().port}`;
 t.after(async()=>{const closed=once(server,'close');server.close();server.closeIdleConnections();await closed;const inside=relative(resolve(tmpdir()),resolve(dir));assert.ok(inside&&!inside.startsWith('..')&&!isAbsolute(inside));await rm(dir,{recursive:true,force:true});});
 const a=makeClient(origin),b=makeClient(origin),c=makeClient(origin);
 const signup=(name,inviteCode)=>({name,password,passwordConfirmation:password,...(inviteCode?{inviteCode}:{})});
 const aa=await a.request('/api/auth/register','POST',signup('甲'));const {invite}=await a.request('/api/garden/invite','POST',{});const bb=await b.request('/api/auth/register','POST',signup('乙',invite.code));await c.request('/api/auth/register','POST',signup('丙'));
 return{server,origin,a,b,c,aa,bb};
}

function webClient(origin) {
  let cookie = '';
  let csrf = '';
  return {
    async request(path, method = 'GET', body) {
      const response = await fetch(origin + path, {
        method,
        headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
      const sessionCookie = response.headers.get('set-cookie');
      if (sessionCookie) cookie = sessionCookie.split(';')[0];
      if (data.csrfToken) csrf = data.csrfToken;
      return data;
    },
  };
}
test('共同话题可直接提交，提交者自动确认，待对方确认时仍能查看且重试不重复',async t=>{
 const{a,b,aa}=await fixture(t);const body={kind:'goal',text:'这个月一起读完一本书。',clientId:randomUUID()};
 const first=await a.request('/api/companion/capture','POST',body);assert.equal(first.project.goal,body.text);assert.equal(first.project.capture.kind,'goal');assert.deepEqual(first.project.consents,[aa.user.id]);assert.equal(first.project.stage,'idea');
 assert.equal((await b.request('/api/state')).projects[0].goal,body.text);const repeat=await a.request('/api/companion/capture','POST',body);assert.equal(repeat.project.id,first.project.id);assert.equal(repeat.duplicate,true);
 await assert.rejects(a.request('/api/companion/capture','POST',{...body,kind:'idea'}),e=>e.status===409);
 await assert.rejects(a.request(`/api/projects/${first.project.id}`,'PATCH',{stage:'active'}),e=>e.status===409);
 const agreed=await b.request(`/api/projects/${first.project.id}/consent`,'POST',{});assert.equal(agreed.project.stage,'exploring');
 const saved=await a.request(`/api/projects/${first.project.id}`,'PATCH',{goal:'每周分享一个喜欢的片段。'});assert.equal(saved.project.goal,'每周分享一个喜欢的片段。');
});
test('解绑要求确认，双方独立，新内容隔离，历史只给当时双方且不能再修改',async t=>{
 const{a,b,c,aa,bb}=await fixture(t);const {project}=await a.request('/api/companion/capture','POST',{kind:'goal',text:'当时的共同目标',clientId:randomUUID()});await b.request(`/api/projects/${project.id}/notes`,'POST',{kind:'comment',text:'当时彼此的回应'});
 await assert.rejects(a.request('/api/garden/unlink','POST',{}),e=>e.status===400);
 const unlinked=await a.request('/api/garden/unlink','POST',{confirm:true});assert.equal(unlinked.garden.members.length,1);assert.notEqual(unlinked.garden.id,aa.garden.id);
 const other=await b.request('/api/auth/state');assert.equal(other.user.id,bb.user.id);assert.equal(other.garden.members.length,1);assert.notEqual(other.garden.id,unlinked.garden.id);
 for(const member of[a,b]){const s=await member.request('/api/state');assert.equal(s.projects.length,0);assert.equal(s.archives.length,1);assert.equal(s.archives[0].id,aa.garden.id);const history=await member.request('/api/garden/archives/'+aa.garden.id);assert.equal(history.archive.readOnly,true);assert.equal(history.archive.projects[0].notes[0].text,'当时彼此的回应');await assert.rejects(member.request(`/api/projects/${project.id}`,'PATCH',{title:'不能修改历史'}),e=>e.status===404);}
 await assert.rejects(c.request('/api/garden/archives/'+aa.garden.id),e=>e.status===404);assert.equal((await b.request('/api/companion/inbox')).unreadCount,0);
 await a.request('/api/companion/capture','POST',{text:'解绑后的私有想法',clientId:randomUUID()});assert.equal((await b.request('/api/state')).projects.length,0);
 const {invite}=await a.request('/api/garden/invite','POST',{});await c.request('/api/garden/join','POST',{code:invite.code});await assert.rejects(c.request('/api/garden/archives/'+aa.garden.id),e=>e.status===404);assert.equal((await c.request('/api/state')).archives.length,0);
});

test('深聊由双方共同编辑，各自补充，且只能在自己的小院查看', async t => {
  const { origin, a, b, c, aa, bb } = await fixture(t, webClient);
  await assert.rejects(webClient(origin).request('/api/talks'), e => e.status === 401);
  await assert.rejects(a.request('/api/talks', 'POST', { title: '谈话', occurredOn: '2026-02-29' }), e => e.status === 400);
  const body = { title: '未来在哪里生活', occurredOn: '2026-11-10', summary: '聊了各自想念的生活。' };
  const { talk } = await a.request('/api/talks', 'POST', body);
  const path = `/api/talks/${talk.id}`;
  const shared = await b.request('/api/state');
  assert.deepEqual(shared.talks, [talk]);
  assert.equal(shared.garden.talkCount, 1);
  assert.equal(shared.projects.length, 0);
  assert.equal(talk.authorId, aa.user.id);
  assert.equal(talk.occurredOn, body.occurredOn);
  assert.deepEqual((await c.request('/api/talks')).talks, []);
  await assert.rejects(c.request(path), e => e.status === 404);
  await assert.rejects(c.request(path, 'PATCH', { title: '其他小院' }), e => e.status === 404);
  await assert.rejects(c.request(`${path}/notes`, 'POST', { text: '其他小院' }), e => e.status === 404);

  await Promise.all([
    b.request(path, 'PATCH', { takeaways: '先在想去的城市住一周。' }),
    a.request(path, 'PATCH', { nextStep: '分别列出城市。' }),
  ]);
  const edit = (await a.request(path)).talk;
  assert.equal(edit.summary, body.summary);
  assert.equal(edit.takeaways, '先在想去的城市住一周。');
  assert.equal(edit.nextStep, '分别列出城市。');

  const { talk: withNote } = await b.request(`${path}/notes`, 'POST', { text: '我也想把工作机会考虑进去。' });
  const [note] = withNote.notes;
  assert.equal(note.authorId, bb.user.id);
  assert.deepEqual((await a.request(path)).talk.notes, [note]);
  await assert.rejects(a.request(`${path}/notes/${note.id}`, 'DELETE', {}), e => e.status === 403);
  assert.deepEqual((await b.request(`${path}/notes/${note.id}`, 'DELETE', {})).talk.notes, []);
  await assert.rejects(b.request(path, 'DELETE', {}), e => e.status === 403);
  assert.equal((await a.request(path, 'DELETE', {})).ok, true);
  await assert.rejects(b.request(path), e => e.status === 404);
});

test('只有深聊的独立小院加入前仍要确认，解绑后只在原参与者的归档中保留', async t => {
  const { a, b, c } = await fixture(t, webClient);
  const { talk } = await c.request('/api/talks', 'POST', { title: '想讨论的未来计划' });
  await a.request('/api/garden/unlink', 'POST', { confirm: true });
  const { invite } = await a.request('/api/garden/invite', 'POST', {});
  await assert.rejects(c.request('/api/garden/join', 'POST', { code: invite.code }), e => e.status === 409);
  const { garden } = await c.request('/api/garden/join', 'POST', { code: invite.code, shareExisting: true });
  assert.equal(garden.talkCount, 1);
  assert.deepEqual((await a.request('/api/talks')).talks, [talk]);
  await c.request('/api/garden/unlink', 'POST', { confirm: true });

  for (const member of [a, c]) {
    const state = await member.request('/api/state');
    assert.deepEqual(state.talks, []);
    assert.equal(state.archives.find(item => item.id === garden.id).talkCount, 1);
    const { archive } = await member.request(`/api/garden/archives/${garden.id}`);
    assert.equal(archive.readOnly, true);
    assert.deepEqual(archive.talks, [talk]);
    await assert.rejects(member.request(`/api/talks/${talk.id}`, 'PATCH', { title: '不要覆盖历史' }), e => e.status === 404);
  }
  await assert.rejects(b.request(`/api/garden/archives/${garden.id}`), e => e.status === 404);
});
