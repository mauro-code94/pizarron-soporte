// Panel de configuración y cuentas
let seccionAdmin = 'general';

function abrirAdmin() { $('user-dropdown').classList.remove('abierto'); $('admin-bg').style.display = 'flex'; cambiarSeccionAdmin('general'); }
function cerrarAdmin() { $('admin-bg').style.display = 'none'; }

async function cambiarSeccionAdmin(sec) {
  seccionAdmin = sec;
  document.querySelectorAll('.admin-nav button').forEach(b => b.classList.toggle('activo', b.dataset.sec === sec));
  const r = await api('/api/config');
  if (fallo(r)) return;
  config = r.datos;
  SECCIONES[sec]();
}

async function guardar(cambios, mensaje = 'Guardado') {
  const r = await api('/api/config', cambios);
  if (fallo(r)) return false;
  config = r.datos.config;
  aplicarConfiguracionAlTablero();
  armarFormulario();
  toast(mensaje);
  return true;
}
async function guardarYRedibujar(cambios) { if (await guardar(cambios)) SECCIONES[seccionAdmin](); }

const base = () => `${location.protocol}//${config.host_qr || location.host}`;
const enlace = (tipo, nombre) => `${base()}/${tipo}/${encodeURIComponent(nombre)}`;

// Muestra el formulario real tal como lo ve quien pide soporte
const botonPrevia = '<div class="linea"><button class="b-podar" onclick="verPrevia()">👁 Ver como en el celular</button></div>';
const verPrevia = () => mostrarModal('Vista previa', '<iframe class="previa" src="/?previa=1" title="Vista previa del formulario"></iframe>', () => {});

const SECCIONES = {
  general() {
    const cols = [['CON FECHA', 'fecha'], ['SIN FECHA', 'sinfecha'], ['HOY', 'hoy']];
    $('asec').innerHTML = `
      <label>Nombre del sistema</label><input id="cfg-titulo" maxlength="40" value="${esc(config.titulo_app)}">
      <label>Columnas del pizarrón</label>
      ${cols.map(([k, id]) => `<div class="linea"><input type="checkbox" id="chk-${id}" style="flex:0; width:auto;" aria-label="Mostrar ${k}" ${config.columnas_activas.includes(k) ? 'checked' : ''}><input id="nom-${id}" aria-label="Nombre de ${k}" value="${esc(config.nombres_columnas[k])}"></div>`).join('')}
      <label>Dirección del servidor para los QR</label><input id="cfg-host" placeholder="Ej: 192.168.0.10:8080" value="${esc(config.host_qr)}">
      <label>WhatsApp de soporte (opcional, con código de país)</label><input id="cfg-wa" inputmode="numeric" value="${esc(config.whatsapp)}">
      <button class="b-ok" id="cfg-guardar">Guardar cambios</button>`;
    $('cfg-guardar').onclick = () => guardar({
      titulo_app: $('cfg-titulo').value, host_qr: $('cfg-host').value, whatsapp: $('cfg-wa').value,
      columnas_activas: cols.filter(([, id]) => $('chk-' + id).checked).map(([k]) => k),
      nombres_columnas: Object.fromEntries(cols.map(([k, id]) => [k, $('nom-' + id).value]))
    });
  },

  ubicaciones() {
    const local = !config.host_qr && ['localhost', '127.0.0.1'].includes(location.hostname);
    $('asec').innerHTML = `
      ${local ? '<p class="ayuda" style="color:#fbbf24;">Para que los QR funcionen en celulares, cargá la IP del servidor en General.</p>' : ''}
      ${botonPrevia}
      <label>Agregar una</label>
      <div class="linea"><input id="ub-nueva" maxlength="60" placeholder="Ej: Recepción"><button class="b-ok" onclick="agregarUbicacion()">Agregar</button></div>
      <label>Agregar varias por rango</label>
      <div class="linea"><input id="ub-prefijo" maxlength="40" placeholder="Ej: Oficina"><input id="ub-desde" type="number" style="flex:0 1 6rem;" min="0" placeholder="Desde"><input id="ub-hasta" type="number" style="flex:0 1 6rem;" min="0" placeholder="Hasta"><button class="b-ok" onclick="agregarRango()">Crear</button></div>
      <div class="linea"><button class="b-fecha" onclick="imprimirQRs()">Imprimir todos los QR</button></div>
      ${config.ubicaciones.map((u, i) => `<div class="fila"><b>${esc(u)}</b><div class="fila-btns">
        <button class="b-fecha" onclick="verQR(${i})">QR</button>
        <button class="b-podar" onclick="copiar(${arg(enlace('qr', u))})">Copiar enlace</button>
        <button class="b-urg" onclick="quitarDe('ubicaciones', ${i})">Quitar</button></div></div>`).join('')}`;
  },

  categorias() {
    $('asec').innerHTML = `
      <p class="ayuda">"Otros (especificar)" aparece siempre, no hace falta cargarlo.</p>
      ${botonPrevia}
      <div class="linea"><input id="cat-nueva" maxlength="60" placeholder="Ej: Impresora"><button class="b-ok" onclick="agregarCategoria()">Agregar</button></div>
      ${config.categorias.map((c, i) => `<div class="fila"><b>${esc(c)}</b><button class="b-urg" onclick="quitarDe('categorias', ${i})">Quitar</button></div>`).join('')}`;
  },

  async equipo() {
    const r = await api('/api/usuarios');
    if (fallo(r) || seccionAdmin !== 'equipo') return;
    $('asec').innerHTML = `
      <p class="ayuda"><b>Admin:</b> todo. <b>Técnico:</b> opera tickets. <b>Visitante:</b> solo mira.</p>
      <div class="linea" style="justify-content:space-between;"><b>Cuentas</b><button class="b-ok" onclick="editarUsuario()">Agregar usuario</button></div>
      ${r.datos.map(u => `<div class="fila"><div><b>${esc(u.nombre)}</b> <small>(${esc(u.usuario)} · ${esc(u.rol)}${u.pendiente ? ' · debe cambiar la clave' : ''})</small></div><div class="fila-btns">
        <button class="b-podar" onclick="editarUsuario(${arg(u.usuario)}, ${arg(u.nombre)}, ${arg(u.rol)})">Editar</button>
        ${u.usuario !== usuarioActual.usuario ? `<button class="b-urg" onclick="borrarUsuario(${arg(u.usuario)})">Eliminar</button>` : ''}</div></div>`).join('')}
      <div style="margin-top:1rem;"><b>Puestos con enlace propio</b><p class="ayuda">Identifican quién pide, sin contraseña. Los importantes se atienden primero.</p></div>
      <div class="linea"><input id="pu-nuevo" maxlength="40" placeholder="Ej: Gerencia"><button class="b-ok" onclick="agregarPuesto()">Agregar</button></div>
      ${config.puestos.map((p, i) => `<div class="fila${p.importante ? ' imp' : ''}"><div><b>${esc(p.nombre)}</b>${p.importante ? ' <span class="badge-prioridad">⭐ IMPORTANTE</span>' : ''}</div><div class="fila-btns">
        <label style="margin:0;"><input type="checkbox" style="width:auto; margin:0;" ${p.importante ? 'checked' : ''} onchange="marcarPuesto(${i}, this.checked)"> Importante</label>
        <button class="b-podar" onclick="copiar(${arg(enlace('puesto', p.nombre))})">Copiar enlace</button>
        <button class="b-urg" onclick="quitarDe('puestos', ${i})">Quitar</button></div></div>`).join('')}`;
  },

  datos() {
    $('asec').innerHTML = `
      <label>Enlace a la bitácora compartida (Drive u otro)</label><input id="cfg-drive" value="${esc(config.drive_url)}">
      <div class="linea">
        <button class="b-ok" onclick="guardar({ drive_url: $('cfg-drive').value })">Guardar enlace</button>
        <button class="b-fecha" onclick="config.drive_url ? window.open(config.drive_url, '_blank', 'noopener') : toast('Primero guardá el enlace', true)">Abrir</button>
        <button class="b-sinfecha" onclick="backupManual()">Respaldar ahora</button>
        <button class="b-podar" onclick="bajarExcel()">Descargar Excel</button>
      </div>
      <div style="border-top:1px dashed var(--border-col); padding-top:12px; text-align:right;">
        <button class="b-podar" onclick="abrirResetCero()">⚠️ Reiniciar tickets a 0 (3 firmas)</button></div>`;
  }
};

