const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const Database = require('better-sqlite3');
const { WebSocketServer } = require('ws');
const ExcelJS = require('exceljs');
const QRCode = require('qrcode');
const { rateLimit } = require('express-rate-limit');

const TZ = 'America/Argentina/Buenos_Aires';
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '100kb' }));

function logAudit(evento, detalle = '') {
  try {
    const bdir = path.join(__dirname, 'backups');
    if (!fs.existsSync(bdir)) fs.mkdirSync(bdir, { recursive: true });
    const fecha = new Date().toLocaleString('es-AR', { timeZone: TZ });
    fs.appendFileSync(path.join(bdir, 'auditoria.log'), `[${fecha}] ${evento} ${detalle}\n`);
  } catch {}
}

// ---------- Archivos de configuración y usuarios ----------
const USERS_FILE = path.join(__dirname, 'usuarios.json');
const CONFIG_FILE = path.join(__dirname, 'config.json');
const SECRET_FILE = path.join(__dirname, '.secret');

const SECRET = fs.existsSync(SECRET_FILE)
  ? fs.readFileSync(SECRET_FILE, 'utf8').trim()
  : (() => {
      const s = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(SECRET_FILE, s);
      return s;
    })();

function leerUsuarios() {
  try {
    return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function verificarClave(pass, almacenado) {
  if (!almacenado || !almacenado.includes(':')) return false;
  const [salt, hashHex] = almacenado.split(':');
  const hashBuf = Buffer.from(hashHex, 'hex');
  const testBuf = crypto.scryptSync(String(pass || ''), salt, 64);
  return hashBuf.length === testBuf.length && crypto.timingSafeEqual(hashBuf, testBuf);
}

function asegurarUsuarioInicial() {
  const usuarios = leerUsuarios();
  if (Object.keys(usuarios).length === 0) {
    const claveIni = String(process.env.PIZARRON_CLAVE || require('crypto').randomBytes(6).toString('hex'));
    const salt = crypto.randomBytes(16).toString('hex');
    const pass = `${salt}:${crypto.scryptSync(claveIni, salt, 64).toString('hex')}`;
    const inicial = { admin: { nombre: 'Administrador', rol: 'admin', pass } };
    fs.writeFileSync(USERS_FILE, JSON.stringify(inicial, null, 2));
    console.log(`[INIT] usuarios.json creado con usuario "admin" y clave "${claveIni}".`);
  }
}
asegurarUsuarioInicial();

function leerConfig() {
  const def = {
    titulo_app: 'SOPORTE TÉCNICO',
    drive_url: '',
    whatsapp: '',
    puestos_importantes: [],
    host_qr: '',
    columnas_activas: ['CON FECHA', 'SIN FECHA', 'HOY'],
    nombres_columnas: { 'CON FECHA': '📅 CON FECHA', 'SIN FECHA': '📌 SIN FECHA', 'HOY': '🔴 HOY' },
    puestos: ['Delegación', 'Alumnado', 'Bedelía', 'RR.HH.', 'Biblioteca', 'Sala Técnica']
  };
  try {
    return { ...def, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) };
  } catch {
    return def;
  }
}

function guardarConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}

function fechaAR(dateObj = new Date()) {
  return dateObj.toLocaleDateString('en-CA', { timeZone: TZ });
}

function parseProblemas(str) {
  try {
    const o = JSON.parse(str || '{}');
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch {
    return {};
  }
}

function formatProblemasTexto(obj) {
  return Object.entries(obj)
    .map(([k, v]) => (Number(v) > 1 ? `${k} x${v}` : k))
    .join(' | ');
}

// ---------- Sesiones y Roles ----------
const COLUMNAS = ['CON FECHA', 'SIN FECHA', 'HOY'];

function crearToken(usuario, nombre, rol = 'admin') {
  const b64 = Buffer.from(JSON.stringify({ u: usuario, n: nombre, r: rol, exp: Date.now() + 30 * 86400_000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function leerSesion(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/(?:^|;\s*)pz_session=([^;]+)/);
  if (!m) return null;
  const [b64, sig] = m[1].split('.');
  if (!b64 || !sig) return null;
  const esperada = crypto.createHmac('sha256', SECRET).update(b64).digest('base64url');
  if (sig.length !== esperada.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(esperada))) return null;
  try {
    const data = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!data.exp || Date.now() > data.exp) return null;
    const uDb = leerUsuarios()[data.u];
    if (!uDb) return null;
    data.n = uDb.nombre || data.n;
    data.r = uDb.rol || 'admin';
    return data;
  } catch {
    return null;
  }
}

function requerirSesion(req, res, next) {
  const sesion = leerSesion(req);
  if (!sesion) return res.status(401).json({ error: 'Sesión requerida' });
  req.usuario = sesion;
  next();
}

function requerirRol(...rolesPermitidos) {
  return (req, res, next) => {
    const sesion = leerSesion(req);
    if (!sesion) return res.status(401).json({ error: 'Sesión requerida' });
    const rol = sesion.r || 'admin';
    if (!rolesPermitidos.includes(rol)) {
      return res.status(403).json({ error: 'Tu perfil (' + rol + ') no tiene permiso para esta acción' });
    }
    req.usuario = sesion;
    next();
  };
}

// ---------- Rate Limiters ----------
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de inicio de sesión. Esperá 15 minutos.' }
});

const ticketLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  skip: req => Boolean(leerSesion(req)),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas solicitudes seguidas. Esperá 1 minuto.' }
});

const qrLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 10,
  skip: req => Boolean(leerSesion(req)) || req.body?.origen !== 'Aula QR',
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Ya se enviaron varios reportes desde este aula. Soporte ya fue notificado.' }
});

