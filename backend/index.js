const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');

// ── Load .env (no dotenv dependency required) ──────────────────────────────
function loadEnv(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    for (const line of content.split('\n')) {
      const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
}
loadEnv(path.join(__dirname, '.env'));
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';

// ── Crypto helpers ─────────────────────────────────────────────────────────
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function safeCompareHash(a, b) {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch { return false; }
}

async function verifySupabaseToken(accessToken) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !accessToken) return null;
  return new Promise((resolve) => {
    const url = new URL('/auth/v1/user', SUPABASE_URL);
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname,
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          apikey: SUPABASE_ANON_KEY,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try { resolve(JSON.parse(data).id || null); } catch { resolve(null); }
        });
      },
    );
    req.on('error', () => resolve(null));
    req.setTimeout(5000, () => { req.destroy(); resolve(null); });
    req.end();
  });
}

// ── Settings (environment variables; defaults are for local development) ────
// PORT             port to listen on (hosts like Railway set this automatically)
// FRONTEND_ORIGIN  website address(es) allowed to connect, comma-separated
// DATA_DIR         folder for rooms.json, OMR results and uploads (point it at a persistent volume online)
// ENABLE_OMR       'false' turns measure detection off (online servers have no Audiveris)
const PORT = Number(process.env.PORT) || 3001;
const FRONTEND_ORIGINS = (process.env.FRONTEND_ORIGIN || 'http://localhost:3000')
  .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
const OMR_ENABLED = process.env.ENABLE_OMR !== 'false';

// ── Express + Socket.IO setup ──────────────────────────────────────────────
const app = express();
// Behind a hosting proxy (HTTPS is handled by the host): trust it for the real client IP.
app.set('trust proxy', 1);
// Local version (no FRONTEND_ORIGIN set): also let other devices on the same home network in,
// e.g. an iPad opening http://192.168.1.20:3000. Online, only the configured address is allowed.
const LAN_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|[\w-]+\.local):3000$/;
function originAllowed(origin) {
  if (!origin) return true;                                // same-origin / tools
  if (FRONTEND_ORIGINS.includes(origin.replace(/\/+$/, ''))) return true;
  return !process.env.FRONTEND_ORIGIN && LAN_ORIGIN.test(origin);
}
const corsOrigin = (origin, cb) => cb(null, originAllowed(origin));
app.use(cors({ origin: corsOrigin }));
// Basic security headers: no MIME sniffing (an upload is never run as a web page), no framing by other sites.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json({ limit: '1mb' }));

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const ROOMS_FILE = path.join(DATA_DIR, 'rooms.json');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
// With DATA_DIR set (online), uploads live on the same volume; locally they stay in backend/uploads.
const UPLOADS_DIR = process.env.DATA_DIR ? path.join(DATA_DIR, 'uploads') : path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
// A score file never changes (a new version gets a new name), so the browser may keep it for a week:
// the second time a room is opened, the score appears at once.
app.use('/uploads', express.static(UPLOADS_DIR, {
  setHeaders: (res, file) => { if (file.endsWith('.pdf')) res.setHeader('Cache-Control', 'private, max-age=604800, immutable'); },
}));

// Simple per-IP limit for expensive routes (in memory; fine for a single server).
function rateLimit(max, windowMs, message) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || 'unknown';
    const h = hits.get(key);
    if (!h || now - h.start > windowMs) { hits.set(key, { start: now, count: 1 }); return next(); }
    if (h.count >= max) return res.status(429).json({ error: message });
    h.count += 1;
    next();
  };
}
const uploadLimit = rateLimit(20, 60 * 60 * 1000, 'Too many uploads. Try again in an hour.');
const createRoomLimit = rateLimit(60, 60 * 60 * 1000, 'Too many new rooms. Try again in an hour.');

// Health check for the hosting platform.
app.get('/health', (req, res) => res.json({ ok: true }));

// Recursively verify all numeric values are finite (NaN serialises to null in JSON).
// Size limits, so one client cannot fill the server's memory or disk with a giant mark.
const MAX_SHAPES_PER_ROOM = 20000;
function shapeSizeOk(obj) {
  try {
    if (JSON.stringify(obj).length > 200_000) return false;   // a very long pen stroke is ~50 KB
    if (typeof obj.text === 'string' && obj.text.length > 2000) return false;
    return true;
  } catch { return false; }
}

function isValidChanges(obj) {
  if (obj == null || typeof obj !== 'object') return false;
  for (const v of Object.values(obj)) {
    if (typeof v === 'number' && !Number.isFinite(v)) return false;
    if (v === null) return false;
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item != null && typeof item === 'object') {
          for (const pv of Object.values(item)) {
            if (typeof pv === 'number' && !Number.isFinite(pv)) return false;
            if (pv === null) return false;
          }
        }
      }
    }
  }
  return true;
}

/** Chinese file names used to be read in the wrong alphabet ("ç§ç…"): turn such a name back. */
function repairName(name) {
  if (typeof name !== 'string' || !/[\x80-\xff]/.test(name) || /[^\x00-\xff]/.test(name)) return name;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(name, 'latin1')); } catch { return name; }
}

function loadRooms() {
  try {
    if (fs.existsSync(ROOMS_FILE)) {
      const data = JSON.parse(fs.readFileSync(ROOMS_FILE, 'utf8'));
      for (const id of Object.keys(data)) {
        // Reset session-only state on server restart
        data[id].hostId = null;
        data[id].hostSockets = new Set();
        data[id].raisedHands = [];
        data[id].messages = [];
        data[id].scoreName = repairName(data[id].scoreName);
        if (data[id].currentPage === undefined) data[id].currentPage = 0;
        const before = (data[id].shapes || []).length;
        data[id].shapes = (data[id].shapes || []).filter((s) => isValidChanges(s));
        const dropped = before - data[id].shapes.length;
        if (dropped > 0) console.warn(`Room ${id}: dropped ${dropped} annotation(s) with corrupt geometry`);
      }
      return data;
    }
  } catch (e) {
    console.error('Failed to load rooms:', e);
    // Keep the unreadable file instead of letting the next save overwrite it with an empty list.
    try {
      const keep = `${ROOMS_FILE}.unreadable-${Date.now()}`;
      fs.copyFileSync(ROOMS_FILE, keep);
      console.error(`Copied the unreadable rooms file to ${keep}`);
    } catch {}
  }
  return {};
}

function serializeRooms() {
  // hostSockets is a Set (session-only) — strip before serialising
  const toSave = {};
  for (const [id, room] of Object.entries(rooms)) {
    const { hostSockets, lead, ...rest } = room;
    toSave[id] = rest;
  }
  return JSON.stringify(toSave, null, 2);
}

// Saving is coalesced and atomic. Bursts of changes (e.g. erasing) used to start many
// overlapping fs.writeFile calls on the same file; a shorter write could leave the tail of a
// longer one behind and corrupt rooms.json. Now: at most one write at a time, to a temp file
// that is then renamed over rooms.json (rename is atomic), so the file is never half-written.
let saveTimer = null;
let saveInProgress = false;
let saveAgain = false;

function saveRooms() {
  if (saveTimer) return;
  saveTimer = setTimeout(flushRooms, 150);
}

function flushRooms() {
  saveTimer = null;
  if (saveInProgress) { saveAgain = true; return; }
  saveInProgress = true;
  const tmp = `${ROOMS_FILE}.tmp`;
  fs.writeFile(tmp, serializeRooms(), (err) => {
    if (err) { console.error('Failed to save rooms:', err); return finishSave(); }
    fs.rename(tmp, ROOMS_FILE, (err2) => {
      if (err2) console.error('Failed to save rooms:', err2);
      finishSave();
    });
  });
}

function finishSave() {
  saveInProgress = false;
  if (saveAgain) { saveAgain = false; flushRooms(); }
}

// Write any pending changes before the server stops.
function saveRoomsSync() {
  try {
    const tmp = `${ROOMS_FILE}.tmp`;
    fs.writeFileSync(tmp, serializeRooms());
    fs.renameSync(tmp, ROOMS_FILE);
  } catch (e) { console.error('Failed to save rooms on exit:', e); }
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { saveRoomsSync(); process.exit(0); });
}

const MAX_UPLOAD_MB = 200; // piano scores and full orchestral scores can be large
const storage = multer.diskStorage({
  // Absolute path: works no matter which folder the server is started from.
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  // Always .pdf, never the uploader's own extension.
  filename: (req, file, cb) => cb(null, `${uuidv4()}.pdf`),
});
const upload = multer({
  defParamCharset: 'utf8', // Chinese file names
  storage,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    // Some phone browsers (WeChat) send a PDF without its proper type or name, so the
    // file itself is checked once it has arrived (isPdfFile).
    if (/^(image|video|audio|text)\//.test(file.mimetype)) cb(new Error('Only PDF files are allowed'));
    else cb(null, true);
  },
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: corsOrigin, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 2e6, // largest single message (a long pen stroke is well below this)
});

const rooms = loadRooms();
const socketNames = {};    // socket.id → display name (session-only)
const socketClientId = {}; // socket.id → stable clientId (session-only)

