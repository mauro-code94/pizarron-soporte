// Usuarios, contraseñas, sesiones e instalación inicial
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { RAIZ, logAudit, guardarJSON } = require('./comun');
const { guardarConfig, PLANTILLA } = require('./config');

const ARCHIVO = path.join(RAIZ, 'usuarios.json');
const SECRETO = path.join(RAIZ, '.secret');
const ROLES = ['admin', 'tecnico', 'visitante'];
const MIN_CLAVE = 8;
const DURACION = 30 * 86400;

if (!fs.existsSync(SECRETO)) fs.writeFileSync(SECRETO, crypto.randomBytes(32).toString('hex'));
const SECRET = fs.readFileSync(SECRETO, 'utf8').trim();

function leerUsuarios() {
  if (!fs.existsSync(ARCHIVO)) return {};
  // Si el archivo está dañado se corta con error: nunca se ofrece reinstalar encima
  return JSON.parse(fs.readFileSync(ARCHIVO, 'utf8'));
}
const guardarUsuarios = u => guardarJSON(ARCHIVO, u);
const hayUsuarios = () => Object.keys(leerUsuarios()).length > 0;
const rolDe = u => u.rol || 'admin';
const limpiarUsuario = v => String(v || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);

function cifrar(clave) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(String(clave), salt, 64).toString('hex')}`;
}
function verificarClave(clave, guardado) {
  const [salt, hex] = String(guardado || '').split(':');
  if (!salt || !hex) return false;
  const a = Buffer.from(hex, 'hex');
  const b = crypto.scryptSync(String(clave || ''), salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const firmar = b64 => crypto.createHmac('sha256', SECRET).update(b64).digest('base64url');
function ponerCookie(res, usuario, datos) {
  const b64 = Buffer.from(JSON.stringify({ u: usuario, v: datos.v || 0, exp: Date.now() + DURACION * 1000 })).toString('base64url');
  res.setHeader('Set-Cookie', `pz_session=${b64}.${firmar(b64)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${DURACION}`);
}
// La sesión deja de valer si el usuario se borra o cambia su contraseña (v)
function leerSesion(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)pz_session=([^;]+)/);
  if (!m) return null;
  const [b64, firma] = m[1].split('.');
  if (!b64 || !firma) return null;
  const esperada = Buffer.from(firmar(b64));
  if (Buffer.from(firma).length !== esperada.length || !crypto.timingSafeEqual(Buffer.from(firma), esperada)) return null;
  try {
    const d = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    const u = leerUsuarios()[d.u];
    if (!u || Date.now() > d.exp || (u.v || 0) !== (d.v || 0)) return null;
    return { u: d.u, n: u.nombre, r: rolDe(u), debeCambiar: Boolean(u.debe_cambiar) };
  } catch { return null; }
}

function requerirRol(...roles) {
  return (req, res, next) => {
    const s = leerSesion(req);
    if (!s) return res.status(401).json({ error: 'Sesión requerida' });
    if (s.debeCambiar) return res.status(403).json({ error: 'Primero tenés que cambiar tu contraseña' });
    if (!roles.includes(s.r)) return res.status(403).json({ error: 'Tu perfil no tiene permiso para esta acción' });
    req.usuario = s;
    next();
  };
}
const requerirSesion = requerirRol(...ROLES);

const esLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// Instalación sin navegador (opcional)
if (!hayUsuarios() && process.env.PIZARRON_CLAVE) {
  guardarUsuarios({ admin: { nombre: 'Administrador', rol: 'admin', pass: cifrar(process.env.PIZARRON_CLAVE) } });
}

const limite = rateLimit({ windowMs: 15 * 60 * 1000, max: 12, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiados intentos. Esperá 15 minutos.' } });
const router = express.Router();

router.get('/api/estado', (req, res) => res.json({ instalado: hayUsuarios(), local: esLocal(req) }));

// Solo desde la propia PC servidor, para que nadie de la red se adueñe de una instalación nueva
router.post('/api/instalar', (req, res) => {
  if (hayUsuarios()) return res.status(409).json({ error: 'El sistema ya está instalado' });
  if (!esLocal(req)) return res.status(403).json({ error: 'La instalación se hace desde la computadora servidor' });
  const usuario = limpiarUsuario(req.body?.usuario);
  const nombre = String(req.body?.nombre || '').trim().slice(0, 40);
  const clave = String(req.body?.password || '');
  if (!usuario || !nombre) return res.status(400).json({ error: 'Completá usuario y nombre' });
  if (clave.length < MIN_CLAVE) return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_CLAVE} caracteres` });
  const conEjemplo = req.body?.ejemplo !== false;
  const lineas = v => (Array.isArray(v) && v.length ? v : null);
  guardarConfig({
    titulo_app: req.body?.titulo_app,
    ubicaciones: lineas(req.body?.ubicaciones) || (conEjemplo ? PLANTILLA.ubicaciones : []),
    categorias: lineas(req.body?.categorias) || (conEjemplo ? PLANTILLA.categorias : [])
  });
  const usuarios = { [usuario]: { nombre, rol: 'admin', pass: cifrar(clave) } };
  guardarUsuarios(usuarios);
  ponerCookie(res, usuario, usuarios[usuario]);
  logAudit('INSTALACION', `admin=${usuario}`);
  res.json({ ok: true });
});