// ---------- Base de datos SQLite + Migraciones ----------
const db = new Database(path.join(__dirname, 'pizarron.db'));
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ubicacion TEXT NOT NULL,
    motivo TEXT NOT NULL,
    problemas TEXT DEFAULT '{}',
    solicitante TEXT DEFAULT '',
    origen TEXT DEFAULT 'Web',
    columna TEXT NOT NULL DEFAULT 'HOY',
    fecha_prog TEXT DEFAULT '',
    estado TEXT NOT NULL DEFAULT 'NUEVO',
    tecnico TEXT DEFAULT '',
    ultimo_editor TEXT DEFAULT '',
    etapas TEXT DEFAULT '',
    t0_creacion TEXT NOT NULL,
    t1_inicio TEXT DEFAULT '',
    t2_cierre TEXT DEFAULT '',
    min_reaccion INTEGER,
    min_total INTEGER
  );
`);

try { db.prepare("ALTER TABLE tickets ADD COLUMN nota_cierre TEXT DEFAULT ''").run(); } catch (e) {}
try { db.prepare("ALTER TABLE tickets ADD COLUMN comentario_docente TEXT DEFAULT ''").run(); } catch (e) {}

const colsExistentes = db.prepare("PRAGMA table_info(tickets)").all().map(c => c.name);
const colsRequeridas = [
  ['ultimo_editor', "TEXT DEFAULT ''"],
  ['t1_inicio', "TEXT DEFAULT ''"],
  ['t2_cierre', "TEXT DEFAULT ''"],
  ['min_reaccion', 'INTEGER'],
  ['min_total', 'INTEGER'],
  ['problemas', "TEXT DEFAULT '{}'"]
];
for (const [col, def] of colsRequeridas) {
  if (!colsExistentes.includes(col)) {
    db.exec(`ALTER TABLE tickets ADD COLUMN ${col} ${def}`);
  }
}

// ---------- Bitácora Automática en Drive (2 hojas) ----------
// En cola: dos escrituras a la vez pisaban el mismo archivo temporal
let colaBitacora = Promise.resolve();
function actualizarBitacoraDrive() {
  return (colaBitacora = colaBitacora.then(generarBitacora));
}
async function generarBitacora() {
  try {
    const bdir = path.join(__dirname, 'backups');
    if (!fs.existsSync(bdir)) fs.mkdirSync(bdir, { recursive: true });
    const anio = fechaAR().slice(0, 4);
    const archivo = path.join(bdir, `Bitacora_Soporte_${anio}.xlsx`);

    const rows = db.prepare(`SELECT * FROM tickets WHERE estado != 'PODADO' ORDER BY id DESC`).all();
    const wb = new ExcelJS.Workbook();

    // Hoja 1: Bitácora Diaria (1 fila por atención de aula)
    const ws = wb.addWorksheet('Bitácora Diaria', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Fecha', key: 'fecha', width: 13 },
      { header: 'Hora Inicio', key: 'hora_ini', width: 12 },
      { header: 'Hora Cierre', key: 'hora_fin', width: 12 },
      { header: 'Inicia Solicitud', key: 'solicita', width: 22 },
      { header: 'Ubicación / Aula', key: 'ubicacion', width: 22 },
      { header: 'Motivo / Problemas', key: 'motivo', width: 42 },
      { header: 'Tarea / Solución Realizada', key: 'solucion', width: 48 },
      { header: 'Técnico(s)', key: 'tecnico', width: 22 },
      { header: 'Estado', key: 'estado', width: 13 },
      { header: 'Min. Reacción', key: 'min_reac', width: 14 },
      { header: 'Min. Total', key: 'min_tot', width: 12 }
    ];

    const hRow = ws.getRow(1);
    hRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    hRow.alignment = { vertical: 'middle', horizontal: 'center' };
    hRow.height = 24;
    ws.autoFilter = 'A1:K1';

    // Hoja 2: Problemas Detalle (1 fila por tipo de problema, ideal para conteos)
    const wsDet = wb.addWorksheet('Problemas Detalle', { views: [{ state: 'frozen', ySplit: 1 }] });
    wsDet.columns = [
      { header: 'ID Ticket', key: 'id', width: 10 },
      { header: 'Fecha', key: 'fecha', width: 13 },
      { header: 'Ubicación / Aula', key: 'ubicacion', width: 22 },
      { header: 'Categoría Problema', key: 'categoria', width: 32 },
      { header: 'Problemas Reales', key: 'unico', width: 16 },
      { header: 'Veces Reportado', key: 'reportes', width: 16 },
      { header: 'Técnico(s)', key: 'tecnico', width: 22 },
      { header: 'Estado', key: 'estado', width: 13 }
    ];
    const hDet = wsDet.getRow(1);
    hDet.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hDet.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    hDet.alignment = { vertical: 'middle', horizontal: 'center' };
    hDet.height = 24;
    wsDet.autoFilter = 'A1:H1';

    rows.forEach(r => {
      const dIni = new Date(r.t0_creacion);
      const fecha = dIni.toLocaleDateString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
      const horaIni = dIni.toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
      const horaFin = r.t2_cierre
        ? new Date(r.t2_cierre).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
        : 'Pendiente';
      const historial = String(r.etapas || '').replace(/^\d{2}\/\d{2},\s*\d{2}:\d{2}\s*\([^)]+\):\s*(?:SOLUCIÓN\s*-\s*)?/gm, '').trim();
      const estadoTxt = r.estado === 'ACTUADO' ? 'Realizado' : 'Pendiente';

      const probs = parseProblemas(r.problemas);
      const hasProbs = Object.keys(probs).length > 0;
      const motivoFinal = hasProbs ? formatProblemasTexto(probs) : r.motivo;

      const row = ws.addRow({
        fecha,
        hora_ini: horaIni,
        hora_fin: horaFin,
        solicita: r.solicitante || r.origen || 'Web',
        ubicacion: r.ubicacion,
        motivo: motivoFinal,
        solucion: (historial || (r.estado === 'ACTUADO' ? 'Resuelto' : 'En curso')) + (r.comentario_docente ? `\nUsuario: ${r.comentario_docente}` : ''),
        tecnico: r.tecnico || '-',
        estado: estadoTxt,
        min_reac: r.min_reaccion ?? '',
        min_tot: r.min_total ?? ''
      });
      row.alignment = { vertical: 'top', wrapText: true };
      row.getCell('estado').fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: r.estado === 'ACTUADO' ? 'FFD1FAE5' : 'FFFEF3C7' }
      };

      // Filas de conteo separado en Hoja 2
      if (hasProbs) {
        Object.entries(probs).forEach(([cat, cant]) => {
          wsDet.addRow({
            id: r.id,
            fecha,
            ubicacion: r.ubicacion,
            categoria: cat,
            unico: 1,
            reportes: Number(cant) || 1,
            tecnico: r.tecnico || '-',
            estado: estadoTxt
          });
        });
      } else {
        wsDet.addRow({
          id: r.id,
          fecha,
          ubicacion: r.ubicacion,
          categoria: r.motivo,
          unico: 1,
          reportes: 1,
          tecnico: r.tecnico || '-',
          estado: estadoTxt
        });
      }
    });

    const archivoTmp = archivo + '.tmp';
    await wb.xlsx.writeFile(archivoTmp);
    fs.renameSync(archivoTmp, archivo);
  } catch (err) {
    console.error('Error actualizando Bitácora Drive:', err.message);
  }
}

async function ejecutarBackup(sufijo = '') {
  const bdir = path.join(__dirname, 'backups');
  if (!fs.existsSync(bdir)) fs.mkdirSync(bdir, { recursive: true });
  const nombre = sufijo ? `pizarron_${fechaAR()}_${sufijo}.db` : `pizarron_${fechaAR()}.db`;
  await db.backup(path.join(bdir, nombre));
  const viejos = fs.readdirSync(bdir).filter(f => f.startsWith('pizarron_') && f.endsWith('.db')).sort();
  while (viejos.length > 30) {
    fs.unlinkSync(path.join(bdir, viejos.shift()));
  }
}

ejecutarBackup().catch(err => console.error('Error backup:', err.message));
actualizarBitacoraDrive();
setInterval(() => ejecutarBackup().catch(err => console.error('Error backup:', err.message)), 12 * 60 * 60 * 1000);

// ---------- WebSocket ----------
function activos() {
  return db.prepare(`
    SELECT * FROM tickets
    WHERE estado NOT IN ('ACTUADO', 'PODADO')
    ORDER BY
      CASE columna WHEN 'HOY' THEN 0 WHEN 'CON FECHA' THEN 1 ELSE 2 END,
      fecha_prog ASC,
      id DESC
  `).all();
}

function broadcast() {
  const msg = JSON.stringify({ tipo: 'SYNC', data: activos() });
  wss.clients.forEach(c => {
    if (c.readyState === 1) c.send(msg);
  });
}

wss.on('connection', (ws, req) => {
  if (!leerSesion(req)) {
    ws.close(4401, 'No autorizado');
    return;
  }
  ws.send(JSON.stringify({ tipo: 'SYNC', data: activos() }));
});

// ---------- Rutas de Autenticación y Usuarios ----------
app.post('/api/login', loginLimiter, (req, res) => {
  const user = String(req.body?.usuario || '').trim().toLowerCase();
  const pass = String(req.body?.password || '');
  const usuarios = leerUsuarios();
  if (!usuarios[user] || !verificarClave(pass, usuarios[user].pass)) {
    logAudit('LOGIN_FAIL', `user=${user} ip=${req.ip}`);
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
  }
  const rol = usuarios[user].rol || 'admin';
  const token = crearToken(user, usuarios[user].nombre, rol);
  res.setHeader('Set-Cookie', `pz_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}`);
  logAudit('LOGIN_OK', `user=${user} rol=${rol} ip=${req.ip}`);
  res.json({ ok: true, usuario: user, nombre: usuarios[user].nombre, rol });
});

app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'pz_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', requerirSesion, (req, res) => {
  res.json({ ok: true, usuario: req.usuario.u, nombre: req.usuario.n, rol: req.usuario.r || 'admin' });
});

app.post('/api/cambiar-clave', requerirSesion, (req, res) => {
  const actual = String(req.body?.actual || '');
  const nueva = String(req.body?.nueva || '');
  if (nueva.length < 8) return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 8 caracteres' });
  const usuarios = leerUsuarios();
  const u = usuarios[req.usuario.u];
  if (!u || !verificarClave(actual, u.pass)) return res.status(400).json({ error: 'Contraseña actual incorrecta' });
  const salt = crypto.randomBytes(16).toString('hex');
  u.pass = `${salt}:${crypto.scryptSync(nueva, salt, 64).toString('hex')}`;
  fs.writeFileSync(USERS_FILE, JSON.stringify(usuarios, null, 2));
  logAudit('PASS_CHANGE', `user=${req.usuario.u}`);
  res.json({ ok: true });
});

// Lista de nombres de técnicos para el checkbox "Otros técnicos que participaron"
app.get('/api/equipo', requerirRol('admin', 'tecnico'), (req, res) => {
  const usuarios = leerUsuarios();
  const lista = Object.entries(usuarios)
    .filter(([, d]) => (d.rol || 'admin') !== 'visitante')
    .map(([u, d]) => ({ usuario: u, nombre: d.nombre }));
  res.json(lista);
});

app.get('/api/usuarios', requerirRol('admin'), (req, res) => {
  const usuarios = leerUsuarios();
  const lista = Object.entries(usuarios).map(([usuario, datos]) => ({
    usuario,
    nombre: datos.nombre,
    rol: datos.rol || 'admin'
  }));
  res.json(lista);
});

app.post('/api/usuarios', requerirRol('admin'), (req, res) => {
  const usuario = String(req.body?.usuario || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  const nombre = String(req.body?.nombre || '').trim().slice(0, 40);
  const password = String(req.body?.password || '');
  const rol = ['admin', 'tecnico', 'visitante'].includes(req.body?.rol) ? req.body.rol : 'tecnico';
  if (!usuario || !nombre) return res.status(400).json({ error: 'Completá usuario y nombre' });

  const usuarios = leerUsuarios();
  const existente = usuarios[usuario];
  if (!existente && password.length < 8) {
    return res.status(400).json({ error: 'La contraseña inicial debe tener al menos 8 caracteres' });
  }
  if (password && password.length < 8) {
    return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 8 caracteres' });
  }

  let passHash = existente?.pass;
  if (password) {
    const salt = crypto.randomBytes(16).toString('hex');
    passHash = `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
  }

  usuarios[usuario] = { nombre, rol, pass: passHash };
  logAudit('USER_SAVE', `by=${req.usuario.u} target=${usuario} rol=${rol}`);
  fs.writeFileSync(USERS_FILE, JSON.stringify(usuarios, null, 2));
  res.json({ ok: true });
});

