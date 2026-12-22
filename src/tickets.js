// Tickets: alta, acciones, seguimiento público y sincronización en vivo
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const db = require('./db');
const { sello, hora, parseProblemas, textoProblemas } = require('./comun');
const { COLUMNAS, leerConfig, esImportante } = require('./config');
const { leerSesion, requerirRol } = require('./cuentas');
const { actualizarBitacoraDrive } = require('./reportes');

const router = express.Router();
let wss = null;

function activos() {
  const cfg = leerConfig();
  const orden = { 'CON FECHA': 0, 'SIN FECHA': 1, 'HOY': 2 };
  return db.prepare("SELECT * FROM tickets WHERE estado NOT IN ('ACTUADO', 'PODADO')").all()
    .map(t => ({ ...t, importante: esImportante(cfg, t.solicitante, t.origen) }))
    .sort((a, b) => (orden[a.columna] - orden[b.columna]) || (b.importante - a.importante)
      || String(a.fecha_prog).localeCompare(String(b.fecha_prog)) || (b.id - a.id));
}
function broadcast() {
  if (!wss) return;
  const msg = JSON.stringify({ tipo: 'SYNC', data: activos() });
  wss.clients.forEach(c => {
    const s = leerSesion(c.peticion);
    if (!s || s.debeCambiar) return c.close(4401, 'Sesión vencida');
    if (c.readyState === 1) c.send(msg);
  });
}
function conectar(servidor) {
  wss = servidor;
  wss.on('connection', (ws, req) => {
    const s = leerSesion(req);
    if (!s || s.debeCambiar) return ws.close(4401, 'No autorizado');
    ws.peticion = req;
    ws.send(JSON.stringify({ tipo: 'SYNC', data: activos() }));
  });
}
const cambio = () => { broadcast(); actualizarBitacoraDrive(); };
const conectados = () => wss?.clients.size ?? 0;

