export function createDemo(today) {
  const user = { id: 'wen', name: '闻舟' };
  const partner = { id: 'yu', name: '雨青' };
  const users = [user, partner];
  let number = 0;

  const date = hours => `${today}T${hours}:00:00`;
  const project = (id, attrs) => ({ id, stage: 'idea', goal: '', nextReviewAt: null, consents: [], tasks: [], notes: [], ...attrs });
  const talk = (id, attrs) => ({ id, occurredOn: null, summary: '', takeaways: '', nextStep: '', notes: [], ...attrs });
  const projects = [
    project('studio', {
      title: '一起做一个周末工作室', description: '把擅长的设计和写作放在一起，从一个小项目试起。',
      authorId: user.id, stage: 'exploring', consents: [user.id, partner.id],
      goal: '做出一份能交给别人试用的作品，在投入更多时间之前看看反馈。',
      tasks: [{ id: 'sketch', text: '各带一个愿意先做的选题', assigneeId: null, done: false }],
      createdAt: date('10'), updatedAt: date('13'),
    }),
    project('live', {
      title: '要不要一起换个城市生活？', description: '先聊聊我们希望平日怎么过，再做城市清单。',
      authorId: partner.id, consents: [partner.id], createdAt: date('08'), updatedAt: date('08'),
    }),
  ];
  const talks = [
    talk('pace', {
      title: '如果工作很忙，我们想把时间留给什么？',
      authorId: partner.id, occurredOn: today, createdAt: date('12'), updatedAt: date('12'),
      summary: '我们聊了各自最累的一段时间，也回想了哪些时刻最有余裕。两个人都希望一周里保留一段可以自由安排的时间。',
      takeaways: '有空的时候先问对方想独处、一起做事，还是需要帮忙。把各自的空闲都填满，会让我们更累。',
      nextStep: '这个周末各自留两个小时，再聊聊有没有感受到区别。',
      notes: [{ id: 'pace-note', authorId: user.id, createdAt: date('12'), text: '我想试试在排日程以前，先把那段时间划出来。' }],
    }),
  ];

  function snapshot() {
    return structuredClone({ users, garden: { id: 'demo', members: users }, projects, talks, archives: [] });
  }

  function request(path, method, body = {}) {
    const [, , type, id, operation, taskId] = path.split('/');
    if (path === '/api/state') return snapshot();
    const isTalk = type === 'talks';
    const records = isTalk ? talks : projects;
    const key = isTalk ? 'talk' : 'project';
    const now = new Date().toISOString();
    let record = records.find(item => item.id === id);
    if (!id && method === 'POST') {
      record = (isTalk ? talk : project)(`demo-${++number}`, { ...body, authorId: user.id, createdAt: now });
      records.push(record);
    } else if (!record) {
      throw new Error('这条示例记录已移除。');
    } else if (!operation && method === 'DELETE') {
      records.splice(records.indexOf(record), 1);
      return { ok: true };
    } else if (!operation && method === 'PATCH') {
      Object.assign(record, body);
    } else if (operation === 'notes') {
      record.notes.push({ ...body, id: `demo-${++number}`, authorId: user.id, createdAt: now });
    } else if (operation === 'consent') {
      record.consents = record.consents.includes(user.id) ? record.consents.filter(id => id !== user.id) : [...record.consents, user.id];
      if (record.consents.length === 2 && record.stage === 'idea') record.stage = 'exploring';
    } else if (operation === 'tasks' && taskId) {
      const task = record.tasks.find(item => item.id === taskId);
      if (task) Object.assign(task, body);
    } else if (operation === 'tasks') {
      record.tasks.push({ ...body, id: `demo-${++number}`, done: false });
    }
    record.updatedAt = now;
    return { [key]: structuredClone(record) };
  }

  return { user, request, snapshot };
}
