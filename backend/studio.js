// Teacher and student stay connected after a lesson, and the teacher gives homework.
// A connection ("link") starts as an invite: the teacher sends a private address, the student signs in
// and accepts. The code works once. Everything here needs a signed-in account.
// Kept in studio.json, next to rooms.json.
const crypto = require('crypto');
const fs = require('fs');

const STATUSES = ['practised', 'can', 'help'];
const MAX_STUDENTS = 200;
const MAX_HOMEWORK = 200;   // per student

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\x00-\x09\x0B-\x1F\x7F]/g, ' ').trim().slice(0, max) : '');
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const newId = () => crypto.randomBytes(12).toString('hex');

module.exports = function studio({ app, file, verifyUser, getRoom, isHost, limit }) {
  let data = { links: {}, homework: {} };
  if (fs.existsSync(file)) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      data = { links: { ...saved.links }, homework: { ...saved.homework } };
    } catch (e) {
      console.error('Failed to read the homework file:', e.message);
      try { fs.copyFileSync(file, `${file}.unreadable-${Date.now()}`); } catch {}
    }
  }
  // Small and rarely written, so it is saved at once: to a second file first, never half-written.
  function save() {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
    fs.renameSync(`${file}.tmp`, file);
  }

  const homeworkOf = (linkId) => Object.values(data.homework).filter((h) => h.linkId === linkId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  function shown(h) {
    const room = h.roomId ? getRoom(h.roomId) : null;   // the score may have been deleted since
    return {
      id: h.id, text: h.text, bars: h.bars, due: h.due, createdAt: h.createdAt,
      roomId: room ? h.roomId : null, scoreName: room ? room.scoreName || '' : '',
      status: h.status, note: h.note, statusAt: h.statusAt,
    };
  }
  const forTeacher = (l) => ({
    id: l.id, name: l.studentName, joined: !!l.studentId, code: l.code,
    news: homeworkOf(l.id).filter((h) => h.news).length, homework: homeworkOf(l.id).map(shown),
  });
  const forStudent = (l) => ({ id: l.id, name: l.teacherName, homework: homeworkOf(l.id).map(shown) });
  const all = (userId) => {
    const links = Object.values(data.links);
    return {
      students: links.filter((l) => l.teacherId === userId).map(forTeacher).sort((a, b) => a.name.localeCompare(b.name)),
      teachers: links.filter((l) => l.studentId === userId).map(forStudent),
    };
  };

  // Every change answers with the whole up-to-date picture, so the screen can't drift from the server.
  function route(path, change) {
    app.post(path, limit, async (req, res) => {
      const token = req.body?.supabaseToken;
      const userId = typeof token === 'string' ? await verifyUser(token) : null;
      if (!userId) return res.status(401).json({ error: 'Please sign in first.' });
      const stop = await change(userId, req.body, req.params);
      if (stop) return res.status(stop[0]).json({ error: stop[1] });
      res.json(all(userId));
    });
  }
  const gone = [404, 'This is no longer here.'];

  route('/studio', () => {});

  route('/studio/student', (userId, body) => {
    const studentName = text(body.name, 60);
    if (!studentName) return [400, 'Type the student’s name.'];
    if (Object.values(data.links).filter((l) => l.teacherId === userId).length >= MAX_STUDENTS) return [400, 'That is the most students one teacher can have.'];
    const id = newId();
    data.links[id] = {
      id, teacherId: userId, teacherName: text(body.teacherName, 60), studentId: null, studentName,
      code: crypto.randomBytes(18).toString('hex'), createdAt: new Date().toISOString(),
    };
    save();
  });

  // Who is inviting? Shown before the student signs in; needs the code from the link.
  app.post('/studio/invite', limit, (req, res) => {
    const l = findCode(req.body?.code);
    if (!l) return res.status(404).json({ error: 'This invite was already used or removed.' });
    res.json({ teacherName: l.teacherName, studentName: l.studentName });
  });
  const findCode = (code) => (typeof code === 'string' && code.length === 36
    ? Object.values(data.links).find((l) => l.code === code) : undefined);

  route('/studio/accept', (userId, body) => {
    const l = findCode(body.code);
    if (!l) return [404, 'This invite was already used or removed.'];
    if (l.teacherId === userId) return [400, 'This is your own invite. Send it to your student.'];
    if (Object.values(data.links).some((o) => o.teacherId === l.teacherId && o.studentId === userId)) return [400, 'You are already connected with this teacher.'];
    l.studentId = userId; l.code = null; l.joinedAt = new Date().toISOString();
    save();
  });

  // Either side can end the connection; its homework goes with it.
  route('/studio/link/:id/remove', (userId, body, { id }) => {
    const l = data.links[id];
    if (!l || (l.teacherId !== userId && l.studentId !== userId)) return gone;
    for (const h of homeworkOf(id)) delete data.homework[h.id];
    delete data.links[id];
    save();
  });

  route('/studio/link/:id/seen', (userId, body, { id }) => {
    if (data.links[id]?.teacherId !== userId) return gone;
    const news = homeworkOf(id).filter((h) => h.news);
    for (const h of news) h.news = false;
    if (news.length) save();
  });

  route('/studio/link/:id/homework', async (userId, body, { id }) => {
    if (data.links[id]?.teacherId !== userId) return gone;
    const what = text(body.text, 1000);
    if (!what) return [400, 'Write what to practise.'];
    if (homeworkOf(id).length >= MAX_HOMEWORK) return [400, 'Delete some old homework first.'];
    let roomId = null;
    if (body.roomId) {
      const room = typeof body.roomId === 'string' ? getRoom(body.roomId) : null;
      if (!room || !(room.hostUserId === userId || await isHost(room, body.hostToken))) return [403, 'You can only give homework from your own scores.'];
      if (data.links[id]?.teacherId !== userId) return gone;
      roomId = body.roomId;
    }
    const h = {
      id: newId(), linkId: id, text: what, bars: text(body.bars, 40), due: isDate(body.due) ? body.due : null,
      roomId, createdAt: new Date().toISOString(), status: null, note: '', statusAt: null, news: false,
    };
    data.homework[h.id] = h;
    save();
  });

  route('/studio/homework/:id/status', (userId, body, { id }) => {
    const h = data.homework[id];
    if (!h || data.links[h.linkId]?.studentId !== userId) return gone;
    if (body.status !== null && !STATUSES.includes(body.status)) return [400, 'Unknown answer.'];
    Object.assign(h, { status: body.status, note: text(body.note, 500), statusAt: new Date().toISOString(), news: true });
    save();
  });

  route('/studio/homework/:id/delete', (userId, body, { id }) => {
    const h = data.homework[id];
    if (!h || data.links[h.linkId]?.teacherId !== userId) return gone;
    delete data.homework[id];
    save();
  });
};