function sanitizeNickname(name) {
  if (typeof name !== 'string') return '';
  return name.replace(/[\x00-\x1F\x7F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32);
}

// Deduplication excludes the reconnecting client's own sockets so they reclaim their name.
function deduplicateNickname(name, roomId, excludeClientId) {
  const roomSockets = io.sockets.adapter.rooms.get(roomId) || new Set();
  const taken = new Set(
    [...roomSockets]
      .filter((sid) => socketClientId[sid] !== excludeClientId && socketNames[sid])
      .map((sid) => socketNames[sid].toLowerCase()),
  );
  let candidate = name;
  let suffix = 2;
  while (taken.has(candidate.toLowerCase())) candidate = `${name} ${suffix++}`;
  return candidate;
}

const imslp = require('./imslp');

// ── HTTP routes ────────────────────────────────────────────────────────────
// ── Color by person ──────────────────────────────────────────────────────────
// colorMode: 'free'     everyone picks any color per stroke (default, old rooms)
//            'assigned' each person has one color; only the host can change it
//            'self'     each person has one color and may change their own
// Everyone who joins gets a distinct default color so marks are told apart at once.
const COLOR_MODES = ['free', 'assigned', 'self'];
// Readable on white paper; red first for the teacher.
const PERSON_PALETTE = ['#e53935', '#1e88e5', '#43a047', '#8e24aa', '#fb8c00', '#00897b', '#d81b60', '#6d4c41', '#3949ab', '#7cb342'];
const isHexColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const cleanColorMode = (m) => (COLOR_MODES.includes(m) ? m : 'free');

function ensurePersonColor(room, clientId, isHost) {
  if (!room.colorMode || room.colorMode === 'free' || !clientId) return false;
  if (!room.personColors) room.personColors = {};
  if (room.personColors[clientId]) return false;
  const used = new Set(Object.values(room.personColors));
  const pick = isHost && !used.has(PERSON_PALETTE[0])
    ? PERSON_PALETTE[0]
    : PERSON_PALETTE.find((c, i) => i > 0 && !used.has(c)) || PERSON_PALETTE[Object.keys(room.personColors).length % PERSON_PALETTE.length];
  room.personColors[clientId] = pick;
  return true;
}

function personColorsPayload(room) {
  return { mode: room.colorMode || 'free', colors: room.personColors || {}, names: room.personNames || {}, hostClientId: room.hostClientId || null };
}

app.post('/create-room', createRoomLimit, async (req, res) => {
  const { pdfUrl, scoreName: rawScoreName, creatorId, clientId, supabaseToken, colorMode } = req.body || {};
  // Only PDFs uploaded to this server, and only if the file exists.
  if (typeof pdfUrl !== 'string' || !/^\/uploads\/[\w-]+\.pdf$/i.test(pdfUrl)
      || !fs.existsSync(path.join(UPLOADS_DIR, path.basename(pdfUrl)))) {
    return res.status(400).json({ error: 'Upload the PDF first.' });
  }
  const scoreName = typeof rawScoreName === 'string' ? rawScoreName.trim().slice(0, 120) : undefined;
  const roomId = uuidv4();
  const hostToken = crypto.randomBytes(32).toString('hex');

  let hostUserId = null;
  if (supabaseToken) {
    try { hostUserId = await verifySupabaseToken(supabaseToken); } catch {}
  }

  rooms[roomId] = {
    shapes: [],
    messages: [],
    pdfUrl,
    scoreName: scoreName ?? 'Untitled Score',
    currentPage: 0,
    hostId: null,
    hostSockets: new Set(),
    raisedHands: [],
    creatorId: creatorId ?? null,
    // Stable-identity credentials (persisted to rooms.json)
    hostTokenHash: hashToken(hostToken),
    hostClientId: clientId ?? null,
    hostUserId,
    colorMode: cleanColorMode(colorMode),
    personColors: {},
    createdAt: new Date().toISOString(),
    lastActive: new Date().toISOString(),
  };
  saveRooms();
  autoStartOmr(rooms[roomId]);
  res.json({ roomId, hostToken });
});

// New-user tutorial: a room with Unino's own practice score (assets/demo-score.pdf, no copyright),
// so a new teacher can try everything before uploading their own music.
app.post('/demo-room', createRoomLimit, async (req, res) => {
  const { clientId, supabaseToken } = req.body || {};
  const src = path.join(__dirname, 'assets', 'demo-score.pdf');
  if (!fs.existsSync(src)) return res.status(500).json({ error: 'Practice score missing on the server' });
  const file = `${uuidv4()}.pdf`;
  fs.copyFileSync(src, path.join(UPLOADS_DIR, file));
  // The practice score's notes were read beforehand, so playback works at once
  try { fs.cpSync(path.join(__dirname, 'assets', 'demo-omr'), path.join(OMR_DIR, file.slice(0, -4)), { recursive: true }); } catch (err) { console.warn('demo notes:', err.message); }
  const roomId = uuidv4();
  const hostToken = crypto.randomBytes(32).toString('hex');
  let hostUserId = null;
  if (supabaseToken) { try { hostUserId = await verifySupabaseToken(supabaseToken); } catch {} }
  rooms[roomId] = {
    shapes: [], messages: [], pdfUrl: `/uploads/${file}`, scoreName: 'Practice Score',
    currentPage: 0, hostId: null, hostSockets: new Set(), raisedHands: [], creatorId: null,
    hostTokenHash: hashToken(hostToken), hostClientId: typeof clientId === 'string' ? clientId : null, hostUserId,
    colorMode: 'free', personColors: {}, practice: true,
    createdAt: new Date().toISOString(), lastActive: new Date().toISOString(),
  };
  saveRooms();
  res.json({ roomId, hostToken, pdfUrl: `/uploads/${file}`, scoreName: 'Practice Score' });
});

/** A real PDF says so near its start. */
function isPdfFile(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(1024);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    return head.subarray(0, n).includes('%PDF-');
  } finally { fs.closeSync(fd); }
}

app.post('/upload', uploadLimit, (req, res, next) => {
  // Turn multer errors (too large, not a PDF) into clear JSON instead of an HTML error page.
  upload.single('pdf')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `This PDF is larger than ${MAX_UPLOAD_MB} MB. Try a smaller file.` });
    }
    return res.status(400).json({ error: err.message || 'Upload failed.' });
  });
}, (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  if (!isPdfFile(req.file.path)) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Only PDF files are allowed' });
  }
  // Path only (no server name), so stored links keep working if the address changes.
  const fileUrl = `/uploads/${req.file.filename}`;
  const scoreName = req.file.originalname.replace(/\.pdf$/i, '').trim() || 'Untitled Score';
  res.json({ url: fileUrl, filename: req.file.filename, scoreName });
});

app.get('/room/:roomId', (req, res) => {
  const room = rooms[req.params.roomId];
  if (!room) return res.status(404).json({ error: 'Room not found' });
  res.json({
    pdfUrl: room.pdfUrl,
    scoreName: room.scoreName ?? 'Untitled Score',
    currentPage: room.currentPage ?? 0,
    imslpSource: room.imslpSource ?? null,
  });
});

// ── Score library (My Scores) ─────────────────────────────────────────────
// Host check for HTTP requests: the room's host token, or the signed-in host account.
async function requestIsHost(room, hostToken, supabaseToken) {
  if (typeof hostToken === 'string' && room.hostTokenHash && safeCompareHash(hashToken(hostToken), room.hostTokenHash)) return true;
  if (typeof supabaseToken === 'string' && room.hostUserId) {
    try { return (await verifySupabaseToken(supabaseToken)) === room.hostUserId; } catch {}
  }
  return false;
}

function roomSummary(roomId, room) {
  return {
    roomId,
    scoreName: room.scoreName ?? 'Untitled Score',
    studentTag: room.studentTag ?? '',
    createdAt: room.createdAt ?? null,
    lastActive: room.lastActive ?? room.createdAt ?? null,
    annotationCount: (room.shapes || []).length,
  };
}

// Rooms this person hosts: by host tokens saved in their browser, or by their signed-in account.
app.post('/my-rooms', async (req, res) => {
  const { tokens, supabaseToken } = req.body || {};
  let userId = null;
  if (typeof supabaseToken === 'string') { try { userId = await verifySupabaseToken(supabaseToken); } catch {} }
  const list = [];
  for (const [roomId, room] of Object.entries(rooms)) {
    const token = tokens && typeof tokens === 'object' ? tokens[roomId] : null;
    const byToken = typeof token === 'string' && room.hostTokenHash && safeCompareHash(hashToken(token), room.hostTokenHash);
    const byUser = userId && room.hostUserId === userId;
    if (byToken || byUser) list.push(roomSummary(roomId, room));
  }
  list.sort((a, b) => String(b.lastActive).localeCompare(String(a.lastActive)));
  res.json({ rooms: list });
});

// Rename a score or tag it with a student's name (host only).
app.post('/room/:roomId/meta', async (req, res) => {
  const room = rooms[req.params.roomId];
  if (!room) return res.status(404).json({ error: 'Room not found' });
  const { hostToken, supabaseToken, scoreName, studentTag } = req.body || {};
  if (!(await requestIsHost(room, hostToken, supabaseToken))) return res.status(403).json({ error: 'Only the host can change this.' });
  if (typeof scoreName === 'string' && scoreName.trim()) room.scoreName = scoreName.trim().slice(0, 120);
  if (typeof studentTag === 'string') room.studentTag = studentTag.trim().slice(0, 60);
  saveRooms();
  res.json(roomSummary(req.params.roomId, room));
});

// Delete a room for everyone (host only): annotations, chat, and the PDF if no other room uses it.
// Moving a lesson from WeChat's browser to the phone's own one. The two do not share storage, so the
// teacher's key travels behind a random code: valid once, for 15 minutes, kept in memory only.
const MOVE_MS = 15 * 60 * 1000;
const moves = new Map(); // code → { roomId, hostToken, name, until }
const moveLimit = rateLimit(60, 60 * 60 * 1000, 'Too many tries. Try again in an hour.');

