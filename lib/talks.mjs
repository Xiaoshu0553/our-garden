import { randomUUID } from 'node:crypto';
import { transaction } from './db.mjs';
import { assertKeys, HttpError, textField } from './security.mjs';

const fields = ['title', 'occurredOn', 'summary', 'takeaways', 'nextStep'];

function talkDate(value) {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, '请选择有效的谈话日期。');
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, '请选择有效的谈话日期。');
  }
  return value;
}

function valuesFrom(body, current = { occurredOn: null, summary: '', takeaways: '', nextStep: '' }) {
  return [
    textField(body.title === undefined ? current.title : body.title, '标题', 120),
    body.occurredOn === undefined ? current.occurredOn : talkDate(body.occurredOn),
    textField(body.summary === undefined ? current.summary : body.summary, '谈话内容', 8000, { allowEmpty: true }),
    textField(body.takeaways === undefined ? current.takeaways : body.takeaways, '谈话收获', 4000, { allowEmpty: true }),
    textField(body.nextStep === undefined ? current.nextStep : body.nextStep, '下一步', 1000, { allowEmpty: true }),
  ];
}

function talkFields(row) {
  return {
    title: row.title, occurredOn: row.occurred_on,
    summary: row.summary, takeaways: row.takeaways, nextStep: row.next_step,
  };
}

function serialize(db, row) {
  const notes = db.prepare('SELECT id, author_id, text, created_at FROM talk_notes WHERE talk_id = ? ORDER BY created_at, id').all(row.id);
  return {
    ...talkFields(row), id: row.id, authorId: row.author_id,
    createdAt: row.created_at, updatedAt: row.updated_at,
    notes: notes.map(note => ({ id: note.id, authorId: note.author_id, text: note.text, createdAt: note.created_at })),
  };
}

export function listTalks(db, gardenId) {
  return db.prepare(`SELECT * FROM talks WHERE garden_id = ?
    ORDER BY COALESCE(occurred_on, substr(created_at, 1, 10)) DESC, updated_at DESC, id`)
    .all(gardenId).map(row => serialize(db, row));
}

function talkRow(db, gardenId, id) {
  const row = db.prepare('SELECT * FROM talks WHERE garden_id = ? AND id = ?').get(gardenId, id);
  if (!row) throw new HttpError(404, '找不到这次深聊。');
  return row;
}

export function createTalkHandler({ db, uuidPattern, requireAuth, requireMutation, requestBody, json, changed }) {
  const talkRoute = new RegExp(`^/api/talks/(${uuidPattern})$`, 'i');
  const notesRoute = new RegExp(`^/api/talks/(${uuidPattern})/notes$`, 'i');
  const noteRoute = new RegExp(`^/api/talks/(${uuidPattern})/notes/(${uuidPattern})$`, 'i');

  function getTalk(gardenId, id) { return serialize(db, talkRow(db, gardenId, id)); }

  function write(response, status, gardenId, action) {
    const result = transaction(db, action);
    changed(gardenId);
    return json(response, status, result);
  }

  function touch(id) {
    db.prepare('UPDATE talks SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  }

  return async function handleTalks(request, response, pathname, session) {
    const { id: userId, garden_id: gardenId } = requireAuth(session);
    const method = request.method;

    if (pathname === '/api/talks') {
      if (method === 'GET') return json(response, 200, { talks: listTalks(db, gardenId) });
      if (method !== 'POST') throw new HttpError(405, '这个接口不支持当前操作。');
      requireMutation(request, session);
      const body = await requestBody(request);
      assertKeys(body, fields);
      const values = valuesFrom(body);
      const id = randomUUID();
      const now = new Date().toISOString();
      return write(response, 201, gardenId, () => {
        if (db.prepare('SELECT COUNT(*) AS count FROM talks WHERE garden_id = ?').get(gardenId).count >= 500) {
          throw new HttpError(400, '小院已保存 500 次深聊，请先整理后再添加。');
        }
        db.prepare(`INSERT INTO talks (id, garden_id, author_id, title, occurred_on, summary, takeaways, next_step, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, gardenId, userId, ...values, now, now);
        return { talk: getTalk(gardenId, id) };
      });
    }

    const talkMatch = pathname.match(talkRoute);
    if (talkMatch) {
      const id = talkMatch[1].toLowerCase();
      if (method === 'GET') return json(response, 200, { talk: getTalk(gardenId, id) });
      if (!['PATCH', 'DELETE'].includes(method)) throw new HttpError(405, '这个接口不支持当前操作。');
      requireMutation(request, session);
      const body = await requestBody(request);
      if (method === 'DELETE') {
        assertKeys(body, [], { allowEmpty: true });
        return write(response, 200, gardenId, () => {
          if (talkRow(db, gardenId, id).author_id !== userId) throw new HttpError(403, '只有最先记录的人可以删除这次深聊。');
          db.prepare('DELETE FROM talks WHERE id = ?').run(id);
          return { ok: true };
        });
      }
      assertKeys(body, fields);
      return write(response, 200, gardenId, () => {
        const values = valuesFrom(body, talkFields(talkRow(db, gardenId, id)));
        db.prepare('UPDATE talks SET title = ?, occurred_on = ?, summary = ?, takeaways = ?, next_step = ?, updated_at = ? WHERE id = ?')
          .run(...values, new Date().toISOString(), id);
        return { talk: getTalk(gardenId, id) };
      });
    }

    const notesMatch = pathname.match(notesRoute);
    if (notesMatch && method === 'POST') {
      requireMutation(request, session);
      const id = notesMatch[1].toLowerCase();
      const body = await requestBody(request);
      assertKeys(body, ['text']);
      const text = textField(body.text, '补充记录', 8000);
      return write(response, 201, gardenId, () => {
        talkRow(db, gardenId, id);
        if (db.prepare('SELECT COUNT(*) AS count FROM talk_notes WHERE talk_id = ?').get(id).count >= 1000) {
          throw new HttpError(400, '一次深聊最多保存 1000 条补充，请先整理。');
        }
        db.prepare('INSERT INTO talk_notes (id, talk_id, author_id, text, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(randomUUID(), id, userId, text, new Date().toISOString());
        touch(id);
        return { talk: getTalk(gardenId, id) };
      });
    }

    const noteMatch = pathname.match(noteRoute);
    if (noteMatch && method === 'DELETE') {
      requireMutation(request, session);
      const id = noteMatch[1].toLowerCase();
      const noteId = noteMatch[2].toLowerCase();
      const body = await requestBody(request);
      assertKeys(body, [], { allowEmpty: true });
      return write(response, 200, gardenId, () => {
        talkRow(db, gardenId, id);
        const note = db.prepare('SELECT author_id FROM talk_notes WHERE id = ? AND talk_id = ?').get(noteId, id);
        if (!note) throw new HttpError(404, '找不到这条补充。');
        if (note.author_id !== userId) throw new HttpError(403, '只能删除自己写下的补充。');
        db.prepare('DELETE FROM talk_notes WHERE id = ? AND talk_id = ?').run(noteId, id);
        touch(id);
        return { talk: getTalk(gardenId, id) };
      });
    }

    if (notesMatch || noteMatch) throw new HttpError(405, '这个接口不支持当前操作。');
    throw new HttpError(404, '找不到这个接口。');
  };
}