const limiteAlta = rateLimit({ windowMs: 5 * 60 * 1000, max: 15, skip: req => Boolean(leerSesion(req)), standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiadas solicitudes seguidas desde este equipo. Soporte ya fue notificado.' } });
const limiteComentario = rateLimit({ windowMs: 5 * 60 * 1000, max: 10, message: { error: 'Demasiados comentarios seguidos.' } });

const enviosRecientes = new Map(); // ip|ubicación -> ms
const ubicacionesPorIp = new Map(); // ip -> Map(ubicación -> ms)
const DOS_HORAS = 2 * 60 * 60 * 1000;
const BLOQUEADAS = ['caca', 'puta', 'puto', 'pelotudo', 'boludo', 'mierda', 'forro', 'concha', 'pija', 'culo'];
const RE_BLOQUEADAS = new RegExp(`(?<!\\p{L})(${BLOQUEADAS.join('|')})s?(?!\\p{L})`, 'u');

function resueltosUltimaHora(ubicacion) {
  return db.prepare("SELECT id, problemas, motivo, t2_cierre FROM tickets WHERE LOWER(ubicacion) = LOWER(?) AND estado = 'ACTUADO' AND t2_cierre >= ? ORDER BY id DESC")
    .all(ubicacion, new Date(Date.now() - 3600000).toISOString());
}

// Reglas anti-abuso para envíos sin sesión. Devuelve [status, cuerpo] si hay que rechazar
function revisarAnonimo(req, ubicacion, motivos) {
  const cfg = leerConfig();
  if (!cfg.ubicaciones.some(u => u.toLowerCase() === ubicacion.toLowerCase())) return [400, { error: 'Esa ubicación no existe. Volvé a escanear el código.' }];
  for (const m of motivos) {
    if (/^otros:/i.test(m)) {
      if (m.slice(6).trim().length < 5) return [400, { error: 'En "Otros", describí el problema (mínimo 5 caracteres).' }];
      if (RE_BLOQUEADAS.test(m.toLowerCase())) return [400, { error: 'Por favor describí el problema de forma respetuosa.' }];
    } else if (!cfg.categorias.includes(m)) return [400, { error: 'La lista de problemas cambió. Recargá la página.' }];
  }
  const pausados = new Set(resueltosUltimaHora(ubicacion).flatMap(r => Object.keys(parseProblemas(r.problemas))));
  if (motivos.some(m => pausados.has(m))) return [429, { error: 'Ese problema se resolvió hace menos de 1 hora. Si continúa, avisá a Soporte.' }];

  const ahora = Date.now(), clave = ubicacion.toLowerCase();
  const usadas = ubicacionesPorIp.get(req.ip) || new Map();
  ubicacionesPorIp.set(req.ip, usadas);
  usadas.forEach((ts, u) => { if (ahora - ts > DOS_HORAS) usadas.delete(u); });
  if (!usadas.has(clave) && usadas.size >= 2) return [429, { error: 'Llegaste al límite de 2 ubicaciones distintas cada 2 horas desde este equipo.' }];
  const resta = 120000 - (ahora - (enviosRecientes.get(`${req.ip}|${clave}`) || 0));
  if (resta > 0) return [429, { error: `Ya recibimos tu reporte. Esperá ${Math.ceil(resta / 1000)} segundos.` }];
  usadas.set(clave, ahora);
  enviosRecientes.set(`${req.ip}|${clave}`, ahora);
  return null;
}

router.post('/api/tickets', limiteAlta, (req, res) => {
  const sesion = leerSesion(req);
  const ubicacion = String(req.body?.ubicacion || '').trim().slice(0, 100);
  const motivos = (Array.isArray(req.body?.motivos) ? req.body.motivos : [])
    .map(m => String(m || '').trim().slice(0, 300)).filter(Boolean).slice(0, 31);
  if (!ubicacion || !motivos.length) return res.status(400).json({ error: 'Indicá la ubicación y al menos un problema.' });
  if (!sesion) {
    const rechazo = revisarAnonimo(req, ubicacion, motivos);
    if (rechazo) return res.status(rechazo[0]).json(rechazo[1]);
  }

  const solicitante = String(req.body?.solicitante || '').trim().slice(0, 100);
  const origen = String(req.body?.origen || 'Web').trim().slice(0, 60);
  const columna = sesion || COLUMNAS.includes(req.body?.columna) ? (COLUMNAS.includes(req.body?.columna) ? req.body.columna : 'HOY') : 'HOY';
  const fecha_prog = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.fecha_prog || '')) ? req.body.fecha_prog : '';
  const hecho = Boolean(sesion && req.body?.ya_realizado);
  const ahora = new Date().toISOString();

  if (!hecho) { // se agrupa con la tarjeta abierta de esa ubicación
    const abierto = db.prepare("SELECT * FROM tickets WHERE LOWER(ubicacion) = LOWER(?) AND columna = ? AND estado NOT IN ('ACTUADO', 'PODADO') ORDER BY id DESC LIMIT 1").get(ubicacion, columna);
    if (abierto) {
      const probs = parseProblemas(abierto.problemas);
      if (!Object.keys(probs).length && abierto.motivo) probs[abierto.motivo] = 1;
      motivos.forEach(m => { probs[m] = (Number(probs[m]) || 0) + 1; });
      const quienes = new Set(String(abierto.solicitante || '').split(',').map(s => s.trim()).filter(Boolean));
      if (solicitante) quienes.add(solicitante);
      db.prepare('UPDATE tickets SET motivo = ?, problemas = ?, solicitante = ? WHERE id = ?')
        .run(textoProblemas(probs), JSON.stringify(probs), [...quienes].join(', '), abierto.id);
      cambio();
      return res.json({ ok: true, id: abierto.id, agrupado: true });
    }
  }
  const probs = {};
  motivos.forEach(m => { probs[m] = (probs[m] || 0) + 1; });
  const info = db.prepare(`INSERT INTO tickets (ubicacion, motivo, problemas, solicitante, origen, columna, fecha_prog, estado, tecnico, ultimo_editor, etapas, t0_creacion, t1_inicio, t2_cierre, min_reaccion, min_total)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    ubicacion, textoProblemas(probs), JSON.stringify(probs), solicitante, origen, columna, fecha_prog,
    hecho ? 'ACTUADO' : 'NUEVO', hecho ? sesion.n : '', sesion ? sesion.n : '',
    hecho ? `${sello()} (${sesion.n}): Realizado` : '', ahora, hecho ? ahora : '', hecho ? ahora : '', hecho ? 0 : null, hecho ? 0 : null);
  cambio();
  res.json({ ok: true, id: Number(info.lastInsertRowid), agrupado: false });
});

router.post('/api/tickets/:id/accion', requerirRol('admin', 'tecnico'), (req, res) => {
  const id = Number(req.params.id);
  const tk = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id);
  if (!tk) return res.status(404).json({ error: 'Ticket no encontrado' });
  const accion = String(req.body?.accion || '');
  const nota = String(req.body?.nota || '').trim().slice(0, 300);
  const destino = String(req.body?.destino || '');
  const fecha_prog = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.fecha_prog || '')) ? req.body.fecha_prog : '';
  const actor = req.usuario.n, ahora = new Date(), iso = ahora.toISOString();
  const minutos = Math.max(0, Math.round((ahora - new Date(tk.t0_creacion)) / 60000));
  const etapa = t => (tk.etapas ? tk.etapas + '\n' : '') + `${sello(ahora)} (${actor}): ${t}`;

  if (accion === 'VOY') {
    db.prepare("UPDATE tickets SET estado='EN_ACTUACION', tecnico=?, ultimo_editor=?, t1_inicio=?, min_reaccion=? WHERE id=?").run(actor, actor, iso, minutos, id);
  } else if (accion === 'ACTUADO') {
    if (!nota) return res.status(400).json({ error: 'Escribí qué solución se realizó' });
    const tecnicos = new Set(String(tk.tecnico || '').split(',').map(s => s.trim()).filter(Boolean));
    tecnicos.add(actor);
    (Array.isArray(req.body?.co_tecnicos) ? req.body.co_tecnicos : []).map(x => String(x).trim()).filter(Boolean).forEach(t => tecnicos.add(t));
    db.prepare("UPDATE tickets SET estado='ACTUADO', tecnico=?, ultimo_editor=?, etapas=?, nota_cierre=?, t2_cierre=?, min_total=? WHERE id=?")
      .run([...tecnicos].join(', '), actor, etapa(`SOLUCIÓN - ${nota}`), nota, iso, minutos, id);
  } else if (accion === 'ETAPA') {
    if (!nota) return res.status(400).json({ error: 'Detalle obligatorio' });
    db.prepare("UPDATE tickets SET estado='EN_ESPERA', ultimo_editor=?, etapas=? WHERE id=?").run(actor, etapa(nota), id);
  } else if (accion === 'MOVER') {
    if (!COLUMNAS.includes(destino)) return res.status(400).json({ error: 'Columna inválida' });
    db.prepare('UPDATE tickets SET columna=?, fecha_prog=?, ultimo_editor=? WHERE id=?').run(destino, destino === 'CON FECHA' ? fecha_prog : '', actor, id);
  } else if (accion === 'PODADO') {
    db.prepare("UPDATE tickets SET estado='PODADO', ultimo_editor=?, etapas=?, t2_cierre=? WHERE id=?").run(actor, etapa(`ELIMINADO - ${nota || 'Sin especificar'}`), iso, id);
  } else return res.status(400).json({ error: 'Acción desconocida' });
  cambio();
  res.json({ ok: true });
});

router.post('/api/ticket-comentario/:id', limiteComentario, (req, res) => {
  const id = Number(req.params.id);
  const comentario = String(req.body?.comentario || '').trim().slice(0, 400);
  if (!id || comentario.length < 3) return res.status(400).json({ error: 'Escribí al menos 3 caracteres.' });
  const t = db.prepare('SELECT estado, comentario_docente FROM tickets WHERE id = ?').get(id);
  if (!t) return res.status(404).json({ error: 'Ticket no encontrado.' });
  if (t.estado !== 'ACTUADO' || t.comentario_docente) return res.status(409).json({ error: 'Este ticket no admite comentarios.' });
  db.prepare('UPDATE tickets SET comentario_docente = ? WHERE id = ?').run(comentario, id);
  actualizarBitacoraDrive();
  res.json({ ok: true });
});

router.get('/api/aula-estado/:ubicacion', (req, res) => {
  const bloqueados = new Set();
  const resueltos_recientes = resueltosUltimaHora(req.params.ubicacion.trim()).map(r => {
    const probs = parseProblemas(r.problemas);
    Object.keys(probs).forEach(k => bloqueados.add(k));
    return { id: r.id, problemas_txt: textoProblemas(probs) || r.motivo, hora: hora(r.t2_cierre) };
  });
  res.json({ bloqueados: [...bloqueados], resueltos_recientes });
});

router.get('/api/ticket-status/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM tickets WHERE id = ?').get(Number(req.params.id) || 0);
  if (!t) return res.status(404).json({ error: 'Ticket no encontrado' });
  const probs = parseProblemas(t.problemas);
  res.json({
    id: t.id, ubicacion: t.ubicacion, estado: t.estado,
    problemas_txt: textoProblemas(probs) || t.motivo,
    reportes: Object.values(probs).reduce((a, n) => a + (Number(n) || 1), 0) || 1,
    en_camino: t.estado === 'EN_ACTUACION',
    resuelto: t.estado === 'ACTUADO' || t.estado === 'PODADO',
    tecnico: t.tecnico || '', nota_cierre: t.nota_cierre || '', comentado: Boolean(t.comentario_docente)
  });
});

module.exports = { router, conectar, conectados, broadcast };
