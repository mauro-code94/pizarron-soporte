// Configuración de la empresa (config.json)
const fs = require('fs');
const path = require('path');
const { RAIZ, guardarJSON } = require('./comun');

const ARCHIVO = path.join(RAIZ, 'config.json');
const COLUMNAS = ['CON FECHA', 'SIN FECHA', 'HOY'];
const NOMBRES = { 'CON FECHA': '📅 CON FECHA', 'SIN FECHA': '📌 SIN FECHA', 'HOY': '🔴 HOY' };

// Plantilla de ejemplo: todo se puede cambiar desde Config
const PLANTILLA = {
  titulo_app: 'SOPORTE TÉCNICO',
  drive_url: '',
  host_qr: '',
  whatsapp: '',
  columnas_activas: COLUMNAS,
  nombres_columnas: NOMBRES,
  ubicaciones: ['Recepción', 'Oficina 1', 'Sala de reuniones', 'Depósito'],
  categorias: ['PC / Notebook', 'Impresora', 'Internet / Wi-Fi', 'Teléfono'],
  puestos: []
};

const texto = (v, max) => String(v ?? '').trim().slice(0, max);
function lista(v, max, largo) {
  const vistos = new Set();
  return (Array.isArray(v) ? v : [])
    .map(x => texto(x, largo))
    .filter(x => x && !vistos.has(x.toLowerCase()) && vistos.add(x.toLowerCase()))
    .slice(0, max);
}

function normalizar(c) {
  const columnas = (Array.isArray(c.columnas_activas) ? c.columnas_activas : []).filter(x => COLUMNAS.includes(x));
  const importantes = new Set((c.puestos_importantes || []).map(x => String(x).toLowerCase())); // formato anterior
  const puestos = (Array.isArray(c.puestos) ? c.puestos : [])
    .map(p => (typeof p === 'string'
      ? { nombre: texto(p, 40), importante: importantes.has(p.trim().toLowerCase()) }
      : { nombre: texto(p?.nombre, 40), importante: Boolean(p?.importante) }))
    .filter(p => p.nombre).slice(0, 100);
  const categorias = lista(c.categorias, 30, 60).filter(x => !/^otros/i.test(x));
  const ubicaciones = lista(c.ubicaciones, 500, 60);
  return {
    titulo_app: texto(c.titulo_app, 40) || PLANTILLA.titulo_app,
    drive_url: /^https?:\/\//i.test(c.drive_url || '') ? texto(c.drive_url, 400) : '',
    host_qr: texto(c.host_qr, 120).replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    whatsapp: String(c.whatsapp || '').replace(/\D/g, '').slice(0, 20),
    columnas_activas: columnas.length ? columnas : ['HOY'],
    nombres_columnas: Object.fromEntries(COLUMNAS.map(k => [k, texto(c.nombres_columnas?.[k], 35) || NOMBRES[k]])),
    ubicaciones: ubicaciones.length ? ubicaciones : PLANTILLA.ubicaciones,
    categorias: categorias.length ? categorias : PLANTILLA.categorias,
    puestos
  };
}

function leerConfig() {
  try {
    return normalizar({ ...PLANTILLA, ...JSON.parse(fs.readFileSync(ARCHIVO, 'utf8')) });
  } catch {
    return normalizar(PLANTILLA);
  }
}
function guardarConfig(cambios) {
  const nuevo = normalizar({ ...leerConfig(), ...cambios });
  guardarJSON(ARCHIVO, nuevo);
  return nuevo;
}
const esImportante = (cfg, ...nombres) => {
  const imp = cfg.puestos.filter(p => p.importante).map(p => p.nombre.toLowerCase());
  return nombres.some(n => imp.includes(String(n || '').replace(/^Puesto:\s*/i, '').trim().toLowerCase()));
};

module.exports = { COLUMNAS, PLANTILLA, leerConfig, guardarConfig, esImportante };
