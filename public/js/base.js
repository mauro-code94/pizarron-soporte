// Utilidades y estado compartido
const $ = id => document.getElementById(id);
const ruta = decodeURIComponent(location.pathname);
const esTablero = ruta.startsWith('/tablero');
const rutaQR = (ruta.match(/^\/qr\/(.+)$/) || [])[1] || '';
const rutaPuesto = (ruta.match(/^\/puesto\/(.+)$/) || [])[1] || '';

let usuarioActual = null;
let config = {};

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Texto seguro para usar dentro de onclick="fn('...')"
const arg = v => esc(JSON.stringify(String(v ?? '')));

async function api(url, cuerpo, metodo) {
  const opciones = { cache: 'no-store', method: metodo || (cuerpo ? 'POST' : 'GET') };
  if (cuerpo) Object.assign(opciones, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  try {
    const r = await fetch(url, opciones);
    const datos = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, datos, error: datos.error || 'Error' };
  } catch {
    return { ok: false, status: 0, datos: {}, error: 'No se pudo contactar al servidor' };
  }
}

let relojToast = null;
function toast(mensaje, error = false) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast' + (error ? ' error' : '');
  t.setAttribute('role', 'status');
  t.textContent = mensaje;
  document.body.appendChild(t);
  clearTimeout(relojToast);
  relojToast = setTimeout(() => t.remove(), 4000);
}
const fallo = r => { if (!r.ok) toast(r.error, true); return !r.ok; };

function copiar(texto) {
  // En http (red local) navigator.clipboard no existe
  if (navigator.clipboard) navigator.clipboard.writeText(texto);
  else {
    const t = document.createElement('textarea');
    t.value = texto; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast('Copiado');
}

function cerrarModal() { $('modal-bg').style.display = 'none'; $('modal-cuerpo').innerHTML = ''; }
function mostrarModal(titulo, html, confirmar, obligatorio = false) {
  const bg = $('modal-bg'), ok = $('modal-ok');
  $('modal-titulo').textContent = titulo;
  $('modal-cuerpo').innerHTML = html;
  $('modal-cancelar').style.display = obligatorio ? 'none' : '';
  bg.style.display = 'flex';
  ok.onclick = async () => { if ((await confirmar()) !== false) cerrarModal(); };
  bg.onkeydown = e => {
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); ok.click(); }
    if (e.key === 'Escape' && !obligatorio) cerrarModal();
  };
  $('modal-cuerpo').querySelector('input:not([type="checkbox"]), select')?.focus();
}
