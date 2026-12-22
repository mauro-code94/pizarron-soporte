// Utilidades compartidas
const path = require('path');
const fs = require('fs');

const TZ = process.env.PIZARRON_TZ || 'America/Argentina/Buenos_Aires';
const RAIZ = path.join(__dirname, '..');
const BACKUPS = path.join(RAIZ, 'backups');

function asegurarBackups() {
  if (!fs.existsSync(BACKUPS)) fs.mkdirSync(BACKUPS, { recursive: true });
}
function logAudit(evento, detalle = '') {
  try {
    asegurarBackups();
    const fecha = new Date().toLocaleString('es-AR', { timeZone: TZ });
    fs.appendFileSync(path.join(BACKUPS, 'auditoria.log'), `[${fecha}] ${evento} ${detalle}\n`);
  } catch {}
}
// Escritura atómica: un corte de luz no deja el archivo a medias
function guardarJSON(archivo, datos) {
  fs.writeFileSync(archivo + '.tmp', JSON.stringify(datos, null, 2));
  fs.renameSync(archivo + '.tmp', archivo);
}
const fechaAR = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: TZ });
const hora = iso => (iso ? new Date(iso).toLocaleTimeString('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '');
const dia = iso => (iso ? new Date(iso).toLocaleDateString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
const sello = (d = new Date()) => d.toLocaleString('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function parseProblemas(str) {
  try {
    const o = JSON.parse(str || '{}');
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch { return {}; }
}
const textoProblemas = obj => Object.entries(obj).map(([k, v]) => (Number(v) > 1 ? `${k} x${v}` : k)).join(' | ');
// Quita "fecha (autor):" para dejar solo lo que se hizo
const soloNotas = etapas => String(etapas || '').replace(/^\d{2}\/\d{2},.*?\([^)]*\):\s*(?:SOLUCIÓN\s*-\s*)?/gm, '').trim();

module.exports = { TZ, RAIZ, BACKUPS, asegurarBackups, logAudit, guardarJSON, fechaAR, hora, dia, sello, parseProblemas, textoProblemas, soloNotas };