app.delete('/api/usuarios/:usuario', requerirRol('admin'), (req, res) => {
  const target = String(req.params.usuario || '').trim().toLowerCase();
  if (target === req.usuario.u) return res.status(400).json({ error: 'No podés eliminar tu propio usuario en uso' });
  const usuarios = leerUsuarios();
  if (!usuarios[target]) return res.status(404).json({ error: 'Usuario no encontrado' });
  delete usuarios[target];
  logAudit('USER_DEL', `by=${req.usuario.u} target=${target}`);
  fs.writeFileSync(USERS_FILE, JSON.stringify(usuarios, null, 2));
  res.json({ ok: true });
});

// ---------- Configuración y Reset a 0 ----------
app.get('/api/public-config', (req, res) => {
  const c = leerConfig();
  res.json({
    titulo_app: c.titulo_app,
    columnas_activas: c.columnas_activas,
    nombres_columnas: c.nombres_columnas,
    puestos: c.puestos || [],
    puestos_importantes: c.puestos_importantes || [],
    whatsapp: c.whatsapp || ''
  });
});

app.get('/api/config', requerirSesion, (req, res) => {
  res.json(leerConfig());
});

app.post('/api/config', requerirRol('admin'), (req, res) => {
  const actual = leerConfig();
  const titulo_app = String(req.body?.titulo_app ?? actual.titulo_app).trim().slice(0, 40) || 'SOPORTE TÉCNICO';
  const drive_url = String(req.body?.drive_url ?? actual.drive_url).trim().slice(0, 400);
  const host_qr = String(req.body?.host_qr ?? actual.host_qr).trim().slice(0, 120);
  if (drive_url && !/^https?:\/\//i.test(drive_url)) return res.status(400).json({ error: 'La URL debe empezar con http:// o https://' });

  let columnas_activas = Array.isArray(req.body?.columnas_activas)
    ? req.body.columnas_activas.filter(c => COLUMNAS.includes(c))
    : actual.columnas_activas;
  if (!columnas_activas.length) columnas_activas = ['HOY'];

  const nombres_columnas = {
    'CON FECHA': String(req.body?.nombres_columnas?.['CON FECHA'] ?? actual.nombres_columnas['CON FECHA']).trim().slice(0, 35) || '📅 CON FECHA',
    'SIN FECHA': String(req.body?.nombres_columnas?.['SIN FECHA'] ?? actual.nombres_columnas['SIN FECHA']).trim().slice(0, 35) || '📌 SIN FECHA',
    'HOY': String(req.body?.nombres_columnas?.['HOY'] ?? actual.nombres_columnas['HOY']).trim().slice(0, 35) || '🔴 HOY'
  };

  const puestos = Array.isArray(req.body?.puestos)
    ? req.body.puestos.map(p => String(p).trim().slice(0, 40)).filter(Boolean)
    : (actual.puestos || []);

  const puestos_importantes = Array.isArray(req.body?.puestos_importantes)
    ? req.body.puestos_importantes.map(p => String(p).trim().toLowerCase().slice(0, 40)).filter(Boolean)
    : (actual.puestos_importantes || []);

  const nuevo = { titulo_app, drive_url, host_qr, columnas_activas, nombres_columnas, puestos, puestos_importantes, whatsapp: actual.whatsapp || '' };
  guardarConfig(nuevo);
  res.json({ ok: true, config: nuevo });
});

app.post('/api/reset-cero', requerirRol('admin'), async (req, res) => {
  const firmas = Array.isArray(req.body?.firmas) ? req.body.firmas : [];
  if (firmas.length < 3) return res.status(400).json({ error: 'Se requieren 3 firmas válidas (admin/técnico).' });

  const usuarios = leerUsuarios();
  const validados = new Set();
  for (const f of firmas) {
    const u = String(f?.usuario || '').trim().toLowerCase();
    const p = String(f?.password || '');
    const uDb = usuarios[u];
    if (!uDb || (uDb.rol || 'admin') === 'visitante' || !verificarClave(p, uDb.pass)) {
      return res.status(401).json({ error: `Credenciales inválidas o sin permiso para: "${u || 'vacío'}"` });
    }
    validados.add(u);
  }
  if (validados.size < 3) return res.status(400).json({ error: 'Las 3 firmas deben ser de usuarios distintos.' });

  await ejecutarBackup('PRE_RESET');
  db.exec(`DELETE FROM tickets; DELETE FROM sqlite_sequence WHERE name='tickets';`);
  logAudit('RESET_CERO', `firmas=${Array.from(validados).join(',')}`);
  broadcast();
  await actualizarBitacoraDrive();
  res.json({ ok: true });
});

app.post('/api/backup-ahora', requerirRol('admin'), async (req, res) => {
  await ejecutarBackup();
  await actualizarBitacoraDrive();
  res.json({ ok: true });
});

app.get('/api/sistema', requerirSesion, (req, res) => {
  const totalMB = Math.round(os.totalmem() / 1048576);
  const libreMB = Math.round(os.freemem() / 1048576);
  const usadaMB = totalMB - libreMB;
  const nodeMB = Math.round(process.memoryUsage().rss / 1048576);
  res.json({
    ramTotalMB: totalMB,
    ramUsadaMB: usadaMB,
    ramLibreMB: libreMB,
    ramPct: Math.round((usadaMB / totalMB) * 100),
    nodeMB,
    uptimeMin: Math.floor(process.uptime() / 60),
    clientesWS: wss.clients.size
  });
});

app.get('/api/qr-img', requerirSesion, async (req, res) => {
  const url = String(req.query.url || '').trim();
  if (!url || url.length > 300) return res.status(400).json({ error: 'URL inválida' });
  const dataUrl = await QRCode.toDataURL(url, { width: 260, margin: 1 });
  res.json({ dataUrl });
});

// ---------- Rutas de Tickets con Agrupación por Aula ----------
const ultimosEnviosAula = new Map();
const aulasPorIp2h = new Map(); // ip -> Map(aulaLow -> timestampMs)
const VENTANA_2H_MS = 2 * 60 * 60 * 1000;
const MAX_AULAS_POR_2H = 2;
const PALABRAS_BLOQUEADAS = ['caca', 'puta', 'puto', 'pelotudo', 'boludo', 'mierda', 'forro', 'concha', 'pija', 'culo'];

app.post('/api/tickets', ticketLimiter, qrLimiter, (req, res) => {
  const sesion = leerSesion(req);
  const ubicacion = String(req.body?.ubicacion || '').trim().slice(0, 100);

  // Soportar tanto array "motivos" (múltiple selección) como string "motivo"
  let listaMotivos = [];
  if (Array.isArray(req.body?.motivos)) {
    listaMotivos = req.body.motivos.map(m => String(m || '').trim().slice(0, 300)).filter(Boolean);
  } else if (req.body?.motivo) {
    listaMotivos = [String(req.body.motivo).trim().slice(0, 300)];
  }
  if (!ubicacion || !listaMotivos.length) {
    return res.status(400).json({ error: 'Faltan datos obligatorios (ubicación y al menos un problema).' });
  }

  if (!sesion) {
    for (const m of listaMotivos) {
      const mLow = m.toLowerCase();
      if (mLow.startsWith('otros:')) {
        const detalle = m.slice(6).trim();
        if (detalle.length < 5) {
          return res.status(400).json({ error: 'En "Otros", describí brevemente el problema (mínimo 5 caracteres).' });
        }
      }
      if (PALABRAS_BLOQUEADAS.some(p => new RegExp('(?:^|[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ])' + p + '(?:$|[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ])', 'i').test(mLow))) {
        return res.status(400).json({ error: 'Por favor describí el problema técnico de forma respetuosa.' });
      }
    }

    // Bloqueo de 1 hora para problemas ya resueltos en esa ubicación
    const resueltos = db.prepare("SELECT problemas FROM tickets WHERE LOWER(ubicacion) = LOWER(?) AND estado = 'ACTUADO' AND t2_cierre >= ?")
      .all(ubicacion, new Date(Date.now() - 3600000).toISOString());
    const pausados = new Set(resueltos.flatMap(r => Object.keys(parseProblemas(r.problemas))));
    if (listaMotivos.some(m => pausados.has(m))) {
      return res.status(429).json({ error: 'Ese problema se resolvió en esta ubicación hace menos de 1 hora. Si continúa, avisá a Soporte.' });
    }

    const ahoraMs = Date.now();
    const aulaKey = ubicacion.toLowerCase();

    // 1) Límite por clase: máx. 2 aulas distintas por IP en 2 horas
    let mapaAulas = aulasPorIp2h.get(req.ip);
    if (!mapaAulas) { mapaAulas = new Map(); aulasPorIp2h.set(req.ip, mapaAulas); }
    for (const [a, ts] of mapaAulas.entries()) {
      if (ahoraMs - ts > VENTANA_2H_MS) mapaAulas.delete(a);
    }
    if (!mapaAulas.has(aulaKey) && mapaAulas.size >= MAX_AULAS_POR_2H) {
      const masViejo = Math.min(...mapaAulas.values());
      const segsRest = Math.ceil((VENTANA_2H_MS - (ahoraMs - masViejo)) / 1000);
      return res.status(429).json({
        error: `Alcanzaste el límite de ${MAX_AULAS_POR_2H} aulas diferentes cada 2 horas desde tu dispositivo.`,
        cooldown_seg: segsRest
      });
    }

    // 2) Cooldown por IP + misma aula (2 min) para evitar reenvíos seguidos
    const claveAula = `${req.ip}|${aulaKey}`;
    const ultimo = ultimosEnviosAula.get(claveAula) || 0;
    const restanteMs = 120000 - (ahoraMs - ultimo);
    if (restanteMs > 0) {
      const segs = Math.ceil(restanteMs / 1000);
      return res.status(429).json({
        error: `Ya recibimos un reporte desde tu dispositivo para esta aula. Esperá ${segs} segundos.`,
        cooldown_seg: segs
      });
    }

    mapaAulas.set(aulaKey, ahoraMs);
    ultimosEnviosAula.set(claveAula, ahoraMs);
  }

  const motivo = listaMotivos.join(' | ');
  const solicitante = String(req.body?.solicitante || '').trim().slice(0, 100);
  const origen = String(req.body?.origen || 'Web').trim().slice(0, 40);
  const columna = COLUMNAS.includes(req.body?.columna) ? req.body.columna : 'HOY';
  const fecha_prog = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.fecha_prog || '')) ? req.body.fecha_prog : '';
  const ya_realizado = Boolean(sesion && req.body?.ya_realizado);

  const ahora = new Date().toISOString();
  const stamp = new Date().toLocaleString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  // Si NO es "ya realizado", agrupar en la tarjeta abierta de esa aula en esa columna
  if (!ya_realizado) {
    const abierto = db.prepare(`
      SELECT * FROM tickets
      WHERE LOWER(ubicacion) = LOWER(?)
        AND columna = ?
        AND estado NOT IN ('ACTUADO', 'PODADO')
      ORDER BY id DESC LIMIT 1
    `).get(ubicacion, columna);

    if (abierto) {
      const probs = parseProblemas(abierto.problemas);
      if (Object.keys(probs).length === 0 && abierto.motivo) {
        probs[abierto.motivo] = 1;
      }
      listaMotivos.forEach(m => {
        probs[m] = (Number(probs[m]) || 0) + 1;
      });

      const solicitantes = new Set(String(abierto.solicitante || '').split(',').map(s => s.trim()).filter(Boolean));
      if (solicitante) solicitantes.add(solicitante);
      const solFinal = Array.from(solicitantes).join(', ');

      db.prepare(`
        UPDATE tickets
        SET motivo = ?, problemas = ?, solicitante = ?
        WHERE id = ?
      `).run(formatProblemasTexto(probs), JSON.stringify(probs), solFinal, abierto.id);

      broadcast();
      actualizarBitacoraDrive();
      return res.json({ ok: true, id: abierto.id, agrupado: true });
    }
  }

  const probsIni = {};
  listaMotivos.forEach(m => { probsIni[m] = (Number(probsIni[m]) || 0) + 1; });

  const info = db.prepare(`
    INSERT INTO tickets (ubicacion, motivo, problemas, solicitante, origen, columna, fecha_prog, estado, tecnico, ultimo_editor, etapas, t0_creacion, t1_inicio, t2_cierre, min_reaccion, min_total)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    ubicacion, formatProblemasTexto(probsIni), JSON.stringify(probsIni), solicitante, origen, columna, fecha_prog,
    ya_realizado ? 'ACTUADO' : 'NUEVO',
    ya_realizado ? sesion.n : '',
    sesion ? sesion.n : '',
    ya_realizado ? `${stamp} (${sesion.n}): Realizado` : '',
    ahora,
    ya_realizado ? ahora : '',
    ya_realizado ? ahora : '',
    ya_realizado ? 0 : null,
    ya_realizado ? 0 : null
  );

  broadcast();
  actualizarBitacoraDrive();
  res.json({ ok: true, id: info.lastInsertRowid, agrupado: false });
});

app.post('/api/tickets/:id/accion', requerirRol('admin', 'tecnico'), (req, res) => {
  const id = Number(req.params.id);
  const tk = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id);
  if (!tk) return res.status(404).json({ error: 'Ticket no encontrado' });

  const accion = String(req.body?.accion || '');
  const nota = String(req.body?.nota || '').trim().slice(0, 300);
  const destino = String(req.body?.destino || '');
  const fecha_prog = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.fecha_prog || '')) ? req.body.fecha_prog : '';
  const coTecnicos = Array.isArray(req.body?.co_tecnicos) ? req.body.co_tecnicos.map(x => String(x).trim()).filter(Boolean) : [];

  const actor = req.usuario.n;
  const ahora = new Date();
  const iso = ahora.toISOString();
  const stamp = ahora.toLocaleString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const minsDesde = t => (t ? Math.max(0, Math.round((ahora - new Date(t)) / 60000)) : null);

  if (accion === 'VOY') {
    db.prepare(`UPDATE tickets SET estado='EN_ACTUACION', tecnico=?, ultimo_editor=?, t1_inicio=?, min_reaccion=? WHERE id=?`)
      .run(actor, actor, iso, minsDesde(tk.t0_creacion), id);
  } else if (accion === 'ACTUADO') {
    if (!nota) return res.status(400).json({ error: 'Debés escribir qué solución se realizó' });
    const etapas = (tk.etapas ? tk.etapas + '\n' : '') + `${stamp} (${actor}): SOLUCIÓN - ${nota}`;
    const listaTec = new Set(String(tk.tecnico || '').split(',').map(s => s.trim()).filter(Boolean));
    listaTec.add(actor);
    coTecnicos.forEach(t => listaTec.add(t));
    const tecFinal = Array.from(listaTec).join(', ');
    db.prepare(`UPDATE tickets SET estado='ACTUADO', tecnico=?, ultimo_editor=?, etapas=?, nota_cierre=?, t2_cierre=?, min_total=? WHERE id=?`)
      .run(tecFinal, actor, etapas, nota, iso, minsDesde(tk.t0_creacion), id);
  } else if (accion === 'ETAPA') {
    if (!nota) return res.status(400).json({ error: 'Detalle obligatorio' });
    const etapas = (tk.etapas ? tk.etapas + '\n' : '') + `${stamp} (${actor}): ${nota}`;
    db.prepare(`UPDATE tickets SET estado='EN_ESPERA', ultimo_editor=?, etapas=? WHERE id=?`)
      .run(actor, etapas, id);
  } else if (accion === 'MOVER') {
    if (!COLUMNAS.includes(destino)) return res.status(400).json({ error: 'Columna inválida' });
    db.prepare(`UPDATE tickets SET columna=?, fecha_prog=?, ultimo_editor=? WHERE id=?`)
      .run(destino, destino === 'CON FECHA' ? fecha_prog : '', actor, id);
  } else if (accion === 'PODADO') {
    const etapas = (tk.etapas ? tk.etapas + '\n' : '') + `${stamp} (${actor}): ELIMINADO - ${nota || 'Sin especificar'}`;
    db.prepare(`UPDATE tickets SET estado='PODADO', ultimo_editor=?, etapas=?, t2_cierre=? WHERE id=?`)
      .run(actor, etapas, iso, id);
  } else {
    return res.status(400).json({ error: 'Acción desconocida' });
  }

  broadcast();
  actualizarBitacoraDrive();
  res.json({ ok: true });
});

app.get('/api/parte-diario', requerirSesion, (req, res) => {
  const hoy = fechaAR();
  const rows = db.prepare(`
    SELECT * FROM tickets
    WHERE estado != 'PODADO'
      AND (date(t0_creacion, '-3 hours') = ? OR date(t2_cierre, '-3 hours') = ?)
    ORDER BY id ASC
  `).all(hoy, hoy);

  const fechaFmt = new Date().toLocaleDateString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
  const lineas = rows.map(r => {
    const hora = new Date(r.t0_creacion).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const sol = String(r.etapas || '').replace(/^\d{2}\/\d{2},\s*\d{2}:\d{2}\s*\([^)]+\):\s*(?:SOLUCIÓN\s*-\s*)?/gm, '').replace(/\n+/g, ' | ').trim();
    const estado = r.estado === 'ACTUADO' ? `✅ ${sol || 'Realizado'} (${r.tecnico || '-'})` : `⏳ Pendiente`;
    return `• [${hora}] ${r.ubicacion} (${r.solicitante || r.origen}): ${r.motivo} → ${estado}`;
  });

  const texto = `📋 BITÁCORA ${leerConfig().titulo_app} — ${fechaFmt}\n` +
    (lineas.length ? lineas.join('\n') : 'Sin registros cargados en el día de hoy.');
  res.json({ texto, total: rows.length });
});

// Estado público de un ticket (sin datos sensibles) para seguimiento en vivo del docente
const comentarioLimiter = rateLimit({ windowMs: 5 * 60 * 1000, max: 10, message: { error: 'Demasiados comentarios seguidos.' } });
app.post('/api/ticket-comentario/:id', comentarioLimiter, (req, res) => {
  const id = Number(req.params.id);
  const texto = String(req.body?.comentario || '').trim().slice(0, 400);
  if (!id || texto.length < 3) {
    return res.status(400).json({ error: 'Escribí al menos 3 caracteres para enviar tu comentario.' });
  }
  const t = db.prepare('SELECT estado, comentario_docente FROM tickets WHERE id = ?').get(id);
  if (!t) return res.status(404).json({ error: 'Ticket no encontrado.' });
  if (t.estado !== 'ACTUADO' || t.comentario_docente) return res.status(409).json({ error: 'Este ticket no admite comentarios.' });
  db.prepare('UPDATE tickets SET comentario_docente = ? WHERE id = ?').run(texto, id);
  actualizarBitacoraDrive();
  res.json({ ok: true, id, comentario: texto });
});

app.get('/api/aula-estado/:ubicacion', (req, res) => {
  const ubic = decodeURIComponent(req.params.ubicacion || '').trim();
  if (!ubic) return res.json({ bloqueados: [], resueltos_recientes: [], activo: null });

  const hace1h = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  // Ticket abierto actualmente en esta aula
  const activo = db.prepare(`
    SELECT id, estado, problemas, motivo, tecnico
    FROM tickets
    WHERE ubicacion = ? AND estado IN ('NUEVO', 'EN_ACTUACION', 'EN_PROCESO')
    ORDER BY id DESC LIMIT 1
  `).get(ubic);

  // Tickets resueltos en la última 1 hora
  const recientes = db.prepare(`
    SELECT id, problemas, motivo, t2_cierre
    FROM tickets
    WHERE ubicacion = ? AND estado = 'ACTUADO' AND t2_cierre >= ?
    ORDER BY id DESC
  `).all(ubic, hace1h);

  const bloqueadosSet = new Set();
  const resueltos_recientes = recientes.map(r => {
    const probs = parseProblemas(r.problemas);
    Object.keys(probs).forEach(k => bloqueadosSet.add(k));
    const hora = r.t2_cierre
      ? new Date(r.t2_cierre).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
      : '';
    return {
      id: r.id,
      problemas_txt: formatProblemasTexto(probs) || r.motivo,
      hora
    };
  });

  res.json({
    ubicacion: ubic,
    activo: activo ? { id: activo.id, estado: activo.estado } : null,
    bloqueados: Array.from(bloqueadosSet),
    resueltos_recientes
  });
});

app.get('/api/ticket-status/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID inválido' });
  const t = db.prepare(`
    SELECT id, ubicacion, estado, columna, problemas, motivo, tecnico, nota_cierre, comentario_docente, t0_creacion, t1_inicio, t2_cierre
    FROM tickets WHERE id = ?
  `).get(id);
  if (!t) return res.status(404).json({ error: 'Ticket no encontrado' });

  const probs = parseProblemas(t.problemas);
  const totalReportes = Object.values(probs).reduce((acc, n) => acc + (Number(n) || 1), 0) || 1;
  res.json({
    id: t.id,
    ubicacion: t.ubicacion,
    estado: t.estado, // NUEVO | EN_PROCESO | ACTUADO | PODADO
    problemas_txt: formatProblemasTexto(probs) || t.motivo,
    reportes_aula: totalReportes,
    en_camino: t.estado === 'EN_ACTUACION' || t.estado === 'EN_PROCESO',
    resuelto: t.estado === 'ACTUADO' || t.estado === 'PODADO',
    tecnico: t.tecnico || '',
    nota_cierre: t.nota_cierre || '',
    comentario_docente: t.comentario_docente || ''
  });
});

// Vista en vivo de la Bitácora (protegida: solo usuarios con sesión)
app.get('/api/bitacora', (req, res) => {
  const sesion = leerSesion(req);
  if (!sesion) return res.status(401).json({ error: 'Sesión requerida' });

  const rows = db.prepare(`SELECT * FROM tickets ORDER BY id DESC LIMIT 300`).all();
  const diaria = rows.map(r => {
    const probs = parseProblemas(r.problemas);
    return {
      id: r.id,
      fecha: r.t0_creacion ? new Date(r.t0_creacion).toLocaleDateString('es-AR', { timeZone: TZ }) : '',
      inicio: r.t0_creacion ? new Date(r.t0_creacion).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '',
      cierre: r.t2_cierre ? new Date(r.t2_cierre).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '',
      solicitante: r.solicitante || r.origen || 'Web',
      ubicacion: r.ubicacion,
      motivo: formatProblemasTexto(probs) || r.motivo,
      etapas: [r.etapas, r.comentario_docente && `Usuario: ${r.comentario_docente}`].filter(Boolean).join('\n'),
      tecnico: r.tecnico || '',
      estado: r.estado === 'ACTUADO' ? 'Realizado' : (r.estado === 'EN_PROCESO' ? 'En camino' : (r.estado === 'PODADO' ? 'Eliminado' : r.estado)),
      min_reaccion: r.min_reaccion ?? '',
      min_total: r.min_total ?? ''
    };
  });

  const detalle = [];
  rows.forEach(r => {
    const probs = parseProblemas(r.problemas);
    const entries = Object.entries(probs);
    const fecha = r.t0_creacion ? new Date(r.t0_creacion).toLocaleDateString('es-AR', { timeZone: TZ }) : '';
    if (entries.length) {
      entries.forEach(([cat, cant]) => {
        detalle.push({
          id: r.id, fecha, ubicacion: r.ubicacion, categoria: cat,
          problemas_reales: 1, veces_reportado: Number(cant) || 1,
          tecnico: r.tecnico || '', estado: r.estado === 'ACTUADO' ? 'Realizado' : r.estado
        });
      });
    } else if (r.motivo) {
      detalle.push({
        id: r.id, fecha, ubicacion: r.ubicacion, categoria: r.motivo,
        problemas_reales: 1, veces_reportado: 1,
        tecnico: r.tecnico || '', estado: r.estado === 'ACTUADO' ? 'Realizado' : r.estado
      });
    }
  });

  res.json({ diaria, detalle });
});
app.get('/api/stats', requerirSesion, (req, res) => {
  const rango = String(req.query.rango || 'todo');
  let filtro = "WHERE estado != 'PODADO'";
  if (rango === 'hoy') filtro += " AND date(t0_creacion, '-3 hours') = date('now', '-3 hours')";
  else if (rango === 'semana') filtro += " AND date(t0_creacion, '-3 hours') >= date('now', '-3 hours', '-7 days')";
  else if (rango === 'mes') filtro += " AND strftime('%Y-%m', t0_creacion, '-3 hours') = strftime('%Y-%m', 'now', '-3 hours')";

  const resumen = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN estado = 'ACTUADO' THEN 1 ELSE 0 END) AS resueltos,
      SUM(CASE WHEN estado NOT IN ('ACTUADO', 'PODADO') THEN 1 ELSE 0 END) AS pendientes,
      SUM(CASE WHEN origen = 'Aula QR' THEN 1 ELSE 0 END) AS desde_qr,
      ROUND(AVG(min_reaccion), 1) AS avg_reaccion,
      ROUND(AVG(min_total), 1) AS avg_resolucion
    FROM tickets ${filtro}
  `).get();

  const porUbicacion = db.prepare(`
    SELECT ubicacion, COUNT(*) AS cant FROM tickets ${filtro}
    GROUP BY ubicacion ORDER BY cant DESC LIMIT 8
  `).all();

  const porTecnicoRaw = db.prepare(`SELECT tecnico FROM tickets ${filtro} AND tecnico != ''`).all();
  const conteoTec = {};
  porTecnicoRaw.forEach(row => {
    String(row.tecnico).split(',').map(s => s.trim()).filter(Boolean).forEach(t => {
      conteoTec[t] = (conteoTec[t] || 0) + 1;
    });
  });
  const porTecnico = Object.entries(conteoTec)
    .map(([tecnico, cant]) => ({ tecnico, cant }))
    .sort((a, b) => b.cant - a.cant);

  // Desglose estilo "Problemas Detalle" leyendo el JSON problemas
  const rowsProbs = db.prepare(`SELECT motivo, problemas FROM tickets ${filtro}`).all();
  const mapaProbs = {};
  let totalProblemasReales = 0;
  let totalReportes = 0;
  rowsProbs.forEach(r => {
    const probs = parseProblemas(r.problemas);
    const entries = Object.entries(probs);
    if (entries.length) {
      entries.forEach(([cat, cant]) => {
        const rep = Number(cant) || 1;
        if (!mapaProbs[cat]) mapaProbs[cat] = { categoria: cat, unicos: 0, reportes: 0 };
        mapaProbs[cat].unicos += 1;
        mapaProbs[cat].reportes += rep;
        totalProblemasReales += 1;
        totalReportes += rep;
      });
    } else if (r.motivo) {
      if (!mapaProbs[r.motivo]) mapaProbs[r.motivo] = { categoria: r.motivo, unicos: 0, reportes: 0 };
      mapaProbs[r.motivo].unicos += 1;
      mapaProbs[r.motivo].reportes += 1;
      totalProblemasReales += 1;
      totalReportes += 1;
    }
  });
  const porProblema = Object.values(mapaProbs)
    .sort((a, b) => b.unicos - a.unicos || b.reportes - a.reportes)
    .slice(0, 10);
  resumen.problemas_reales = totalProblemasReales;
  resumen.total_reportes = totalReportes;

  res.json({ resumen, porUbicacion, porTecnico, porProblema });
});

app.get('/api/exportar.xlsx', requerirSesion, async (req, res) => {
  await actualizarBitacoraDrive();
  const anio = fechaAR().slice(0, 4);
  const archivo = path.join(__dirname, 'backups', `Bitacora_Soporte_${anio}.xlsx`);
  if (!fs.existsSync(archivo)) return res.status(404).send('Sin datos para exportar');
  res.download(archivo, `Bitacora_Soporte_${fechaAR()}.xlsx`);
});

// ---------- Rutas HTML / PWA ----------
app.get('/manifest.json', (req, res) => {
  const titulo = leerConfig().titulo_app || 'Pizarrón Soporte';
  res.json({
    name: titulo,
    short_name: titulo.slice(0, 16),
    start_url: '/tablero',
    display: 'standalone',
    background_color: '#0f172a',
    theme_color: '#0f172a'
  });
});

app.use(express.static(path.join(__dirname, 'public'), { index: false }));

app.get(['/', '/tablero', '/qr/:aula', '/puesto/:nombre'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(8080, '0.0.0.0', () => {
  console.log('Pizarrón Soporte corriendo en http://0.0.0.0:8080');
});














