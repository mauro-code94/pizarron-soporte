// Tablero en vivo, dashboard y bitácora
function parseProbs(p) { try { return JSON.parse(p) || {}; } catch { return {}; } }
const ORDEN_COL = { 'CON FECHA': 0, 'SIN FECHA': 1, 'HOY': 2 };
let equipoLista = [], ticketsCache = [], indiceSeleccionado = 0, tabActual = 'pizarron', idsConocidos = null;
let audioCtx = null, sonidoActivo = false, fotoTickets = '', esperaDash = null;

  function cargarPreferencias() {
    const tema = localStorage.getItem('pz_tema') || 'oscuro';
    const dens = localStorage.getItem('pz_densidad') || 'normal';
    const atajos = localStorage.getItem('pz_atajos') !== '0';
    sonidoActivo = localStorage.getItem('pz_sonido') === '1';
    document.getElementById('pref-tema').value = tema;
    document.getElementById('pref-densidad').value = dens;
    document.getElementById('pref-sonido').checked = sonidoActivo;
    document.getElementById('pref-atajos').checked = atajos;
    aplicarClasesVisuales(tema, dens, atajos);
  }
  function aplicarClasesVisuales(tema, dens, atajos) {
    const c = [];
    if (tema === 'claro') c.push('tema-claro');
    if (tema === 'contraste') c.push('tema-contraste');
    if (dens === 'compacta') c.push('vista-compacta');
    if (dens === 'grande') c.push('vista-grande');
    document.body.className = c.join(' ');
    const bar = document.getElementById('barra-atajos');
    if (bar) bar.style.display = atajos ? 'flex' : 'none';
  }
  function aplicarPreferencias() {
    const tema = document.getElementById('pref-tema').value;
    const dens = document.getElementById('pref-densidad').value;
    const son = document.getElementById('pref-sonido').checked;
    const atajos = document.getElementById('pref-atajos').checked;
    localStorage.setItem('pz_tema', tema); localStorage.setItem('pz_densidad', dens);
    localStorage.setItem('pz_sonido', son ? '1' : '0'); localStorage.setItem('pz_atajos', atajos ? '1' : '0');
    sonidoActivo = son; aplicarClasesVisuales(tema, dens, atajos);
  }
  function toggleMenuUsuario(e) { e.stopPropagation(); document.getElementById('user-dropdown').classList.toggle('abierto'); }
  document.addEventListener('click', e => { const dd = document.getElementById('user-dropdown'); if (dd && !dd.contains(e.target)) dd.classList.remove('abierto'); });

  function aplicarConfiguracionAlTablero() {
    $('app-brand').textContent = config.titulo_app;
    document.title = config.titulo_app;
    [['CON FECHA', 'fecha'], ['SIN FECHA', 'sinfecha'], ['HOY', 'hoy']].forEach(([k, id]) => {
      $('wrap-col-' + id).style.display = config.columnas_activas.includes(k) ? '' : 'none';
      $('tit-col-' + id).textContent = config.nombres_columnas[k];
    });
  }

    function cambiarTab(t) {
    const mapa = {
      pizarron:  { div: 'contenido-pizarron',  btn: 'tab-pizarron' },
      dashboard: { div: 'contenido-dashboard', btn: 'tab-dashboard' },
      bitacora:  { div: 'contenido-bitacora',  btn: 'tab-bitacora' },
      guia:      { div: 'contenido-guia',      btn: 'tab-guia' }
    };
    Object.entries(mapa).forEach(([k, v]) => {
      const elDiv = document.getElementById(v.div);
      const elBtn = document.getElementById(v.btn);
      if (elDiv) elDiv.style.display = (k === t) ? '' : 'none';
      if (elBtn) elBtn.classList.toggle('active', k === t);
    });
    document.documentElement.classList.toggle('en-pizarron', t === 'pizarron');
    tabActual = t;
    if (t === 'dashboard' && typeof cargarDashboard === 'function') cargarDashboard();
    if (t === 'bitacora'  && typeof cargarBitacora  === 'function') cargarBitacora();
  }

  function sonarPorColumna(col) {
    if (!sonidoActivo) return;
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime, osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.frequency.setValueAtTime(col === 'HOY' ? 880 : 587, t); g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    osc.connect(g); g.connect(audioCtx.destination); osc.start(t); osc.stop(t + 0.26);
  }

  function sonarAlertaImportante() {
    if (!sonidoActivo) return;
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const ahora = audioCtx.currentTime;
    [1046.5, 1318.5, 1046.5].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ahora + i * 0.14);
      g.gain.setValueAtTime(0.22, ahora + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, ahora + i * 0.14 + 0.13);
      osc.connect(g); g.connect(audioCtx.destination);
      osc.start(ahora + i * 0.14); osc.stop(ahora + i * 0.14 + 0.14);
    });
  }

    function render(lista) {
    const cols = { 'HOY': '', 'CON FECHA': '', 'SIN FECHA': '' };
    const conteoCol = { 'HOY': 0, 'CON FECHA': 0, 'SIN FECHA': 0 };
    lista.forEach(t => { if (conteoCol[t.columna] !== undefined) conteoCol[t.columna]++; });

    const esVisitante = (usuarioActual?.rol || 'admin') === 'visitante';

    lista.forEach((t, idx) => {
      const esSeleccionada = (idx === indiceSeleccionado);
      const prio = t.importante ? ' prioridad-alta' : '';
      const colLlena = (conteoCol[t.columna] || 0) >= 4;
      const modoCompacto = colLlena && !esSeleccionada;

      const hora = new Date(t.t0_creacion).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
      const cls = (t.estado === 'EN_ACTUACION' ? ' en-curso' : (t.estado === 'EN_ESPERA' ? ' en-espera' : ''))
        + (esSeleccionada ? ' seleccionada' : '')
        + (modoCompacto ? ' compacta' : '') + prio;

      const probs = parseProbs(t.problemas);
      const entries = Object.entries(probs).sort((a, b) => Number(b[1]) - Number(a[1]));

      // Vista compacta (4+ en columna y no seleccionada): solo ubicación + problema más solicitado + contador
      if (modoCompacto) {
        const principal = entries.length ? entries[0][0] : t.motivo;
        const cantPrincipal = entries.length ? Number(entries[0][1]) : 1;
        const extras = Math.max(0, entries.length - 1);

        if (cols[t.columna] !== undefined) {
          cols[t.columna] += `<div class="card${cls}" onclick="indiceSeleccionado=${idx};render(ticketsCache)">
            <div class="card-compact-row">
              <div class="card-compact-title">
                <strong>${esc(t.ubicacion)}</strong> <span style="color:var(--text-muted);">• ${esc(principal)}</span>
              </div>
              <div class="card-compact-badges">
                ${cantPrincipal > 1 ? `<span class="prob-badge">x${cantPrincipal}</span>` : ''}
                ${extras > 0 ? `<span class="tag-mas">+${extras}</span>` : ''}
                ${t.tecnico ? `<span class="tag-tec">🏃 ${esc(t.tecnico.split(',')[0])}</span>` : ''}
              </div>
            </div>
          </div>`;
        }
        return;
      }

      // Vista completa (pocos pedidos en columna o tarjeta seleccionada)
      const probsHtml = entries.length
        ? `<ul class="prob-list">${entries.map(([k, v]) => `<li class="prob-item"><span>${esc(k)}</span>${Number(v) > 1 ? `<span class="prob-badge">x${Number(v)}</span>` : ''}</li>`).join('')}</ul>`
        : `<div style="margin-top:4px;">${esc(t.motivo)}</div>`;

      let btns = '';
      if (!esVisitante) {
        if (t.columna === 'HOY') {
          btns = `${t.estado === 'NUEVO' ? `<button class="b-voy" onclick="act(${t.id},'VOY')">🏃 VOY</button>` : ''}
            <button class="b-ok" onclick="actSolucionado(${t.id})">✅ Solucionado</button>
            <button class="b-fecha" onclick="abrirMover(${t.id},'${t.columna}','${esc(t.fecha_prog || '')}')">⇄ Mover</button>`;
        } else {
          btns = `<button class="b-ok" onclick="actSolucionado(${t.id})">✅ Solucionado</button>
            <button class="b-etapa" onclick="actEtapa(${t.id})">➕ Etapa</button>
            <button class="b-fecha" onclick="abrirMover(${t.id},'${t.columna}','${esc(t.fecha_prog || '')}')">⇄ Mover</button>`;
        }
      }
      if (cols[t.columna] !== undefined) {
        cols[t.columna] += `<div class="card${cls}" onclick="indiceSeleccionado=${idx};render(ticketsCache)">
          <div class="meta">#${t.id} • ${esc(hora)} ${t.fecha_prog ? '• 📅 ' + esc(t.fecha_prog) : ''} • ${esc(t.solicitante || t.origen)}${t.importante ? ' <span class="badge-prioridad">⭐ PRIORIDAD</span>' : ''}</div>
          ${esVisitante ? '' : `<button class="btn-x-card" title="Eliminar ticket" aria-label="Eliminar ticket" onclick="actEliminarTicket(${t.id}, event)">✕</button>`}
          <strong style="font-size:1.12em;">${esc(t.ubicacion)}</strong>
          ${probsHtml}
          <div class="card-detalle-extra">
            ${t.tecnico ? `<div style="color:#fbbf24;">🏃 <b>${esc(t.tecnico)}</b></div>` : ''}
            ${t.ultimo_editor ? `<div class="edit-tag">✏️ Editado por: ${esc(t.ultimo_editor)}</div>` : ''}
            ${t.etapas ? `<pre style="font-size:0.84rem;white-space:pre-wrap;margin:6px 0 0;">${esc(t.etapas)}</pre>` : ''}
          </div>
          ${btns ? `<div class="btns">${btns}</div>` : ''}
        </div>`;
      }
    });
    const scrolls = [...document.querySelectorAll('#board-grid .col')].map(c => c.scrollTop);
    document.getElementById('col-hoy').innerHTML = cols['HOY'] || '<p style="color:var(--text-muted);">Sin urgencias activas</p>';
    document.getElementById('col-fecha').innerHTML = cols['CON FECHA'];
    document.getElementById('col-sinfecha').innerHTML = cols['SIN FECHA'];
    document.querySelectorAll('#board-grid .col').forEach((c, i) => c.scrollTop = scrolls[i]);
    const foto = JSON.stringify(lista);
    if (foto !== fotoTickets && $('contenido-dashboard').offsetParent !== null) {
      clearTimeout(esperaDash);
      esperaDash = setTimeout(cargarDashboard, 300);
    }
    fotoTickets = foto;
  }

  function conectarWS() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
    ws.onopen = () => { $('aviso-red').style.display = 'none'; };
    ws.onclose = e => {
      if (e.code === 4401) return location.reload(); // sesión vencida o contraseña cambiada
      $('aviso-red').style.display = 'block';
      setTimeout(conectarWS, 2000);
    };
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.tipo !== 'SYNC') return;
      const nuevos = idsConocidos === null ? [] : msg.data.filter(t => !idsConocidos.has(t.id));
      if (nuevos.some(t => t.importante)) sonarAlertaImportante();
      else if (nuevos.length) sonarPorColumna(nuevos.some(t => t.columna === 'HOY') ? 'HOY' : nuevos[0].columna);
      idsConocidos = new Set(msg.data.map(t => t.id));
      const idSel = ticketsCache[indiceSeleccionado]?.id;
      ticketsCache = msg.data; // el servidor ya las manda ordenadas
      const pos = ticketsCache.findIndex(t => t.id === idSel);
      indiceSeleccionado = pos >= 0 ? pos : Math.max(0, Math.min(indiceSeleccionado, ticketsCache.length - 1));
      render(ticketsCache);
    };
  }

  async function act(id, accion, extra = {}) {
    fallo(await api(`/api/tickets/${id}/accion`, { accion, ...extra }));
  }

  function actSolucionado(id) {
    const tk = ticketsCache.find(x => x.id === id);
    const otros = equipoLista.filter(t => t.nombre !== usuarioActual?.nombre);
    const chkHtml = otros.length
      ? `<label>¿Participó otro técnico?</label><div class="check-grid">${otros.map(t => `<label><input type="checkbox" class="chk-co-tec" value="${esc(t.nombre)}"> ${esc(t.nombre)}</label>`).join('')}</div>`
      : '';
    mostrarModal(`Cerrar #${id}${tk ? ' — ' + tk.ubicacion : ''}`, `
      <label>¿Qué solución se realizó? <span class="req">*</span></label>
      <input id="m-solucion" maxlength="300" placeholder="Ej: Cambio de cable HDMI / Reinicio de equipo">
      ${chkHtml}
    `, () => {
      const nota = document.getElementById('m-solucion').value.trim();
      if (!nota) return false;
      const co_tecnicos = Array.from(document.querySelectorAll('.chk-co-tec:checked')).map(el => el.value);
      act(id, 'ACTUADO', { nota, co_tecnicos });
    });
  }

  function abrirMover(id, colActual, fechaActual) {
    const hoy = fechaActual || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
    mostrarModal(`Mover #${id}`, `
      <label>Elegí la columna destino <span class="req">*</span></label>
      <select id="m-destino" onchange="document.getElementById('m-wrap-fecha').style.display = this.value === 'CON FECHA' ? 'block' : 'none'">
        <option value="HOY" ${colActual === 'HOY' ? 'selected' : ''}>🔴 HOY (Urgente)</option>
        <option value="CON FECHA" ${colActual === 'CON FECHA' ? 'selected' : ''}>📅 CON FECHA (Programado)</option>
        <option value="SIN FECHA" ${colActual === 'SIN FECHA' ? 'selected' : ''}>📌 SIN FECHA (Recordatorio)</option>
      </select>
      <div id="m-wrap-fecha" style="display:${colActual === 'CON FECHA' ? 'block' : 'none'};">
        <label>Fecha programada <span class="req">*</span></label>
        <input id="m-fecha" type="date" value="${hoy}">
      </div>
    `, () => {
      const destino = document.getElementById('m-destino').value;
      const fecha_prog = destino === 'CON FECHA' ? document.getElementById('m-fecha').value : '';
      if (destino === 'CON FECHA' && !fecha_prog) { alert('Elegí una fecha.'); return false; }
      act(id, 'MOVER', { destino, fecha_prog });
    });
  }
  function actEtapa(id) {
    mostrarModal('Agregar Etapa o Espera', `<label>Detalle</label><input id="m-etapa" maxlength="300">`, () => {
      const nota = document.getElementById('m-etapa').value.trim(); if (!nota) return false; act(id, 'ETAPA', { nota });
    });
  }

  async function verParteDiario() {
    const r = await api('/api/parte-diario');
    if (fallo(r)) return;
    mostrarModal('📋 Resumen Diario', `<textarea id="m-parte-txt" rows="10">${esc(r.datos.texto)}</textarea><p class="ayuda">Confirmar copia el texto.</p>`, () => copiar($('m-parte-txt').value));
  }
  function bajarExcel() { window.location.href = '/api/exportar.xlsx'; }

  function abrirCargaInterna() {
    document.documentElement.classList.remove('en-pizarron');
    $('vista-tv').style.display = 'none';
    ['vista-form', 'bloque-yahecho', 'btn-cancelar', 'bloque-cuando'].forEach(id => { $(id).style.display = 'block'; });
    $('banner-ok').style.display = 'none';
  }
  function cancelarCarga() {
    ['vista-form', 'bloque-yahecho', 'btn-cancelar'].forEach(id => { $(id).style.display = 'none'; });
    $('vista-tv').style.display = '';
    document.documentElement.classList.toggle('en-pizarron', tabActual === 'pizarron');
  }

  function actEliminarTicket(id, e) {
    e.stopPropagation();
    const tk = ticketsCache.find(x => x.id === id);
    mostrarModal(`Eliminar #${id}${tk ? ' — ' + tk.ubicacion : ''}`, `
      <p class="ayuda">Se quita del pizarrón y queda registrado como eliminado por vos.</p>
      <label>Motivo</label>
      <select id="m-elim-motivo"><option>Prueba / Error de carga</option><option>Ticket duplicado</option><option>Falsa alarma / Ya no hace falta</option><option>Sin especificar</option></select>
    `, () => act(id, 'PODADO', { nota: $('m-elim-motivo').value }));
  }

  async function cargarDashboard() {
    const rSys = await fetch('/api/sistema');
    if (rSys.ok) {
      const s = await rSys.json();
      document.getElementById('sys-bar').style.width = s.ramPct + '%';
      document.getElementById('sys-estado').textContent = `🟢 Óptimo (${s.ramPct}%)`;
      document.getElementById('sys-detalle').textContent = `RAM: ${s.ramUsadaMB}/${s.ramTotalMB} MB • Node: ${s.nodeMB} MB • Activo: ${s.uptimeMin} min • Pantallas: ${s.clientesWS}`;
    }
    const r = await fetch(`/api/stats?rango=${document.getElementById('dash-rango').value}`);
    if (!r.ok) return;
    const { resumen, porUbicacion, porTecnico, porProblema = [] } = await r.json();
    document.getElementById('dash-kpis').innerHTML = `
      <div class="kpi-card"><div class="num">${resumen.problemas_reales || 0}</div><div class="lbl">Problemas Reales</div></div><div class="kpi-card"><div class="num" style="color:#a78bfa;">${resumen.total_reportes || 0}</div><div class="lbl">Reportes Totales</div></div>
      <div class="kpi-card"><div class="num" style="color:#10b981;">${resumen.resueltos || 0}</div><div class="lbl">Solucionados</div></div>
      <div class="kpi-card"><div class="num" style="color:#f59e0b;">${resumen.pendientes || 0}</div><div class="lbl">Activos</div></div>
      <div class="kpi-card"><div class="num">${resumen.avg_reaccion ?? '-'} <small>min</small></div><div class="lbl">Reacción Prom.</div></div>`;
    const mU = Math.max(1, ...porUbicacion.map(x => x.cant));
    document.getElementById('dash-ubicaciones').innerHTML = porUbicacion.map(x => `<div class="bar-row"><div>${esc(x.ubicacion)}</div><div class="bar-track"><div class="bar-fill" style="width:${Math.round(x.cant / mU * 100)}%"></div></div><strong>${x.cant}</strong></div>`).join('');
        const mT = Math.max(1, ...porTecnico.map(x => x.cant));
    document.getElementById('dash-tecnicos').innerHTML = porTecnico.map(x => `<div class="bar-row"><div>${esc(x.tecnico)}</div><div class="bar-track"><div class="bar-fill" style="background:#10b981;width:${Math.round(x.cant / mT * 100)}%"></div></div><strong>${x.cant}</strong></div>`).join('');
    const mP = Math.max(1, ...porProblema.map(x => x.unicos));
    document.getElementById('dash-problemas').innerHTML = porProblema.map(x => `<div class="bar-row"><div>${esc(x.categoria)}</div><div class="bar-track"><div class="bar-fill" style="background:#a78bfa;width:${Math.round(x.unicos / mP * 100)}%"></div></div><strong>${x.unicos}</strong> <small>(${x.reportes} rep.)</small></div>`).join('') || '<p style="color:var(--text-muted);">Sin datos</p>';
  }

  let bitData = { diaria: [], detalle: [] };
  let bitHojaActual = 'diaria';

  async function cargarBitacora() {
    const r = await fetch('/api/bitacora').catch(() => null);
    if (!r || !r.ok) {
      document.getElementById('tabla-bitacora').innerHTML = '<tr><td style="padding:16px; color:#f87171;">Iniciá sesión para ver la Bitácora en vivo.</td></tr>';
      return;
    }
    bitData = await r.json();
    renderBitacora();
  }

  function verHojaBitacora(hoja) {
    bitHojaActual = hoja;
    document.getElementById('btn-hoja-diaria').className = hoja === 'diaria' ? 'b-mov' : 'b-podar';
    document.getElementById('btn-hoja-detalle').className = hoja === 'detalle' ? 'b-mov' : 'b-podar';
    renderBitacora();
  }

  function filtrarBitacora() { renderBitacora(); }

  function renderBitacora() {
    const q = (document.getElementById('bit-buscar')?.value || '').toLowerCase();
    const tbl = document.getElementById('tabla-bitacora');
    if (!tbl) return;

    if (bitHojaActual === 'diaria') {
      const filas = bitData.diaria.filter(x =>
        `${x.id} ${x.ubicacion} ${x.motivo} ${x.tecnico} ${x.solicitante} ${x.estado}`.toLowerCase().includes(q)
      );
      tbl.innerHTML = `<tr style="border-bottom:2px solid var(--border-col); text-align:left; color:var(--text-muted);">
        <th style="padding:8px;">#</th><th style="padding:8px;">Fecha</th><th style="padding:8px;">Inicio</th>
        <th style="padding:8px;">Ubicación</th><th style="padding:8px;">Motivo / Problemas</th><th style="padding:8px;">Solución / Comentarios</th><th style="padding:8px;">Técnico(s)</th>
        <th style="padding:8px;">Estado</th><th style="padding:8px;">Reacc.</th><th style="padding:8px;">Total</th>
      </tr>` + filas.map(x => `<tr style="border-bottom:1px solid var(--border-col);">
        <td style="padding:8px;"><strong>#${x.id}</strong></td>
        <td style="padding:8px; white-space:nowrap;">${esc(x.fecha)}</td>
        <td style="padding:8px; white-space:nowrap;">${esc(x.inicio)}</td>
        <td style="padding:8px; font-weight:700;">${esc(x.ubicacion)}</td>
        <td style="padding:8px;">${esc(x.motivo)}</td>
        <td style="padding:8px; white-space:pre-wrap;">${esc(x.etapas)}</td>
        <td style="padding:8px;">${esc(x.tecnico)}</td>
        <td style="padding:8px;">${esc(x.estado)}</td>
        <td style="padding:8px;">${x.min_reaccion !== '' ? x.min_reaccion + 'm' : ''}</td>
        <td style="padding:8px;">${x.min_total !== '' ? x.min_total + 'm' : ''}</td>
      </tr>`).join('');
    } else {
      const filas = bitData.detalle.filter(x =>
        `${x.id} ${x.ubicacion} ${x.categoria} ${x.tecnico} ${x.estado}`.toLowerCase().includes(q)
      );
      tbl.innerHTML = `<tr style="border-bottom:2px solid var(--border-col); text-align:left; color:var(--text-muted);">
        <th style="padding:8px;">#</th><th style="padding:8px;">Fecha</th><th style="padding:8px;">Ubicación</th>
        <th style="padding:8px;">Categoría</th><th style="padding:8px;">Reales</th><th style="padding:8px;">Reportes</th>
        <th style="padding:8px;">Técnico(s)</th><th style="padding:8px;">Estado</th>
      </tr>` + filas.map(x => `<tr style="border-bottom:1px solid var(--border-col);">
        <td style="padding:8px;">#${x.id}</td>
        <td style="padding:8px;">${esc(x.fecha)}</td>
        <td style="padding:8px; font-weight:700;">${esc(x.ubicacion)}</td>
        <td style="padding:8px;">${esc(x.categoria)}</td>
        <td style="padding:8px;">${x.problemas_reales}</td>
        <td style="padding:8px; font-weight:700;">${x.veces_reportado}</td>
        <td style="padding:8px;">${esc(x.tecnico)}</td>
        <td style="padding:8px;">${esc(x.estado)}</td>
      </tr>`).join('');
    }
  }


  document.addEventListener('click', e => { const dd = $('user-dropdown'); if (!dd.contains(e.target)) dd.classList.remove('abierto'); });
  setInterval(() => { if (usuarioActual && $('contenido-dashboard').offsetParent !== null) cargarDashboard(); }, 60000);

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      // Si el foco está dentro de la ventana emergente, ella misma maneja Esc
      if (e.composedPath().some(el => el.id === 'modal-bg')) return;
      const visible = id => document.getElementById(id).style.display === 'flex';

      // Se cierra una sola cosa por cada Esc, de arriba hacia abajo
      if (visible('modal-bg')) {
        // En el login obligatorio "Cancelar" está oculto y no se cierra
        if (document.getElementById('modal-cancelar').style.display !== 'none') cerrarModal();
        return;
      }
      if (visible('admin-bg')) return cerrarAdmin();
      const menu = document.getElementById('user-dropdown');
      if (menu.classList.contains('abierto')) return menu.classList.remove('abierto');
      const volver = document.getElementById('btn-cancelar');
      if (volver.offsetParent !== null) volver.click();
    });
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.target.closest('input, textarea, select')) return;
      // Solo en el Pizarrón, sin ventanas abiertas
      if (!usuarioActual || usuarioActual.rol === 'visitante' || tabActual !== 'pizarron') return;
      if (document.getElementById('vista-tv').style.display === 'none') return;
      if (['modal-bg', 'admin-bg'].some(id => document.getElementById(id).style.display === 'flex')) return;

      const tecla = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const enfocarModal = () => document.querySelector('#modal-cuerpo input:not([type="checkbox"]), #modal-cuerpo select')?.focus();

      if (tecla === 'n') { e.preventDefault(); abrirCargaInterna(); return; }

      if (tecla === 'ArrowUp' || tecla === 'ArrowDown') {
        if (!ticketsCache.length) return;
        e.preventDefault();
        const paso = tecla === 'ArrowDown' ? 1 : -1;
        indiceSeleccionado = (indiceSeleccionado + paso + ticketsCache.length) % ticketsCache.length;
        render(ticketsCache);
        document.querySelector('.card.seleccionada')?.scrollIntoView({ block: 'nearest' });
        return;
      }

      const t = ticketsCache[indiceSeleccionado];
      if (!t) return;
      if (tecla === 'v' && t.columna === 'HOY' && t.estado === 'NUEVO') act(t.id, 'VOY');
      else if (tecla === 'h') { e.preventDefault(); actSolucionado(t.id); enfocarModal(); }
      else if (tecla === 'e' && t.columna !== 'HOY') { e.preventDefault(); actEtapa(t.id); enfocarModal(); }
      else if (tecla === 'f') { e.preventDefault(); abrirMover(t.id, 'CON FECHA', t.fecha_prog || ''); enfocarModal(); }
      else if (tecla === 's' && t.columna !== 'SIN FECHA') act(t.id, 'MOVER', { destino: 'SIN FECHA', fecha_prog: '' });
      else if (tecla === 'u' && t.columna !== 'HOY') act(t.id, 'MOVER', { destino: 'HOY', fecha_prog: '' });
    });