app.post('/room/:roomId/move', moveLimit, (req, res) => {
  const room = rooms[req.params.roomId];
  const { hostToken, name } = req.body || {};
  if (!room) return res.status(404).json({ error: 'Room not found' });
  if (typeof hostToken !== 'string' || !room.hostTokenHash || !safeCompareHash(hashToken(hostToken), room.hostTokenHash)) return res.status(403).json({ error: 'Host only.' });
  for (const [c, m] of moves) if (m.until < Date.now()) moves.delete(c);
  const code = crypto.randomBytes(24).toString('hex');
  moves.set(code, { roomId: req.params.roomId, hostToken, name: typeof name === 'string' ? name.slice(0, 20) : '', until: Date.now() + MOVE_MS });
  res.json({ code });
});

app.post('/move/:code', moveLimit, (req, res) => {
  const move = moves.get(req.params.code);
  moves.delete(req.params.code);
  if (!move || move.until < Date.now()) return res.status(404).json({ error: 'This link was already used.' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ roomId: move.roomId, hostToken: move.hostToken, name: move.name });
});

app.post('/room/:roomId/delete', async (req, res) => {
  const roomId = req.params.roomId;
  const room = rooms[roomId];
  if (!room) return res.status(404).json({ error: 'Room not found' });
  const { hostToken, supabaseToken } = req.body || {};
  if (!(await requestIsHost(room, hostToken, supabaseToken))) return res.status(403).json({ error: 'Only the host can delete this room.' });
  const pdf = roomPdfFile(room);
  delete rooms[roomId];
  saveRooms();
  io.to(roomId).emit('room-deleted');
  if (pdf) removePdfIfUnused(pdf);
  res.json({ ok: true });
});

// ── Students and homework ─────────────────────────────────────────────────
const STUDIO_FILE = path.join(DATA_DIR, 'studio.json');
require('./studio')({
  app, file: STUDIO_FILE, verifyUser: verifySupabaseToken,
  getRoom: (id) => (Object.hasOwn(rooms, id) ? rooms[id] : null),
  isHost: (room, hostToken) => requestIsHost(room, hostToken, null),
  limit: rateLimit(1200, 60 * 60 * 1000, 'Too many tries. Try again in an hour.'),
});

// ── Technique library ─────────────────────────────────────────────────────
// Every technique mark (vibrato, slides, …) across the scores this person hosts, so a teacher can
// collect all earlier examples of one technique. Demo clips are kept per mark in room.clips.
const TECHNIQUE_SYMBOLS = new Set(['vibrato', 'slideUp', 'slideDown']);
const CLIPS_DIR = path.join(UPLOADS_DIR, 'clips');
fs.mkdirSync(CLIPS_DIR, { recursive: true });

app.post('/technique-library', async (req, res) => {
  const { tokens, supabaseToken } = req.body || {};
  let userId = null;
  if (typeof supabaseToken === 'string') { try { userId = await verifySupabaseToken(supabaseToken); } catch {} }
  const items = [];
  for (const [roomId, room] of Object.entries(rooms)) {
    const token = tokens && typeof tokens === 'object' ? tokens[roomId] : null;
    const byToken = typeof token === 'string' && room.hostTokenHash && safeCompareHash(hashToken(token), room.hostTokenHash);
    if (!byToken && !(userId && room.hostUserId === userId)) continue;
    for (const sh of room.shapes || []) {
      if (sh?.type !== 'symbol' || !TECHNIQUE_SYMBOLS.has(sh.symbolId)) continue;
      items.push({
        roomId, shapeId: sh.id, symbolId: sh.symbolId, page: sh.page ?? 0,
        x: sh.x, y: sh.y, w: sh.w, h: sh.h,
        scoreName: room.scoreName ?? 'Untitled Score', studentTag: room.studentTag ?? '',
        pdfUrl: room.pdfUrl, lastActive: room.lastActive ?? room.createdAt ?? null,
        clipUrl: room.clips?.[sh.id] ?? null,
      });
    }
  }
  items.sort((a, b) => String(b.lastActive).localeCompare(String(a.lastActive)));
  res.json({ items });
});

