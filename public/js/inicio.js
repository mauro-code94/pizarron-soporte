// Arranque: instalación, ingreso y elección de vista
const EJEMPLO_UBIC = ['Recepción', 'Oficina 1', 'Sala de reuniones', 'Depósito'];
const EJEMPLO_CAT = ['PC / Notebook', 'Impresora', 'Internet / Wi-Fi', 'Teléfono'];

function pasoInicial(n) {
  document.querySelectorAll('#vista-inicio .paso').forEach(p => p.classList.toggle('activo', p.dataset.paso === String(n)));
  $('ini-indicador').textContent = `Paso ${n} de 2`;
  $('ini-atras').style.display = n === 1 ? 'none' : '';
  $('ini-siguiente').textContent = n === 1 ? 'Siguiente' : 'Empezar';
  $('ini-error').textContent = '';
  $('ini-siguiente').onclick = n === 1 ? validarCuenta : instalar;
}
function validarCuenta() {
  const error = !$('ini-nombre').value.trim() || !$('ini-usuario').value.trim() ? 'Completá tu nombre y usuario.'
    : $('ini-clave').value.length < 8 ? 'La contraseña debe tener al menos 8 caracteres.'
      : $('ini-clave').value !== $('ini-clave2').value ? 'Las contraseñas no coinciden.' : '';
  if (error) $('ini-error').textContent = error; else pasoInicial(2);
}
async function instalar() {
  const lineas = id => $(id).value.split('\n').map(x => x.trim()).filter(Boolean);
  const r = await api('/api/instalar', {
    titulo_app: $('ini-titulo').value, nombre: $('ini-nombre').value, usuario: $('ini-usuario').value, password: $('ini-clave').value,
    ubicaciones: lineas('ini-ubicaciones'), categorias: lineas('ini-categorias')
  });
  if (!r.ok) { $('ini-error').textContent = r.error; return; }
  location.href = '/tablero';
}

function abrirLogin() {
  mostrarModal('Ingreso al Sistema', `
    <label>Usuario</label><input id="m-user" autocomplete="username" autocapitalize="none">
    <label>Contraseña</label><input id="m-pass" type="password" autocomplete="current-password">
  `, async () => {
    const r = await api('/api/login', { usuario: $('m-user').value, password: $('m-pass').value });
    if (fallo(r)) return false;
    location.reload();
    return false;
  }, true);
}
async function cerrarSesion() { await api('/api/logout', {}); location.reload(); }

(async function arrancar() {
  const estado = await api('/api/estado');
  if (!estado.ok) { toast(estado.error, true); return setTimeout(arrancar, 3000); }
  if (!estado.datos.instalado) {
    if (!estado.datos.local) { $('vista-pendiente').style.display = 'block'; return; }
    $('ini-ubicaciones').value = EJEMPLO_UBIC.join('\n');
    $('ini-categorias').value = EJEMPLO_CAT.join('\n');
    $('vista-inicio').style.display = 'block';
    return pasoInicial(1);
  }
  const publica = await api('/api/public-config');
  config = publica.datos;
  document.title = config.titulo_app;
  if (!esTablero) return iniciarFormulario();

  const yo = await api('/api/me');
  if (!yo.ok) return abrirLogin();
  usuarioActual = yo.datos;
  if (usuarioActual.debe_cambiar) return abrirCambioClave(true);
  const rol = usuarioActual.rol;
  $('badge-usuario').textContent = `👤 ${usuarioActual.nombre} (${{ admin: 'Admin', tecnico: 'Técnico', visitante: 'Visitante' }[rol]})`;
  if (rol !== 'admin') $('btn-top-admin').style.display = 'none';
  if (rol === 'visitante') ['btn-top-anotar', 'btn-top-parte', 'tab-dashboard'].forEach(id => { $(id).style.display = 'none'; });
  else {
    const equipo = await api('/api/equipo');
    equipoLista = equipo.ok ? equipo.datos : [];
  }
  armarFormulario();
  aplicarConfiguracionAlTablero();
  $('vista-tv').style.display = '';
  document.documentElement.classList.add('en-pizarron');
  cargarPreferencias();
  conectarWS();
})();