async function agregarA(campo, valores) {
  const actual = config[campo];
  if (valores.length) await guardarYRedibujar({ [campo]: [...actual, ...valores] });
}
const agregarUbicacion = () => agregarA('ubicaciones', [$('ub-nueva').value.trim()].filter(Boolean));
const agregarCategoria = () => agregarA('categorias', [$('cat-nueva').value.trim()].filter(Boolean));
function agregarRango() {
  const nombre = $('ub-prefijo').value.trim(), desde = parseInt($('ub-desde').value, 10), hasta = parseInt($('ub-hasta').value, 10);
  if (!nombre || !(desde >= 0) || !(hasta >= desde) || hasta - desde > 199) return toast('Completá nombre y un rango válido (hasta 200)', true);
  const ancho = Math.max(2, String(hasta).length);
  agregarA('ubicaciones', Array.from({ length: hasta - desde + 1 }, (_, i) => `${nombre} ${String(desde + i).padStart(ancho, '0')}`));
}
function quitarDe(campo, i) {
  const lista = config[campo];
  if (campo !== 'puestos' && lista.length === 1) return toast('Tiene que quedar al menos una', true);
  if (!confirm(`¿Quitar "${lista[i].nombre || lista[i]}"?`)) return;
  guardarYRedibujar({ [campo]: lista.filter((_, n) => n !== i) });
}
function agregarPuesto() {
  const nombre = $('pu-nuevo').value.trim();
  if (nombre) guardarYRedibujar({ puestos: [...config.puestos, { nombre, importante: false }] });
}
const marcarPuesto = (i, importante) => guardarYRedibujar({ puestos: config.puestos.map((p, n) => (n === i ? { ...p, importante } : p)) });

