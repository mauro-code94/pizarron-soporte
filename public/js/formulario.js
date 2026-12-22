// Formulario público y seguimiento del ticket
let ubicacionQR = '', puesto = '', puestoImportante = false, enviando = false, relojEstado = null;
const CLAVE_TICKET = 'pz_ticket';

function mostrarErrorForm(msg) { $('banner-err').textContent = msg; $('banner-err').style.display = msg ? 'block' : 'none'; }
function toggleOtro() {
  const otro = $('chk-otros')?.checked;
  $('bloque-otro').style.display = otro ? 'block' : 'none';
  if (otro) $('f-motivo-otro').focus();
}

// Acepta también los QR viejos, que usaban guiones en vez de espacios
function buscarEn(lista, valor) {
  const v = valor.toLowerCase();
  return lista.find(x => x.toLowerCase() === v) || lista.find(x => x.toLowerCase() === v.replace(/-/g, ' ')) || valor.replace(/-/g, ' ');
}

function armarFormulario() {
  const elegida = $('f-ubicacion').value;
  $('f-ubicacion').innerHTML = '<option value="">Seleccionar...</option>' + config.ubicaciones.map(u => `<option>${esc(u)}</option>`).join('');
  $('f-ubicacion').value = elegida;
  $('f-categorias-grid').innerHTML = config.categorias.map(c => `<label><input type="checkbox" class="chk-cat" value="${esc(c)}"> ${esc(c)}</label>`).join('')
    + '<label><input type="checkbox" class="chk-cat" id="chk-otros" value="Otros" onchange="toggleOtro()"> Otros (especificar)</label>';
}

function iniciarFormulario() {
  armarFormulario();
  $('vista-form').style.display = 'block';
  $('f-columna').onchange = e => { $('bloque-fecha').style.display = e.target.value === 'CON FECHA' ? 'block' : 'none'; };
  $('f-ubicacion').onchange = actualizarBloqueo;
  if (rutaQR) {
    ubicacionQR = buscarEn(config.ubicaciones, rutaQR);
    $('titulo-form').textContent = 'Soporte Técnico · Solicitud de Asistencia';
    $('banner-qr').textContent = `📍 ${ubicacionQR}`;
    $('banner-qr').style.display = 'block';
    $('bloque-ubicacion').style.display = 'none';
    $('bloque-solicitante').style.display = 'none';
    Object.assign($('btn-enviar'), { textContent: '🚨 Solicitar Soporte', className: 'b-urg' });
  } else if (rutaPuesto) {
    puesto = rutaPuesto.replace(/-/g, ' ');
    // Cada puesto recuerda su ubicación para no elegirla todas las veces
    $('f-ubicacion').value = localStorage.getItem('pz_ubic:' + puesto) || '';
    puestoImportante = (config.importantes || []).includes(puesto.toLowerCase());
    const banner = $('banner-qr');
    banner.style.display = 'block';
    $('bloque-solicitante').style.display = 'none';
    if (puestoImportante) {
      $('vista-form').classList.add('puesto-vip');
      $('titulo-form').textContent = 'Soporte Técnico · Atención Prioritaria';
      banner.classList.add('banner-vip');
      banner.innerHTML = `⭐ Puesto Prioritario: ${esc(puesto)}<small>Tu solicitud ingresa con prioridad y alerta especial al equipo de Soporte.</small>`;
      Object.assign($('btn-enviar'), { textContent: '⭐ Enviar Solicitud Prioritaria', className: 'btn-vip' });
    } else {
      banner.textContent = `🏢 Puesto: ${puesto}`;
      banner.style.background = '#1e3a8a';
    }
  }
  if (location.search.includes('previa')) { $('btn-enviar').disabled = true; return; }
  const guardado = localStorage.getItem(CLAVE_TICKET);
  if (guardado) seguirTicket(guardado);
  actualizarBloqueo();
}

async function actualizarBloqueo() {
  const ubic = ubicacionQR || $('f-ubicacion').value;
  if (!ubic || esTablero) return;
  const r = await api('/api/aula-estado/' + encodeURIComponent(ubic));
  if (!r.ok) return;
  const aviso = $('aviso-resueltos-1h'), recientes = r.datos.resueltos_recientes;
  aviso.style.display = recientes.length ? 'block' : 'none';
  aviso.innerHTML = 'ℹ️ Ya se solucionó aquí en la última hora:<br>'
    + recientes.map(x => `• <strong>${esc(x.problemas_txt)}</strong> (Ticket #${x.id}, ${esc(x.hora)})`).join('<br>')
    + '<br>Podés reportar un problema distinto.';
  const bloqueados = new Set(r.datos.bloqueados);
  document.querySelectorAll('.chk-cat').forEach(chk => {
    chk.disabled = bloqueados.has(chk.value);
    if (chk.disabled) chk.checked = false;
    chk.closest('label').style.opacity = chk.disabled ? '.42' : '1';
  });
}

