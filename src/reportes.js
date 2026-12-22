// Excel, respaldos, métricas y bitácora
const fs = require('fs');
const path = require('path');
const os = require('os');
const express = require('express');
const ExcelJS = require('exceljs');
const QRCode = require('qrcode');
const db = require('./db');
const { TZ, BACKUPS, asegurarBackups, fechaAR, parseProblemas, textoProblemas, soloNotas, logAudit } = require('./comun');
const { leerConfig } = require('./config');
const { requerirRol, requerirSesion, leerUsuarios, verificarClave } = require('./cuentas');

const router = express.Router();

// En cola: dos escrituras a la vez pisaban el mismo archivo temporal
let colaBitacora = Promise.resolve();
function actualizarBitacoraDrive() {
  return (colaBitacora = colaBitacora.then(generarBitacora));
}
async function generarBitacora() {
  try {
    const bdir = BACKUPS;
    asegurarBackups();
    const anio = fechaAR().slice(0, 4);
    const archivo = path.join(bdir, `Bitacora_Soporte_${anio}.xlsx`);

    const rows = db.prepare(`SELECT * FROM tickets WHERE estado != 'PODADO' ORDER BY id DESC`).all();
    const wb = new ExcelJS.Workbook();

    // Hoja 1: Bitácora Diaria (1 fila por atención)
    const ws = wb.addWorksheet('Bitácora Diaria', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Fecha', key: 'fecha', width: 13 },
      { header: 'Hora Inicio', key: 'hora_ini', width: 12 },
      { header: 'Hora Cierre', key: 'hora_fin', width: 12 },
      { header: 'Inicia Solicitud', key: 'solicita', width: 22 },
      { header: 'Ubicación', key: 'ubicacion', width: 22 },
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
      { header: 'Ubicación', key: 'ubicacion', width: 22 },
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
      const historial = soloNotas(r.etapas);
      const estadoTxt = r.estado === 'ACTUADO' ? 'Realizado' : 'Pendiente';

      const probs = parseProblemas(r.problemas);
      const hasProbs = Object.keys(probs).length > 0;
      const motivoFinal = hasProbs ? textoProblemas(probs) : r.motivo;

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
  const bdir = BACKUPS;
  asegurarBackups();
  const nombre = sufijo ? `pizarron_${fechaAR()}_${sufijo}.db` : `pizarron_${fechaAR()}.db`;
  await db.backup(path.join(bdir, nombre));
  const viejos = fs.readdirSync(bdir).filter(f => f.startsWith('pizarron_') && f.endsWith('.db')).sort();
  while (viejos.length > 30) {
    fs.unlinkSync(path.join(bdir, viejos.shift()));
  }
}

router.get('/api/sistema', requerirSesion, (req, res) => {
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
    clientesWS: router.clientes?.() ?? 0
  });
});

router.get('/api/qr-img', requerirSesion, async (req, res) => {
  const url = String(req.query.url || '').trim();
  if (!url || url.length > 300) return res.status(400).json({ error: 'URL inválida' });
  const dataUrl = await QRCode.toDataURL(url, { width: 260, margin: 1 });
  res.json({ dataUrl });
});

router.get('/api/parte-diario', requerirSesion, (req, res) => {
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
    const sol = soloNotas(r.etapas).replace(/\n+/g, ' | ');
    const estado = r.estado === 'ACTUADO' ? `✅ ${sol || 'Realizado'} (${r.tecnico || '-'})` : `⏳ Pendiente`;
    return `• [${hora}] ${r.ubicacion} (${r.solicitante || r.origen}): ${r.motivo} → ${estado}`;
  });

  const texto = `📋 BITÁCORA ${leerConfig().titulo_app} — ${fechaFmt}\n` +
    (lineas.length ? lineas.join('\n') : 'Sin registros cargados en el día de hoy.');
  res.json({ texto, total: rows.length });
});

router.get('/api/bitacora', requerirSesion, (req, res) => {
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
      motivo: textoProblemas(probs) || r.motivo,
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
router.get('/api/stats', requerirSesion, (req, res) => {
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
      SUM(CASE WHEN origen IN ('QR', 'Aula QR') THEN 1 ELSE 0 END) AS desde_qr,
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

router.get('/api/exportar.xlsx', requerirSesion, async (req, res) => {
  await actualizarBitacoraDrive();
  const anio = fechaAR().slice(0, 4);
  const archivo = path.join(BACKUPS, `Bitacora_Soporte_${anio}.xlsx`);
  if (!fs.existsSync(archivo)) return res.status(404).send('Sin datos para exportar');
  res.download(archivo, `Bitacora_Soporte_${fechaAR()}.xlsx`);
});

router.post('/api/reset-cero', requerirRol('admin'), async (req, res) => {
  const firmas = Array.isArray(req.body?.firmas) ? req.body.firmas : [];
  if (firmas.length < 3) return res.status(400).json({ error: 'Se requieren 3 firmas válidas (admin/técnico).' });

  const usuarios = leerUsuarios();
  const validados = new Set();
  for (const f of firmas) {
    const u = String(f?.usuario || '').trim().toLowerCase();
    const p = String(f?.password || '');
    const uDb = usuarios[u];
    if (!uDb || uDb.debe_cambiar || (uDb.rol || 'admin') === 'visitante' || !verificarClave(p, uDb.pass)) {
      return res.status(401).json({ error: `Credenciales inválidas o sin permiso para: "${u || 'vacío'}"` });
    }
    validados.add(u);
  }
  if (validados.size < 3) return res.status(400).json({ error: 'Las 3 firmas deben ser de usuarios distintos.' });

  await ejecutarBackup('PRE_RESET');
  db.exec(`DELETE FROM tickets; DELETE FROM sqlite_sequence WHERE name='tickets';`);
  logAudit('RESET_CERO', `firmas=${Array.from(validados).join(',')}`);
  router.avisar();
  await actualizarBitacoraDrive();
  res.json({ ok: true });
});

router.post('/api/backup-ahora', requerirRol('admin'), async (req, res) => {
  await ejecutarBackup();
  await actualizarBitacoraDrive();
  res.json({ ok: true });
});

module.exports = { router, actualizarBitacoraDrive, ejecutarBackup };