router.post('/api/login', limite, (req, res) => {
  const usuario = limpiarUsuario(req.body?.usuario);
  const u = leerUsuarios()[usuario];
  if (!u || !verificarClave(req.body?.password, u.pass)) {
    logAudit('LOGIN_FAIL', `user=${usuario} ip=${req.ip}`);
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
  }
  ponerCookie(res, usuario, u);
  logAudit('LOGIN_OK', `user=${usuario} ip=${req.ip}`);
  res.json({ ok: true });
});

router.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'pz_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

router.get('/api/me', (req, res) => {
  const s = leerSesion(req);
  if (!s) return res.status(401).json({ error: 'Sesión requerida' });
  res.json({ usuario: s.u, nombre: s.n, rol: s.r, debe_cambiar: s.debeCambiar });
});

router.post('/api/cambiar-clave', limite, (req, res) => {
  const s = leerSesion(req);
  if (!s) return res.status(401).json({ error: 'Sesión requerida' });
  const nueva = String(req.body?.nueva || '');
  const usuarios = leerUsuarios();
  const u = usuarios[s.u];
  if (!verificarClave(req.body?.actual, u.pass)) return res.status(400).json({ error: 'Contraseña actual incorrecta' });
  if (nueva.length < MIN_CLAVE) return res.status(400).json({ error: `La nueva contraseña debe tener al menos ${MIN_CLAVE} caracteres` });
  if (nueva === req.body?.actual) return res.status(400).json({ error: 'La nueva contraseña debe ser distinta' });
  u.pass = cifrar(nueva);
  u.v = (u.v || 0) + 1;
  delete u.debe_cambiar;
  guardarUsuarios(usuarios);
  ponerCookie(res, s.u, u);
  logAudit('PASS_CHANGE', `user=${s.u}`);
  res.json({ ok: true });
});

router.get('/api/equipo', requerirRol('admin', 'tecnico'), (req, res) => {
  res.json(Object.entries(leerUsuarios()).filter(([, d]) => rolDe(d) !== 'visitante').map(([usuario, d]) => ({ usuario, nombre: d.nombre })));
});
router.get('/api/usuarios', requerirRol('admin'), (req, res) => {
  res.json(Object.entries(leerUsuarios()).map(([usuario, d]) => ({ usuario, nombre: d.nombre, rol: rolDe(d), pendiente: Boolean(d.debe_cambiar) })));
});

const admins = usuarios => Object.values(usuarios).filter(u => rolDe(u) === 'admin').length;

router.post('/api/usuarios', requerirRol('admin'), (req, res) => {
  const usuario = limpiarUsuario(req.body?.usuario);
  const nombre = String(req.body?.nombre || '').trim().slice(0, 40);
  const clave = String(req.body?.password || '');
  const rol = ROLES.includes(req.body?.rol) ? req.body.rol : 'tecnico';
  if (!usuario || !nombre) return res.status(400).json({ error: 'Completá usuario y nombre' });
  const usuarios = leerUsuarios();
  const actual = usuarios[usuario];
  if (req.body?.nuevo && actual) return res.status(409).json({ error: 'Ya existe un usuario con ese nombre' });
  if ((!actual || clave) && clave.length < MIN_CLAVE) return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_CLAVE} caracteres` });
  if (clave && usuario === req.usuario.u) return res.status(400).json({ error: 'Tu propia clave se cambia desde tu menú de usuario' });
  if (actual && rolDe(actual) === 'admin' && rol !== 'admin' && admins(usuarios) === 1) {
    return res.status(400).json({ error: 'Tiene que quedar al menos un administrador' });
  }
  usuarios[usuario] = { ...actual, nombre, rol };
  if (clave) {
    Object.assign(usuarios[usuario], { pass: cifrar(clave), debe_cambiar: true, v: (actual?.v || 0) + 1 });
    // Un usuario borrado y vuelto a crear no revive sesiones viejas
    if (!actual) usuarios[usuario].v = Math.floor(Date.now() / 1000);
  }
  guardarUsuarios(usuarios);
  logAudit('USER_SAVE', `by=${req.usuario.u} target=${usuario} rol=${rol}`);
  res.json({ ok: true });
});

router.delete('/api/usuarios/:usuario', requerirRol('admin'), (req, res) => {
  const target = limpiarUsuario(req.params.usuario);
  if (target === req.usuario.u) return res.status(400).json({ error: 'No podés eliminar tu propio usuario' });
  const usuarios = leerUsuarios();
  if (!usuarios[target]) return res.status(404).json({ error: 'Usuario no encontrado' });
  delete usuarios[target];
  guardarUsuarios(usuarios);
  logAudit('USER_DEL', `by=${req.usuario.u} target=${target}`);
  res.json({ ok: true });
});

module.exports = { router, leerSesion, requerirRol, requerirSesion, leerUsuarios, guardarUsuarios, verificarClave, cifrar, limpiarUsuario, MIN_CLAVE };