async function datosQR(url) {
  const r = await api('/api/qr-img?url=' + encodeURIComponent(url));
  return fallo(r) ? null : r.datos.dataUrl;
}
async function verQR(i) {
  const u = config.ubicaciones[i], url = enlace('qr', u), img = await datosQR(url);
  if (!img) return;
  mostrarModal(u, `<div style="text-align:center;"><img src="${img}" alt="QR de ${esc(u)}" style="max-width:100%; background:#fff;"><p class="ayuda">${esc(url)}</p><a href="${img}" download="QR_${esc(u)}.png" style="color:var(--accent);">Descargar imagen</a></div>`, () => {});
}
async function imprimirQRs() {
  const ventana = window.open('', '_blank'); // se abre antes de esperar para que no la bloqueen
  if (!ventana) return toast('Permití las ventanas emergentes para imprimir', true);
  let html = '';
  for (const u of config.ubicaciones) {
    const img = await datosQR(enlace('qr', u));
    if (img) html += `<div><h2>${esc(u)}</h2><img src="${img}" alt=""><p>Escaneá para pedir soporte</p></div>`;
  }
  ventana.document.write(`<title>Carteles QR</title><style>body{font-family:sans-serif;display:flex;flex-wrap:wrap;gap:12px;margin:12px}div{border:1px solid #999;border-radius:8px;padding:12px;width:260px;text-align:center;break-inside:avoid}img{width:100%}</style>${html}`);
  ventana.document.close();
  ventana.onload = () => ventana.print();
  setTimeout(() => ventana.print(), 500);
}

function editarUsuario(usuario = '', nombre = '', rol = 'tecnico') {
  const nuevo = !usuario, propio = usuario === usuarioActual.usuario;
  const opciones = [['tecnico', 'Técnico'], ['admin', 'Admin'], ['visitante', 'Visitante']]
    .map(([v, t]) => `<option value="${v}" ${v === rol ? 'selected' : ''}>${t}</option>`).join('');
  mostrarModal(nuevo ? 'Agregar usuario' : `Editar (${usuario})`, `
    ${nuevo ? '<label>Usuario (sin espacios)</label><input id="m-us" autocomplete="off">' : ''}
    <label>Nombre</label><input id="m-nom" value="${esc(nombre)}">
    <label>Rol</label><select id="m-rol">${opciones}</select>
    ${propio ? '' : `<label>${nuevo ? 'Contraseña temporal' : 'Nueva contraseña temporal (opcional)'} (mín. 8)</label><input id="m-cla" type="password" autocomplete="new-password"><p class="ayuda">Se le pedirá cambiarla al ingresar.</p>`}
  `, async () => {
    const r = await api('/api/usuarios', { nuevo, usuario: nuevo ? $('m-us').value : usuario, nombre: $('m-nom').value, rol: $('m-rol').value, password: $('m-cla')?.value || '' });
    if (fallo(r)) return false;
    toast('Usuario guardado');
    SECCIONES.equipo();
  });
}
async function borrarUsuario(u) {
  if (!confirm(`¿Eliminar ${u}?`)) return;
  if (!fallo(await api('/api/usuarios/' + encodeURIComponent(u), null, 'DELETE'))) SECCIONES.equipo();
}
async function backupManual() { if (!fallo(await api('/api/backup-ahora', {}))) toast('Respaldo listo'); }

function abrirResetCero() {
  mostrarModal('⚠️ Reiniciar tickets (triple firma)', `
    <p class="ayuda">Borra todos los tickets (se guarda un respaldo antes). Firman 3 usuarios distintos, admin o técnico.</p>
    ${[1, 2, 3].map(n => `<div class="linea"><input id="rs-u${n}" placeholder="Usuario ${n}"><input id="rs-p${n}" type="password" placeholder="Clave ${n}"></div>`).join('')}
  `, async () => {
    const r = await api('/api/reset-cero', { firmas: [1, 2, 3].map(n => ({ usuario: $('rs-u' + n).value, password: $('rs-p' + n).value })) });
    if (fallo(r)) return false;
    toast('Tickets reiniciados');
  });
}

function abrirCambioClave(obligatorio = false) {
  $('user-dropdown').classList.remove('abierto');
  mostrarModal(obligatorio ? 'Elegí tu contraseña' : 'Cambiar contraseña', `
    ${obligatorio ? '<p class="ayuda">La clave que te dieron es temporal.</p>' : ''}
    <label>Actual</label><input id="m-act" type="password" autocomplete="current-password">
    <label>Nueva (mín. 8)</label><input id="m-nue" type="password" autocomplete="new-password">
    <label>Repetir nueva</label><input id="m-rep" type="password" autocomplete="new-password">
  `, async () => {
    if ($('m-nue').value !== $('m-rep').value) { toast('Las contraseñas no coinciden', true); return false; }
    const r = await api('/api/cambiar-clave', { actual: $('m-act').value, nueva: $('m-nue').value });
    if (fallo(r)) return false;
    if (obligatorio) location.reload();
    else toast('Contraseña actualizada. Se cerraron las demás sesiones.');
  }, obligatorio);
}