// Save a short demo recording (video or audio) on one mark (host only). Body: the raw recording.
app.post('/room/:roomId/clip/:shapeId', express.raw({ type: ['video/*', 'audio/*'], limit: '40mb' }), async (req, res) => {
  const room = rooms[req.params.roomId];
  if (!room) return res.status(404).json({ error: 'Room not found' });
  if (!(await requestIsHost(room, req.get('x-host-token'), req.get('x-supabase-token')))) return res.status(403).json({ error: 'Only the host can add a demo.' });
  const shapeId = String(req.params.shapeId);
  if (!(room.shapes || []).some((s) => s.id === shapeId)) return res.status(404).json({ error: 'Mark not found' });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) return res.status(400).json({ error: 'Empty recording' });
  const ext = (req.get('content-type') || '').includes('mp4') ? 'mp4' : 'webm';
  const name = `${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(CLIPS_DIR, name), req.body);
  room.clips = room.clips || {};
  const old = room.clips[shapeId];
  if (old) { try { fs.unlinkSync(path.join(CLIPS_DIR, path.basename(old))); } catch {} }
  room.clips[shapeId] = `/uploads/clips/${name}`;
  saveRooms();
  res.json({ clipUrl: room.clips[shapeId] });
});

function removePdfIfUnused(pdf) {
  const stillUsed = Object.values(rooms).some((r) => roomPdfFile(r)?.stem === pdf.stem);
  if (stillUsed) return;
  try { fs.unlinkSync(pdf.file); } catch {}
  try { fs.rmSync(path.join(OMR_DIR, pdf.stem), { recursive: true, force: true }); } catch {}
}

// ── IMSLP routes (keep in own section for easy removal) ───────────────────
app.get('/imslp/search', async (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!imslp.checkUserSearchLimit(ip)) {
    return res.status(429).json({ error: 'rate_limited', message: 'Max 5 IMSLP searches per minute. Please wait.' });
  }
  const q = ((req.query.q || '') + '').trim().slice(0, 200);
  if (!q) return res.status(400).json({ error: 'missing_query', message: 'Query parameter q is required.' });
  try {
    const results = await imslp.searchIMSLP(q);
    res.json({ results });
  } catch (err) {
    console.error('IMSLP search error:', err.message);
    if ((err.message || '').includes('timed out')) {
      return res.status(504).json({ error: 'imslp_timeout', message: 'IMSLP did not respond in time. Try again.' });
    }
    res.status(502).json({ error: 'imslp_error', message: 'Could not reach IMSLP. It may be temporarily unavailable.' });
  }
});

app.post('/imslp/import', async (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!imslp.checkUserImportLimit(ip)) {
    return res.status(429).json({ error: 'rate_limited', message: 'Max 3 IMSLP imports per minute. Please wait.' });
  }
  const { fileUrl, pageUrl, clientId, supabaseToken, colorMode } = req.body;
  if (!fileUrl) return res.status(400).json({ error: 'missing_url', message: 'fileUrl is required.' });

  try {
    const { filename, finalUrl, size } = await imslp.importFromUrl(fileUrl, UPLOADS_DIR);
    const pdfFileUrl = `/uploads/${filename}`;

    // Extract a human-readable score name from the CDN filename
    let scoreName = 'IMSLP Score';
    try {
      const urlPath = new URL(finalUrl).pathname;
      const basename = path.basename(decodeURIComponent(urlPath), '.pdf');
      // CDN filenames look like "IMSLP22895-PMLP52387-Bruch_88a_1" — take the part after the second dash
      const parts = basename.split('-');
      if (parts.length >= 3) {
        scoreName = parts.slice(2).join(' ').replace(/_/g, ' ').trim().slice(0, 100) || 'IMSLP Score';
      } else if (basename.length > 4 && !basename.startsWith('Special')) {
        scoreName = basename.replace(/[-_]/g, ' ').trim().slice(0, 100);
      }
    } catch {}

    const roomId = uuidv4();
    const hostToken = crypto.randomBytes(32).toString('hex');

    let hostUserId = null;
    if (supabaseToken) {
      try { hostUserId = await verifySupabaseToken(supabaseToken); } catch {}
    }

    rooms[roomId] = {
      shapes: [], messages: [], pdfUrl: pdfFileUrl, scoreName,
      currentPage: 0, hostId: null, hostSockets: new Set(), raisedHands: [],
      creatorId: null,
      hostTokenHash: hashToken(hostToken),
      hostClientId: clientId ?? null,
      hostUserId,
      colorMode: cleanColorMode(colorMode),
      personColors: {},
      createdAt: new Date().toISOString(),
      lastActive: new Date().toISOString(),
      imslpSource: {
        pageUrl: pageUrl || fileUrl,
        fileUrl: finalUrl,
        importedAt: new Date().toISOString(),
      },
    };
    saveRooms();
    autoStartOmr(rooms[roomId]);
    res.json({ roomId, hostToken, pdfUrl: pdfFileUrl, scoreName, imslpPageUrl: pageUrl || fileUrl });
  } catch (err) {
    console.error('IMSLP import error:', err.code, err.message);
    const msg = err.message || 'Could not fetch file from IMSLP.';
    switch (err.code) {
      // Return the original fileUrl so the browser "Open on IMSLP" link is useful, not the intermediate redirect
      case 'IMSLP_HTML_PAGE': return res.status(422).json({ error: 'imslp_html_page', message: msg, finalUrl: fileUrl });
      case 'IS_ZIP':          return res.status(422).json({ error: 'is_zip', message: msg, finalUrl: fileUrl });
      case 'HOST_NOT_ALLOWED':
      case 'NO_HTTPS':        return res.status(400).json({ error: err.code, message: msg });
      case 'PRIVATE_IP':      return res.status(400).json({ error: err.code, message: 'URL resolves to a disallowed address.' });
      case 'NOT_FOUND':       return res.status(404).json({ error: err.code, message: msg });
      case 'FORBIDDEN':       return res.status(403).json({ error: err.code, message: msg });
      case 'TOO_LARGE':       return res.status(413).json({ error: err.code, message: msg });
      case 'BAD_CONTENT_TYPE':return res.status(415).json({ error: err.code, message: msg });
      default: return res.status(502).json({ error: 'upstream_error', message: 'Could not fetch file from IMSLP. It may require manual download.' });
    }
  }
});

// ── OMR (measure detection via Audiveris) ──────────────────────────────────
// Results are cached per PDF file in data/omr/<pdf-stem>/ so rooms sharing a PDF share them.
const omr = require('./omr');
const OMR_DIR = path.join(DATA_DIR, 'omr');
const omrJobs = {}; // pdf stem → { status: 'running' | 'error', error?, startedAt }

// Resolve a room's PDF to a local file in uploads/, or null.
function roomPdfFile(room) {
  try {
    // pdfUrl is '/uploads/<file>.pdf' (or a full URL in older rooms).
    const name = path.basename(new URL(room.pdfUrl, 'http://local').pathname);
    if (!/^[\w-]+\.pdf$/i.test(name)) return null;
    const file = path.join(UPLOADS_DIR, name);
    return fs.existsSync(file) ? { file, stem: name.replace(/\.pdf$/i, '') } : null;
  } catch { return null; }
}

function readOmrResult(stem) {
  try { return JSON.parse(fs.readFileSync(path.join(OMR_DIR, stem, 'measures.json'), 'utf8')); } catch { return null; }
}

// Public OMR state for a room (sent to clients).
// A MusicXML/MIDI file the teacher added for playback (more exact than recognition).
function importedScoreInfo(stem) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(OMR_DIR, stem, 'import.json'), 'utf8'));
    return { name: info.name, kind: info.kind };
  } catch { return null; }
}

function omrStateFor(room) {
  const pdf = roomPdfFile(room);
  const base = { highlightedMeasure: room.highlightedMeasure ?? null, imported: pdf ? importedScoreInfo(pdf.stem) : null };
  if (!pdf) return { ...base, status: 'unavailable', reason: 'PDF file not found on server' };
  const job = omrJobs[pdf.stem];
  if (job?.status === 'running') {
    // Pages finished so far can already be played and followed.
    const part = job.partial;
    return {
      ...base, status: 'running', startedAt: job.startedAt, progress: job.progress ?? null,
      ...(part ? { pages: part.pages, measureCount: part.measureCount, hasMusicXml: true, partial: true } : {}),
    };
  }
  const result = readOmrResult(pdf.stem);
  if (result) {
    return {
      ...base, status: 'done', pages: result.pages, measureCount: result.measureCount,
      confirmed: !!result.confirmed,
      hasMusicXml: ['score.xml', 'score.mxl'].some((f) => fs.existsSync(path.join(OMR_DIR, pdf.stem, f))),
    };
  }
  if (job?.status === 'error') return { ...base, status: 'error', error: job.error };
  if (!OMR_ENABLED) return { ...base, status: 'unavailable', reason: 'Measure detection is only available in the local version.' };
  if (!omr.homrAvailable() && !omr.audiverisAvailable()) return { ...base, status: 'unavailable', reason: 'No music recognition is installed on the server' };
  return { ...base, status: 'none' };
}

// Send the current OMR state to every room that uses this PDF.
function broadcastOmrState(stem) {
  for (const [rid, room] of Object.entries(rooms)) {
    if (roomPdfFile(room)?.stem === stem) io.to(rid).emit('omr-state', omrStateFor(room));
  }
}

// Recognition is heavy (Java, ~30–60 s per page), so scores are recognized one at a time.
// Waiting scores already show as "running" in the room.
const omrQueue = [];
let omrBusy = false;
function startOmrJob(pdf) {
  if (omrJobs[pdf.stem]?.status === 'running') return;
  omrJobs[pdf.stem] = { status: 'running', startedAt: Date.now() };
  broadcastOmrState(pdf.stem);
  omrQueue.push(pdf);
  pumpOmrQueue();
}
async function pumpOmrQueue() {
  if (omrBusy) return;
  const pdf = omrQueue.shift();
  if (!pdf) return;
  omrBusy = true;
  try { await runOmrJob(pdf); } finally { omrBusy = false; pumpOmrQueue(); }
}
// New scores are recognized right away in the background, so playback and "Follow me" are
// usually ready by the time the lesson starts.
function autoStartOmr(room) {
  const pdf = room && roomPdfFile(room);
  if (!pdf || !OMR_ENABLED || !(omr.homrAvailable() || omr.audiverisAvailable())) return;
  if (fs.existsSync(path.join(OMR_DIR, pdf.stem, 'measures.json'))) return; // already done
  startOmrJob(pdf);
}

// Same PDF recognized before (e.g. the same score in another room): reuse that result at once.
// Results are indexed by the file's content hash in data/omr/_by-hash/<sha256> (holds the stem).
const RESULT_FILES = ['measures.json', 'score.mxl', 'score.xml'];
// The prefix changes when recognition gets better, so uploading a PDF again reads it afresh.
const OMR_RESULT_VERSION = 'v4-';
function pdfHash(file) { return OMR_RESULT_VERSION + crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function reuseEarlierResult(pdf, outDir, hash) {
  try {
    const idx = path.join(OMR_DIR, '_by-hash', hash);
    if (!fs.existsSync(idx)) return false;
    const from = path.join(OMR_DIR, path.basename(fs.readFileSync(idx, 'utf8').trim()));
    if (from === outDir || !fs.existsSync(path.join(from, 'measures.json'))) return false;
    fs.mkdirSync(outDir, { recursive: true });
    for (const f of RESULT_FILES) if (fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(outDir, f));
    return true;
  } catch { return false; }
}
function rememberResult(pdf, hash) {
  try {
    fs.mkdirSync(path.join(OMR_DIR, '_by-hash'), { recursive: true });
    fs.writeFileSync(path.join(OMR_DIR, '_by-hash', hash), pdf.stem);
  } catch {}
}

async function runOmrJob(pdf) {
  if (omrJobs[pdf.stem]) omrJobs[pdf.stem].startedAt = Date.now();
  const outDir = path.join(OMR_DIR, pdf.stem);
  const workDir = path.join(outDir, 'work');
  let hash = null;
  try { hash = pdfHash(pdf.file); } catch {}
  if (hash && reuseEarlierResult(pdf, outDir, hash)) {
    delete omrJobs[pdf.stem];
    console.log(`OMR ${pdf.stem}: same PDF as an earlier score, result reused`);
    broadcastOmrState(pdf.stem);
    return;
  }
  // AI recognition first (faster, better rhythm); Audiveris if it is missing or fails.
  if (omr.homrAvailable()) {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
      const t0 = Date.now();
      const result = await omr.runHomr(pdf.file, workDir, {
        onProgress: (p) => { if (omrJobs[pdf.stem]) { omrJobs[pdf.stem].progress = p; broadcastOmrState(pdf.stem); } },
        onPartial: (part) => {
          const job = omrJobs[pdf.stem];
          if (job?.status === 'running' && part.measureCount !== job.partial?.measureCount) {
            job.partial = part;
            broadcastOmrState(pdf.stem);
          }
        },
      });
      fs.writeFileSync(path.join(outDir, 'score.xml'), result.xml);
      fs.rmSync(path.join(outDir, 'score.mxl'), { force: true }); // an older Audiveris result
      fs.writeFileSync(path.join(outDir, 'measures.json'), JSON.stringify({ pages: result.pages, measureCount: result.measureCount, engine: 'homr' }));
      fs.rmSync(workDir, { recursive: true, force: true });
      delete omrJobs[pdf.stem];
      console.log(`OMR (homr) took ${Math.round((Date.now() - t0) / 1000)} s for ${pdf.stem}: ${result.measureCount} measures`);
      if (hash) rememberResult(pdf, hash);
      broadcastOmrState(pdf.stem);
      return;
    } catch (err) {
      console.error(`OMR (homr) failed for ${pdf.stem}, trying Audiveris:`, err.message, err.stderr?.slice(-400) || '');
      if (omrJobs[pdf.stem]) delete omrJobs[pdf.stem].partial;
    }
  }
  if (!omr.audiverisAvailable()) {
    omrJobs[pdf.stem] = { status: 'error', error: 'Measure detection failed. This score may be hard to read automatically.' };
    broadcastOmrState(pdf.stem);
    return;
  }
  try {
    fs.rmSync(workDir, { recursive: true, force: true });
    const t0 = Date.now();
    const pageResults = new Map();
    const { omrPath, mxlPaths } = await omr.runAudiverisFast(pdf.file, workDir, {
      onProgress: (p) => { omrJobs[pdf.stem].progress = p; broadcastOmrState(pdf.stem); },
      onPageDone: async (k, pageOmr, pageMxls) => {
        pageResults.set(k, { omrPath: pageOmr, mxlPaths: pageMxls });
        const part = await omr.partialResult(pageResults);
        const job = omrJobs[pdf.stem];
        if (part && job?.status === 'running' && part.measureCount !== job.partial?.measureCount) {
          job.partial = part;
          console.log(`OMR ${pdf.stem}: first ${part.pages.length} page(s) ready after ${Math.round((Date.now() - t0) / 1000)} s`);
          broadcastOmrState(pdf.stem);
        }
      },
    });
    const result = await omr.extractMeasures(omrPath);
    if (mxlPaths.length) {
      fs.copyFileSync(mxlPaths[0], path.join(outDir, 'score.mxl'));
      // All movements joined, for playback and score following.
      const xmls = [];
      for (const f of mxlPaths) xmls.push(await omr.readMusicXml(f));
      fs.writeFileSync(path.join(outDir, 'score.xml'), omr.mergeMovements(xmls));
    }
    console.log(`OMR took ${Math.round((Date.now() - t0) / 1000)} s for ${pdf.stem}`);
    fs.writeFileSync(path.join(outDir, 'measures.json'), JSON.stringify(result));
    fs.rmSync(workDir, { recursive: true, force: true });
    delete omrJobs[pdf.stem];
    console.log(`OMR done for ${pdf.stem}: ${result.measureCount} measures`);
    if (hash) rememberResult(pdf, hash);
  } catch (err) {
    console.error(`OMR failed for ${pdf.stem}:`, err.message, err.stderr?.slice(-500) || '');
    omrJobs[pdf.stem] = { status: 'error', error: 'Measure detection failed. This score may be hard to read automatically.' };
  }
  broadcastOmrState(pdf.stem);
}

app.get('/omr/:roomId/musicxml', (req, res) => {
  const room = rooms[req.params.roomId];
  const pdf = room && roomPdfFile(room);
  const dir = pdf && path.join(OMR_DIR, pdf.stem);
  const xmlFile = dir && path.join(dir, 'score.xml'), mxlFile = dir && path.join(dir, 'score.mxl');
  if (!room) return res.status(404).json({ error: 'Room not found' });
  const name = (room.scoreName || 'score').replace(/[^\w\- ]+/g, '').trim() || 'score';
  if (xmlFile && fs.existsSync(xmlFile)) return res.download(xmlFile, `${name}.musicxml`);
  if (!mxlFile || !fs.existsSync(mxlFile)) return res.status(404).json({ error: 'No MusicXML available' });
  res.download(mxlFile, `${name}.mxl`);
});

// The recognized score as plain MusicXML text, for playback and score following in the browser.
const scoreXmlCache = new Map(); // stem -> { mtime, xml }
app.get('/omr/:roomId/score-xml', async (req, res) => {
  const room = rooms[req.params.roomId];
  const pdf = room && roomPdfFile(room);
  // Still recognizing: the pages finished so far.
  const partial = pdf && omrJobs[pdf.stem]?.status === 'running' && omrJobs[pdf.stem].partial;
  if (partial) return res.type('application/xml').send(partial.xml);
  const dir = pdf && path.join(OMR_DIR, pdf.stem);
  // score.xml = all movements joined (newer results); score.mxl = first movement only (older results)
  const joined = dir && path.join(dir, 'score.xml');
  const file = dir && (fs.existsSync(joined) ? joined : path.join(dir, 'score.mxl'));
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'No recognized score yet' });
  try {
    const mtime = fs.statSync(file).mtimeMs;
    let hit = scoreXmlCache.get(pdf.stem);
    if (!hit || hit.mtime !== mtime) {
      hit = { mtime, xml: file.endsWith('.xml') ? fs.readFileSync(file, 'utf8') : await omr.readMusicXml(file) };
      scoreXmlCache.set(pdf.stem, hit);
    }
    res.type('application/xml').send(hit.xml);
  } catch (err) {
    res.status(500).json({ error: 'Could not read the recognized score' });
  }
});

// ── Teacher-confirmed bars (Phase 4: recognition suggests, a person confirms) ──
// Body: { hostToken | supabaseToken, pages: [{ page, measures: [{ x, y, w, h }] }] }
// Bars are renumbered in reading order (page, then line, then left to right).
app.post('/omr/:roomId/measures', async (req, res) => {
  const room = rooms[req.params.roomId];
  const pdf = room && roomPdfFile(room);
  if (!pdf) return res.status(404).json({ error: 'Room not found' });
  const { hostToken, supabaseToken, pages } = req.body || {};
  if (!(await requestIsHost(room, hostToken, supabaseToken))) return res.status(403).json({ error: 'Only the host can confirm bars.' });
  if (omrJobs[pdf.stem]?.status === 'running') return res.status(409).json({ error: 'Recognition is still running.' });
  const old = readOmrResult(pdf.stem);
  if (!old) return res.status(409).json({ error: 'There are no bars to confirm yet.' });
  if (!Array.isArray(pages) || pages.length > 2000) return res.status(400).json({ error: 'Bad bar data' });
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);
  const clean = [];
  let n = 0;
  for (const pg of [...pages].sort((a, b) => a.page - b.page)) {
    if (!Number.isInteger(pg?.page) || pg.page < 0 || !Array.isArray(pg.measures)) return res.status(400).json({ error: 'Bad bar data' });
    const ms = [];
    for (const m of pg.measures) {
      const x = num(m?.x), y = num(m?.y), w = num(m?.w), h = num(m?.h);
      if (x == null || y == null || !(w > 0.002) || !(h > 0.002)) return res.status(400).json({ error: 'Bad bar data' });
      ms.push({ x, y, w, h });
    }
    // reading order: lines top to bottom (boxes on the same line share about the same top), left to right
    ms.sort((a, b) => (Math.abs(a.y - b.y) < Math.min(a.h, b.h) * 0.5 ? a.x - b.x : a.y - b.y));
    const oldPage = old.pages.find((op) => op.page === pg.page);
    clean.push({ page: pg.page, ...(oldPage?.staffHeight ? { staffHeight: oldPage.staffHeight } : {}), measures: ms.map((m) => ({ n: ++n, ...m })) });
  }
  const result = { pages: clean, measureCount: n, confirmed: true, confirmedAt: new Date().toISOString() };
  const file = path.join(OMR_DIR, pdf.stem, 'measures.json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(result));
  fs.renameSync(`${file}.tmp`, file);
  broadcastOmrState(pdf.stem);
  res.json({ ok: true, measureCount: n });
});

// ── Imported MusicXML / MIDI (Phase 2: accompaniment and demo playback) ───────
const importUpload = multer({ defParamCharset: 'utf8', storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
app.post('/omr/:roomId/import', (req, res, next) => {
  importUpload.single('score')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'This file is larger than 10 MB.' });
    return res.status(400).json({ error: 'Upload failed.' });
  });
}, async (req, res) => {
  const room = rooms[req.params.roomId];
  const pdf = room && roomPdfFile(room);
  if (!pdf) return res.status(404).json({ error: 'Room not found' });
  const { hostToken, supabaseToken } = req.body || {};
  if (!(await requestIsHost(room, hostToken, supabaseToken))) return res.status(403).json({ error: 'Only the host can add a score file.' });
  const f = req.file;
  if (!f) return res.status(400).json({ error: 'No file uploaded' });
  const name = String(f.originalname || 'score').slice(0, 120);
  const dir = path.join(OMR_DIR, pdf.stem);
  fs.mkdirSync(dir, { recursive: true });
  try {
    let kind, out;
    const head = f.buffer.subarray(0, 4).toString('latin1');
    if (head === 'MThd') {
      kind = 'midi'; out = 'import.mid';
      fs.writeFileSync(path.join(dir, out), f.buffer);
    } else {
      // .mxl is a zip (starts with PK); .musicxml/.xml is plain text
      let xml;
      if (head.startsWith('PK')) {
        const tmp = path.join(dir, `upload-${Date.now()}.mxl`);
        fs.writeFileSync(tmp, f.buffer);
        try { xml = await omr.readMusicXml(tmp); } finally { fs.rmSync(tmp, { force: true }); }
      } else {
        xml = f.buffer.toString('utf8');
      }
      if (/<score-timewise[\s>]/.test(xml)) return res.status(400).json({ error: 'This MusicXML layout (timewise) is not supported. Export it as "partwise" MusicXML.' });
      if (!/<score-partwise[\s>]/.test(xml)) return res.status(400).json({ error: 'This is not a MusicXML or MIDI file.' });
      kind = 'musicxml'; out = 'import.xml';
      fs.writeFileSync(path.join(dir, out), xml);
    }
    for (const old of ['import.mid', 'import.xml']) if (old !== out) fs.rmSync(path.join(dir, old), { force: true });
    fs.writeFileSync(path.join(dir, 'import.json'), JSON.stringify({ name, kind, file: out, addedAt: new Date().toISOString() }));
    broadcastOmrState(pdf.stem);
    res.json({ ok: true, name, kind });
  } catch (err) {
    console.error('Import failed:', err.message);
    res.status(400).json({ error: 'Could not read this file.' });
  }
});
app.get('/omr/:roomId/import', (req, res) => {
  const room = rooms[req.params.roomId];
  const pdf = room && roomPdfFile(room);
  const info = pdf && (() => { try { return JSON.parse(fs.readFileSync(path.join(OMR_DIR, pdf.stem, 'import.json'), 'utf8')); } catch { return null; } })();
  if (!info) return res.status(404).json({ error: 'No imported score' });
  res.type(info.kind === 'midi' ? 'audio/midi' : 'application/xml');
  res.sendFile(path.join(OMR_DIR, pdf.stem, info.file));
});
app.post('/omr/:roomId/import/remove', async (req, res) => {
  const room = rooms[req.params.roomId];
  const pdf = room && roomPdfFile(room);
  if (!pdf) return res.status(404).json({ error: 'Room not found' });
  const { hostToken, supabaseToken } = req.body || {};
  if (!(await requestIsHost(room, hostToken, supabaseToken))) return res.status(403).json({ error: 'Only the host can remove the score file.' });
  for (const f of ['import.json', 'import.mid', 'import.xml']) fs.rmSync(path.join(OMR_DIR, pdf.stem, f), { force: true });
  broadcastOmrState(pdf.stem);
  res.json({ ok: true });
});

// ── AI teaching marks ──────────────────────────────────────────────────────
const ai = require('./ai');
const aiLastCall = new Map(); // roomId -> time of the last request (one per 30 s per room)
app.get('/ai/status', (req, res) => res.json({ available: ai.aiAvailable() }));
app.post('/omr/:roomId/ai-marks', async (req, res) => {
  const roomId = req.params.roomId;
  const room = rooms[roomId];
  if (!room) return res.status(404).json({ error: 'Room not found' });
  const { hostToken, supabaseToken, instrument, lang } = req.body || {};
  // Only the teacher may ask: each request costs money on the API account.
  if (!(await requestIsHost(room, hostToken, supabaseToken))) return res.status(403).json({ error: 'Only the host can ask the AI.' });
  if (!ai.aiAvailable()) return res.status(503).json({ error: 'ai_not_configured', message: 'AI is not set up on this server yet.' });
  const pdf = roomPdfFile(room);
  const dir = pdf && path.join(OMR_DIR, pdf.stem);
  const joined = dir && path.join(dir, 'score.xml');
  const file = dir && (fs.existsSync(joined) ? joined : path.join(dir, 'score.mxl'));
  if (!file || !fs.existsSync(file)) return res.status(409).json({ error: 'no_score', message: 'The score has not been recognized yet.' });
  const last = aiLastCall.get(roomId) || 0;
  if (Date.now() - last < 30_000) return res.status(429).json({ error: 'rate_limited', message: 'Please wait a moment before asking again.' });
  aiLastCall.set(roomId, Date.now());
  try {
    const xml = file.endsWith('.xml') ? fs.readFileSync(file, 'utf8') : await omr.readMusicXml(file);
    const marks = await ai.suggestMarks(xml, {
      instrument: typeof instrument === 'string' ? instrument.slice(0, 20) : undefined,
      lang: lang === 'zh' ? 'zh' : 'en',
      scoreName: room.scoreName,
    });
    res.json({ marks });
  } catch (err) {
    console.error('AI marks error:', err.code || '', err.status || '', err.message);
    res.status(502).json({ error: err.code || 'ai_error', message: 'The AI could not make suggestions right now. Try again in a minute.' });
  }
});

function emitMemberCount(roomId) {
  const room = rooms[roomId];
  if (!room || !room.hostSockets || room.hostSockets.size === 0) return;
  const ids = [...(io.sockets.adapter.rooms.get(roomId) ?? [])];
  const count = ids.length;
  // Who is in the room (names only), for the host's people list
  const members = ids.map((sid) => ({ id: sid, name: socketNames[sid] || 'Guest', host: room.hostSockets.has(sid), coHost: !!io.sockets.sockets.get(sid)?.data?.coHost, following: !!io.sockets.sockets.get(sid)?.data?.following, hand: (room.raisedHands || []).includes(sid) }));
  for (const hSid of room.hostSockets) {
    if (io.sockets.sockets.get(hSid)) {
      io.to(hSid).emit('room-members-count', count);
      io.to(hSid).emit('room-members', members);
    }
  }
}

// ── Socket.IO ──────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  let currentRoom = null;
  // Security guard for every event:
  // 1. An event about a room only counts in the room this socket joined. Host rights belong to
  //    one room, so without this a host of room A could edit, clear or steer room B.
  // 2. A simple flood limit per connection (a misbehaving client cannot swamp the server).
  let evCount = 0, evWindow = Date.now();
  socket.use(([event, payload], next) => {
    const now = Date.now();
    if (now - evWindow > 1000) { evWindow = now; evCount = 0; }
    if (++evCount > 200) return; // over 200 events a second: drop
    if (event === 'join-room') return next();
    const rid = typeof payload === 'string' ? payload : (payload && typeof payload === 'object' ? payload.roomId : undefined);
    if (rid !== undefined && rid !== currentRoom) return; // not the room this person is in
    next();
  });
  // Host status lives on socket.data so another host can give or take it (co-host, transfer).
  // socket.data.owner = joined with the room's host credentials (only owners can share or hand over).
  let clientIdForSocket = '';  // stable clientId for this socket session

  // Clock check: clients compare their clock with the server's so synced playback can take the
  // network delay into account (the reply carries the server time in ms).
  socket.on('clock', (cb) => { if (typeof cb === 'function') cb(Date.now()); });

  socket.on('join-room', async (data) => {
    const roomId = typeof data === 'string' ? data : data?.roomId;
    const rawNick = typeof data === 'object' && data ? (data.nickname ?? '') : '';
    const clientId = typeof data === 'object' && data ? (data.clientId ?? null) : null;
    const hostToken = typeof data === 'object' && data ? (data.hostToken ?? null) : null;
    const supabaseToken = typeof data === 'object' && data ? (data.supabaseToken ?? null) : null;

    if (!roomId) return;
    socket.join(roomId);
    currentRoom = roomId;
    const room = rooms[roomId];
    if (!room) return;

    clientIdForSocket = clientId || socket.id; // fallback for legacy clients
    socketClientId[socket.id] = clientIdForSocket;
    socket.data.isHost = false;
    if (!room.hostSockets) room.hostSockets = new Set(); // defensive init

    // === Host credential verification ===
    if (room.hostTokenHash) {
      // Room already has credentials — check in order: hostToken → Supabase token
      if (hostToken && safeCompareHash(hashToken(hostToken), room.hostTokenHash)) {
        socket.data.isHost = true;
      } else if (supabaseToken && room.hostUserId) {
        try {
          const userId = await verifySupabaseToken(supabaseToken);
          if (userId && userId === room.hostUserId) socket.data.isHost = true;
        } catch {}
      }
    } else {
      // Legacy room (no credentials yet).
      // Synchronous check — atomic in the Node.js single-threaded event loop.
      const anyHostConnected =
        room.hostSockets.size > 0 &&
        [...room.hostSockets].some((sid) => io.sockets.sockets.get(sid));

      if (!anyHostConnected) {
        socket.data.isHost = true;
        room.hostClientId = clientIdForSocket;
        const newToken = crypto.randomBytes(32).toString('hex');
        room.hostTokenHash = hashToken(newToken);
        // Return the token only to this socket — never broadcast
        socket.emit('host-claimed', { hostToken: newToken });
        if (supabaseToken) {
          verifySupabaseToken(supabaseToken)
            .then((userId) => { if (userId) { room.hostUserId = userId; saveRooms(); } })
            .catch(() => {});
        }
      }
    }

    socket.data.owner = socket.data.isHost;
    socket.data.coHost = false;
    if (socket.data.isHost) {
      room.hostSockets.add(socket.id);
      room.hostId = socket.id;
      saveRooms();
    }

    // Assign and deduplicate nickname
    let nick = sanitizeNickname(rawNick) || 'Guest';
    nick = deduplicateNickname(nick, roomId, clientIdForSocket);
    socketNames[socket.id] = nick;

    socket.emit('nickname-assigned', { nickname: nick });

    // Dual-keyed nickname map: both socketId and clientId → name so
    // annotation-layer consumers (by clientId) and raised-hand panel (by socketId) work without changes.
    const nickMap = {};
    for (const sid of io.sockets.adapter.rooms.get(roomId) || []) {
      if (socketNames[sid]) {
        nickMap[sid] = socketNames[sid];
        if (socketClientId[sid]) nickMap[socketClientId[sid]] = socketNames[sid];
      }
    }
    socket.emit('nickname-map', nickMap);

    socket.to(roomId).emit('member-joined', {
      socketId: socket.id,
      clientId: clientIdForSocket,
      nickname: nick,
    });

    socket.emit('load-shapes', room.shapes);
    socket.emit('chat-history', room.messages || []);
    socket.emit('room-info', {
      isHost: socket.data.isHost,
      raisedHands: room.raisedHands,
      currentPage: room.currentPage ?? 0,
      lead: !!room.lead,
    });
    // A room whose score hasn't been read yet (e.g. after a server restart): start when the teacher comes in
    if (socket.data.isHost && !omrJobs[roomPdfFile(room)?.stem ?? '']) autoStartOmr(room);
    socket.emit('omr-state', omrStateFor(room));
    room.lastActive = new Date().toISOString();
    socket.emit('play-order', { order: room.playOrder ?? null });
    // Remember names by clientId so the color list still shows people who have left.
    if (!room.personNames) room.personNames = {};
    const nameChanged = room.personNames[clientIdForSocket] !== nick;
    room.personNames[clientIdForSocket] = nick;
    if (ensurePersonColor(room, clientIdForSocket, socket.data.isHost) || (nameChanged && room.colorMode && room.colorMode !== 'free')) {
      saveRooms();
      io.to(roomId).emit('person-colors', personColorsPayload(room));
    } else {
      socket.emit('person-colors', personColorsPayload(room));
    }
    emitMemberCount(roomId);
  });

  // Change one person's color: the host may change anyone's; in 'self' mode people may change their own.
  socket.on('set-person-color', ({ roomId, clientId, color }) => {
    const room = rooms[roomId];
    if (!room || currentRoom !== roomId || !isHexColor(color) || typeof clientId !== 'string') return;
    if (!room.colorMode || room.colorMode === 'free') return;
    const allowed = socket.data.isHost || (room.colorMode === 'self' && clientId === clientIdForSocket);
    if (!allowed || !room.personColors || !(clientId in room.personColors)) return;
    room.personColors[clientId] = color.toLowerCase();
    saveRooms();
    io.to(roomId).emit('person-colors', personColorsPayload(room));
  });

  // Host rearranged the score (reordered / removed pages, added pages from other PDFs).
  // pageMap[oldPage] = new page index, or -1 if that page was removed. Annotations move with their pages.
  socket.on('replace-score', ({ roomId, pdfUrl, pageMap, pageCount }) => {
    const room = rooms[roomId];
    if (!room || currentRoom !== roomId || !socket.data.isHost) return;
    if (typeof pdfUrl !== 'string' || !/^\/uploads\/[\w-]+\.pdf$/i.test(pdfUrl)
        || !fs.existsSync(path.join(UPLOADS_DIR, path.basename(pdfUrl)))) return;
    if (!Array.isArray(pageMap) || !pageMap.every((n) => Number.isInteger(n) && n >= -1 && n < 100000)) return;
    const oldPdf = roomPdfFile(room);
    room.shapes = room.shapes
      .filter((sh) => Number.isInteger(sh.page) && pageMap[sh.page] !== undefined && pageMap[sh.page] >= 0)
      .map((sh) => ({ ...sh, page: pageMap[sh.page] }));
    room.pdfUrl = pdfUrl;
    room.currentPage = 0;
    room.highlightedMeasure = null;
    room.playOrder = null; // page numbers changed, so an old play order no longer fits
    if (Number.isInteger(pageCount)) room.pageCount = pageCount;
    room.lastActive = new Date().toISOString();
    saveRooms();
    io.to(roomId).emit('score-replaced', { pdfUrl, shapes: room.shapes });
    autoStartOmr(room);
    io.to(roomId).emit('play-order', { order: null });
    io.to(roomId).emit('omr-state', omrStateFor(room));
    if (oldPdf) removePdfIfUnused(oldPdf);
  });

  // Page play order for repeats (e.g. [0,1,2,1,2,3]); null turns it off. Host only.
  socket.on('set-play-order', ({ roomId, order }) => {
    const room = rooms[roomId];
    if (!room || currentRoom !== roomId || !socket.data.isHost) return;
    if (order !== null && !(Array.isArray(order) && order.length > 0 && order.length <= 500
        && order.every((n) => Number.isInteger(n) && n >= 0 && n < 100000))) return;
    room.playOrder = order;
    saveRooms();
    io.to(roomId).emit('play-order', { order });
  });

  // The host can switch the mode later (e.g. forgot to turn it on when creating the room).
  socket.on('set-color-mode', ({ roomId, mode }) => {
    const room = rooms[roomId];
    if (!room || currentRoom !== roomId || !socket.data.isHost || !COLOR_MODES.includes(mode)) return;
    room.colorMode = mode;
    if (mode !== 'free') {
      if (!room.personColors) room.personColors = {};
      // Give a color to everyone in the room now, and to everyone who already drew.
      if (room.hostClientId) ensurePersonColor(room, room.hostClientId, true);
      for (const sid of io.sockets.adapter.rooms.get(roomId) || []) ensurePersonColor(room, socketClientId[sid], false);
      for (const sh of room.shapes) ensurePersonColor(room, sh.ownerId, false);
    }
    saveRooms();
    io.to(roomId).emit('person-colors', personColorsPayload(room));
  });

  // OMR: only the host may start measure detection (slow, CPU-heavy).
  socket.on('omr-detect', (roomId) => {
    const room = rooms[roomId];
    if (!room || !socket.data.isHost) return;
    const pdf = roomPdfFile(room);
    if (!pdf || !OMR_ENABLED || !(omr.homrAvailable() || omr.audiverisAvailable())) return socket.emit('omr-state', omrStateFor(room));
    startOmrJob(pdf);
  });

  // Shared bar highlight: anyone in the room may set or clear it (n = measure number or null).
  socket.on('measure-highlight', ({ roomId, n }) => {
    const room = rooms[roomId];
    if (!room) return;
    if (n !== null && !(Number.isInteger(n) && n > 0 && n < 100000)) return;
    room.highlightedMeasure = n;
    socket.to(roomId).emit('measure-highlight', { n });
  });

  // Host "jump to measure" — everyone scrolls to that bar.
  socket.on('measure-jump', ({ roomId, n }) => {
    if (!rooms[roomId] || !socket.data.isHost) return;
    if (!(Number.isInteger(n) && n > 0 && n < 100000)) return;
    socket.to(roomId).emit('measure-jump', { n });
  });

  socket.on('rename', ({ roomId, nickname: rawNick }) => {
    const room = rooms[roomId];
    if (!room) return;
    let nick = sanitizeNickname(rawNick) || socketNames[socket.id] || 'Guest';
    nick = deduplicateNickname(nick, roomId, clientIdForSocket);
    socketNames[socket.id] = nick;
    socket.emit('nickname-assigned', { nickname: nick });
    socket.to(roomId).emit('name-changed', { socketId: socket.id, clientId: clientIdForSocket, nickname: nick });
    if (!room.personNames) room.personNames = {};
    room.personNames[clientIdForSocket] = nick;
    saveRooms();
    emitMemberCount(roomId);   // the host's people list shows the new name
    if (room.colorMode && room.colorMode !== 'free') io.to(roomId).emit('person-colors', personColorsPayload(room));
  });

  socket.on('new-shape', ({ roomId, shape }) => {
    const room = rooms[roomId];
    // Only sockets that joined this room may draw in it.
    if (!room || currentRoom !== roomId) return;
    if (!shape || typeof shape !== 'object' || typeof shape.id !== 'string' || !shape.id) return;
    if (typeof shape.page !== 'number' || !isValidChanges(shape) || !shapeSizeOk(shape)) return;
    if (shape.id.length > 64 || room.shapes.length >= MAX_SHAPES_PER_ROOM) return;
    if (room.shapes.some((s) => s.id === shape.id)) return; // ignore duplicates
    // Students always own what they create. The host may keep another owner, because the
    // eraser and undo/redo re-create pieces of other people's strokes on their layers.
    const saved = socket.data.isHost && typeof shape.ownerId === 'string' && shape.ownerId
      ? shape
      : { ...shape, ownerId: clientIdForSocket };
    room.shapes.push(saved);
    room.lastActive = new Date().toISOString();
    saveRooms();
    socket.to(roomId).emit('new-shape', saved);
  });

  socket.on('delete-shape', ({ roomId, id }) => {
    const room = rooms[roomId];
    if (!room) return;
    const shape = room.shapes.find((s) => s.id === id);
    if (shape) {
      const isOwner = shape.ownerId === clientIdForSocket;
      if (!socket.data.isHost && !isOwner) return;
      room.shapes = room.shapes.filter((s) => s.id !== id);
      saveRooms();
    }
    socket.to(roomId).emit('delete-shape', id);
  });

  socket.on('undo', ({ roomId, id }) => {
    const room = rooms[roomId];
    if (!room) return;
    const shape = room.shapes.find((s) => s.id === id);
    if (shape) {
      const isOwner = shape.ownerId === clientIdForSocket;
      if (!socket.data.isHost && !isOwner) return;
      room.shapes = room.shapes.filter((s) => s.id !== id);
      saveRooms();
    }
    socket.to(roomId).emit('undo', id);
  });

  // Clear: the host clears everything; anyone else only clears their own annotations.
  socket.on('clear', (roomId) => {
    const room = rooms[roomId];
    if (!room || currentRoom !== roomId) return;
    if (socket.data.isHost) {
      room.shapes = [];
      saveRooms();
      socket.to(roomId).emit('clear');
      return;
    }
    const mine = room.shapes.filter((s) => s.ownerId === clientIdForSocket);
    if (!mine.length) return;
    room.shapes = room.shapes.filter((s) => s.ownerId !== clientIdForSocket);
    saveRooms();
    for (const s of mine) socket.to(roomId).emit('delete-shape', s.id);
  });

  socket.on('update-shape', ({ roomId, id, changes }) => {
    const room = rooms[roomId];
    if (!room) return;
    if (!isValidChanges(changes) || !shapeSizeOk(changes)) return;
    const shape = room.shapes.find((s) => s.id === id);
    if (!shape) return;
    const isOwner = shape.ownerId === clientIdForSocket;
    if (!socket.data.isHost && !isOwner) return;
    // A mark's identity and owner cannot be changed by an edit (no taking over someone else's marks).
    const { id: _i, ownerId: _o, ...safe } = changes;
    changes = safe;
    room.shapes = room.shapes.map((s) => (s.id === id ? { ...s, ...changes } : s));
    saveRooms();
    socket.to(roomId).emit('update-shape', { id, changes });
  });

  socket.on('change-page', ({ roomId, page }) => {
    const room = rooms[roomId];
    if (!room || !socket.data.isHost) return;
    room.currentPage = page;
    saveRooms();
    socket.to(roomId).emit('page-changed', page);
  });

  socket.on('scroll-sync', ({ roomId, ratio }) => {
    if (!rooms[roomId] || !socket.data.isHost) return;
    socket.to(roomId).emit('scroll-sync', ratio);
  });

  socket.on('metronome-update', ({ roomId, state }) => {
    if (!rooms[roomId] || !socket.data.isHost) return;
    socket.to(roomId).emit('metronome-update', state);
  });

  // Laser pointer — no storage, pure relay
  socket.on('laser-move', ({ roomId, x, y, page }) => {
    socket.to(roomId).emit('laser-move', { socketId: socket.id, x, y, page });
  });
  socket.on('laser-stop', (roomId) => {
    socket.to(roomId).emit('laser-stop', { socketId: socket.id });
  });

  // Raise / lower hand
  socket.on('raise-hand', (roomId) => {
    const room = rooms[roomId];
    if (!room) return;
    if (!room.raisedHands.includes(socket.id)) room.raisedHands.push(socket.id);
    io.to(roomId).emit('raise-hand', { socketId: socket.id, nickname: socketNames[socket.id] || 'Guest' });
    emitMemberCount(roomId);
  });
  socket.on('lower-hand', (roomId) => {
    const room = rooms[roomId];
    if (!room) return;
    room.raisedHands = room.raisedHands.filter((id) => id !== socket.id);
    io.to(roomId).emit('lower-hand', { socketId: socket.id });
    emitMemberCount(roomId);
  });
  // Host dismisses a specific participant's raised hand
  socket.on('dismiss-hand', ({ roomId, socketId: targetId }) => {
    const room = rooms[roomId];
    if (!room || !socket.data.isHost) return;
    room.raisedHands = room.raisedHands.filter((id) => id !== targetId);
    io.to(roomId).emit('lower-hand', { socketId: targetId });
  });

  // Pitch detection — pure relay, never stored
  socket.on('pitch-update', ({ roomId, senderName, note, cents, freq, midi, timestamp }) => {
    if (!rooms[roomId]) return;
    if (typeof freq !== 'number' || typeof cents !== 'number') return;
    socket.to(roomId).emit('pitch-update', {
      senderId: socket.id,
      senderName: (senderName || 'Guest').slice(0, 64),
      note: String(note || '').slice(0, 8),
      cents: Math.round(Number(cents)),
      freq: Math.round(Number(freq) * 100) / 100,
      midi: typeof midi === 'number' ? midi : 0,
      timestamp: typeof timestamp === 'number' ? timestamp : Date.now(),
    });
  });

  socket.on('bookmark-add', ({ roomId, page }) => {
    if (!rooms[roomId] || typeof page !== 'number') return;
    socket.to(roomId).emit('bookmark-add', { page });
  });
  socket.on('bookmark-remove', ({ roomId, page }) => {
    if (!rooms[roomId] || typeof page !== 'number') return;
    socket.to(roomId).emit('bookmark-remove', { page });
  });

  // Synced playback: the host's player state goes to everyone else in the room (they choose to follow)
  socket.on('playback-sync', (msg) => {
    if (!socket.data.isHost || !msg || typeof msg !== 'object') return;
    const roomId = String(msg.roomId || '');
    if (!rooms[roomId] || currentRoom !== roomId) return;
    const t = Number(msg.t), tempo = Number(msg.tempo);
    if (!Number.isFinite(t) || !Number.isFinite(tempo)) return;
    // at = when the teacher read the position, in server time (ms); fall back to now
    const at = Number(msg.at), now = Date.now();
    const sent = Number.isFinite(at) && Math.abs(now - at) < 5000 ? at : now;
    socket.to(roomId).emit('playback-sync', { playing: !!msg.playing, t, tempo, on: msg.on !== false, at: sent });
  });

  socket.on('chat-message', ({ roomId, text, senderName }) => {
    const room = rooms[roomId];
    if (!room || typeof text !== 'string') return;
    const trimmed = text.trim().slice(0, 500);
    if (!trimmed) return;
    const message = {
      id: uuidv4(),
      senderId: socket.id,
      senderName: (socketNames[socket.id] || (senderName || 'Guest').trim() || 'Guest').slice(0, 64),
      text: trimmed,
      timestamp: new Date().toISOString(),
      isHost: socket.data.isHost,
    };
    if (!room.messages) room.messages = [];
    room.messages.push(message);
    if (room.messages.length > 500) room.messages.shift();
    saveRooms(); // chat is kept with the room (and its score), also across server restarts
    io.to(roomId).emit('chat-message', message);
  });

  // ── Sharing and handing over the host role ──
  function targetIn(roomId, targetId) {
    const t = io.sockets.sockets.get(targetId);
    return t && t.id !== socket.id && t.rooms.has(roomId) ? t : null;
  }
  // Temporary: make someone a co-host for this lesson (ends when they leave or are removed).
  socket.on('set-cohost', ({ roomId, targetId, on }) => {
    const room = rooms[roomId];
    if (!room || currentRoom !== roomId || !socket.data.owner) return;
    const t = targetIn(roomId, targetId);
    if (!t || t.data.owner) return;
    t.data.isHost = !!on; t.data.coHost = !!on;
    if (on) room.hostSockets.add(t.id); else room.hostSockets.delete(t.id);
    t.emit('host-status', { isHost: !!on, coHost: !!on, by: socketNames[socket.id] || 'Host' });
    emitMemberCount(roomId);
  });
  // Permanent: the room (and its score in My Scores) now belongs to someone else; old links stop giving host.
  socket.on('transfer-host', ({ roomId, targetId }) => {
    const room = rooms[roomId];
    if (!room || currentRoom !== roomId || !socket.data.owner) return;
    const t = targetIn(roomId, targetId);
    if (!t) return;
    const token = crypto.randomBytes(32).toString('hex');
    room.hostTokenHash = hashToken(token);
    room.hostUserId = null;
    room.hostClientId = socketClientId[t.id] || null;
    saveRooms();
    for (const sid of [...room.hostSockets]) {
      const o = io.sockets.sockets.get(sid);
      if (!o || o.id === t.id) continue;
      o.data.isHost = false; o.data.owner = false; o.data.coHost = false;
      room.hostSockets.delete(sid);
      o.emit('host-status', { isHost: false, transferred: true, to: socketNames[t.id] || 'Guest' });
    }
    t.data.isHost = true; t.data.owner = true; t.data.coHost = false;
    room.hostSockets.add(t.id);
    room.hostId = t.id;
    t.emit('host-claimed', { hostToken: token });
    emitMemberCount(roomId);
  });

  // ── Following the teacher ──
  // "Lead" (host): every student follows the teacher's page, scroll and playback.
  // Otherwise each student chooses to follow; the host sees who does.
  socket.on('set-lead', ({ roomId, on }) => {
    const room = rooms[roomId];
    if (!room || currentRoom !== roomId || !socket.data.isHost) return;
    room.lead = !!on;
    io.to(roomId).emit('lead', { on: room.lead });
  });
  socket.on('follow-state', ({ roomId, following }) => {
    if (!rooms[roomId] || currentRoom !== roomId) return;
    socket.data.following = !!following;
    emitMemberCount(roomId);
  });

  socket.on('leave-room', (roomId) => {
    socket.leave(roomId);
    if (currentRoom === roomId) currentRoom = null;
    const room = rooms[roomId];
    if (room) {
      room.raisedHands = room.raisedHands.filter((id) => id !== socket.id);
      room.hostSockets.delete(socket.id);
      if (room.hostSockets.size === 0) room.hostId = null;
      else room.hostId = [...room.hostSockets][0];
      socket.to(roomId).emit('laser-stop', { socketId: socket.id });
      socket.to(roomId).emit('lower-hand', { socketId: socket.id });
      socket.to(roomId).emit('member-left', { socketId: socket.id, clientId: clientIdForSocket });
      emitMemberCount(roomId);
    }
    delete socketNames[socket.id];
    delete socketClientId[socket.id];
  });

  socket.on('disconnect', () => {
    if (currentRoom && rooms[currentRoom]) {
      const room = rooms[currentRoom];
      room.raisedHands = room.raisedHands.filter((id) => id !== socket.id);
      room.hostSockets.delete(socket.id);
      if (room.hostSockets.size === 0) room.hostId = null;
      else room.hostId = [...room.hostSockets][0];
      socket.to(currentRoom).emit('laser-stop', { socketId: socket.id });
      socket.to(currentRoom).emit('lower-hand', { socketId: socket.id });
      socket.to(currentRoom).emit('member-left', { socketId: socket.id, clientId: clientIdForSocket });
      emitMemberCount(currentRoom);
    }
    delete socketNames[socket.id];
    delete socketClientId[socket.id];
  });
});

// ── Backups ──────────────────────────────────────────────────────────────
// Every 6 hours (and at start): a copy of rooms.json (all rooms, marks, chat) in DATA_DIR/backups,
// keeping the last 28 (one week). This protects against a bad write or a mistaken delete.
// For a copy off the server, set ADMIN_TOKEN and download GET /admin/backup?token=... now and then.
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
function backupRooms() {
  try {
    if (!fs.existsSync(ROOMS_FILE)) return;
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(ROOMS_FILE, path.join(BACKUP_DIR, `rooms-${stamp}.json`));
    if (fs.existsSync(STUDIO_FILE)) fs.copyFileSync(STUDIO_FILE, path.join(BACKUP_DIR, `studio-${stamp}.json`));
    for (const kind of ['rooms-', 'studio-']) {
      const old = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith(kind)).sort();
      for (const f of old.slice(0, Math.max(0, old.length - 28))) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
    }
  } catch (err) { console.error('Backup failed:', err.message); }
}
setTimeout(backupRooms, 30_000);
setInterval(backupRooms, 6 * 60 * 60 * 1000).unref();

app.get('/admin/backup', (req, res) => {
  const token = process.env.ADMIN_TOKEN;
  const given = String(req.query.token || req.get('x-admin-token') || '');
  if (!token || token.length < 24 || !safeCompareHash(hashToken(given), hashToken(token))) return res.status(404).end();
  res.download(ROOMS_FILE, `unino-rooms-${new Date().toISOString().slice(0, 10)}.json`);
});

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Allowed website(s): ${FRONTEND_ORIGINS.join(', ')}${process.env.FRONTEND_ORIGIN ? '' : ' + devices on this home network (port 3000)'}`);
  console.log(`Data folder: ${DATA_DIR} | uploads: ${UPLOADS_DIR} | OMR: ${OMR_ENABLED ? 'on' : 'off'}`);
});