async function enviar() {
  mostrarErrorForm('');
  const interno = esTablero;
  const ubicacion = ubicacionQR || $('f-ubicacion').value;
  const marcadas = [...document.querySelectorAll('.chk-cat:checked')].map(el => el.value);
  const otro = $('f-motivo-otro').value.trim();
  if (marcadas.includes('Otros') && otro.length < 5) return mostrarErrorForm('En "Otros", describí el problema (mínimo 5 caracteres).');
  if (!ubicacion || !marcadas.length) return mostrarErrorForm('Indicá la ubicación y marcá al menos un problema.');
  const columna = interno ? $('f-columna').value : 'HOY';
  const fecha_prog = interno ? $('f-fecha').value : '';
  if (columna === 'CON FECHA' && !fecha_prog) return mostrarErrorForm('Elegí una fecha.');
  if (enviando) return;
  enviando = true;
  const r = await api('/api/tickets', {
    ubicacion, columna, fecha_prog,
    motivos: marcadas.map(v => (v === 'Otros' ? `Otros: ${otro}` : v)),
    solicitante: ubicacionQR ? '' : (puesto || $('f-solicitante').value),
    origen: ubicacionQR ? 'QR' : (puesto ? `Puesto: ${puesto}` : 'Web'),
    ya_realizado: $('f-yahecho').checked
  });
  enviando = false;
  if (!r.ok) return mostrarErrorForm(r.error);
  document.querySelectorAll('.chk-cat').forEach(el => { el.checked = false; });
  $('f-motivo-otro').value = '';
  $('f-yahecho').checked = false;
  toggleOtro();
  if (interno) return cancelarCarga();
  if (puesto) localStorage.setItem('pz_ubic:' + puesto, ubicacion);
  localStorage.setItem(CLAVE_TICKET, r.datos.id);
  seguirTicket(r.datos.id);
}

function volverAlFormulario() {
  clearInterval(relojEstado);
  localStorage.removeItem(CLAVE_TICKET);
  $('banner-ok').style.display = 'none';
  $('form-campos').style.display = 'block';
  actualizarBloqueo();
}

const ESTADOS = {
  cola: { fondo: '#78350f', borde: '#f59e0b', icono: '⏳', titulo: 'Solicitud recibida' },
  camino: { fondo: '#1e3a8a', borde: '#38bdf8', icono: '🏃‍♂️', titulo: 'Soporte en camino' },
  resuelto: { fondo: '#065f46', borde: '#34d399', icono: '✅', titulo: '¡Problema resuelto!' },
  cerrado: { fondo: '#065f46', borde: '#34d399', icono: '✅', titulo: 'Solicitud cerrada' }
};

function seguirTicket(id) {
  clearInterval(relojEstado);
  const consultar = async () => {
    const r = await api('/api/ticket-status/' + encodeURIComponent(id));
    if (r.status === 404) return volverAlFormulario();
    if (!r.ok) return;
    const st = r.datos;
    const clave = st.estado === 'PODADO' ? 'cerrado' : st.resuelto ? 'resuelto' : st.en_camino ? 'camino' : 'cola';
    const e = ESTADOS[clave];
    const banner = $('banner-ok');
    banner.style.display = 'block';
    $('form-campos').style.display = 'none';
    banner.style.background = e.fondo;
    banner.style.borderColor = e.borde;
    $('ok-icono').textContent = e.icono;
    $('ok-titulo').textContent = e.titulo;
    $('ok-ticket-num').textContent = `Ticket #${st.id}`;
    $('ok-ticket-num').style.display = 'inline-block';
    $('ok-ticket-num').style.color = e.fondo;
    $('ok-resumen').textContent = `${st.ubicacion} • ${st.problemas_txt} • ${st.reportes} reporte(s)`;
    $('ok-criterio').style.display = clave === 'cola' ? 'block' : 'none';
    const ahora = new Date().toLocaleTimeString('es-AR');
    if (!st.resuelto) {
      $('ok-subtitulo').textContent = st.en_camino ? `${st.tecnico || 'Un técnico'} ya salió hacia el lugar.` : 'Ya avisamos al equipo de Soporte Técnico.';
      $('ok-timer').innerHTML = `${st.en_camino ? 'Por favor aguardá un momento.' : 'En cola de atención.'}<br><small>Actualizando en vivo • ${ahora}</small>`;
      return;
    }
    clearInterval(relojEstado);
    localStorage.removeItem(CLAVE_TICKET);
    $('ok-subtitulo').textContent = st.tecnico ? `Atendido por: ${st.tecnico}` : 'Soporte cerró la solicitud.';
    const nota = st.nota_cierre ? `<div style="margin:10px 0; padding:10px; background:rgba(0,0,0,.28); border-radius:8px; text-align:left;">📝 <strong>Observación:</strong> ${esc(st.nota_cierre)}</div>` : '';
    const caja = clave === 'cerrado' ? '' : st.comentado ? '<div style="margin:10px 0;">✓ Comentario enviado. ¡Gracias!</div>' : `
      <div style="margin:12px 0; text-align:left;">
        <label style="font-size:.85rem;">¿Cómo fue la atención? (opcional)</label>
        <textarea id="txt-comentario" rows="2" maxlength="400"></textarea>
        <button class="b-ok" onclick="enviarComentario(${st.id})">Enviar comentario</button>
      </div>`;
    const wa = config.whatsapp ? `<div style="margin-top:12px; font-size:.78rem;">¿El problema persiste? <a style="color:#a7f3d0;" target="_blank" rel="noopener" href="https://wa.me/${esc(config.whatsapp)}?text=${encodeURIComponent(`Hola Soporte, consulta sobre el Ticket #${st.id} (${st.ubicacion}).`)}">Avisar por WhatsApp</a></div>` : '';
    $('ok-timer').innerHTML = `${nota}${caja}<button class="b-ok" style="background:rgba(255,255,255,.14); color:#fff; border:1px solid rgba(255,255,255,.3);" onclick="volverAlFormulario()">Reportar un problema distinto</button>${wa}`;
  };
  relojEstado = setInterval(consultar, 3000);
  consultar();
}

async function enviarComentario(id) {
  const r = await api('/api/ticket-comentario/' + id, { comentario: $('txt-comentario').value.trim() });
  if (fallo(r)) return;
  $('txt-comentario').parentElement.innerHTML = '✓ Comentario enviado. ¡Gracias!';
}
