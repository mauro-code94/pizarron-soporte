const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');
const { leerConfig, guardarConfig } = require('./src/config');
const cuentas = require('./src/cuentas');
const tickets = require('./src/tickets');
const reportes = require('./src/reportes');

const PUERTO = Number(process.env.PORT) || 8080;
const app = express();
const server = http.createServer(app);
tickets.conectar(new WebSocketServer({ server }));

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '200kb' }));

// Configuración: lo público no incluye enlaces internos
app.get('/api/public-config', (req, res) => {
  const c = leerConfig();
  const { drive_url, host_qr, puestos, ...publico } = c;
  res.json({ ...publico, importantes: puestos.filter(p => p.importante).map(p => p.nombre.toLowerCase()) });
});
app.get('/api/config', cuentas.requerirSesion, (req, res) => res.json(leerConfig()));
app.post('/api/config', cuentas.requerirRol('admin'), (req, res) => {
  const b = req.body || {};
  if (b.drive_url && !/^https?:\/\//i.test(b.drive_url)) return res.status(400).json({ error: 'La URL debe empezar con http:// o https://' });
  const config = guardarConfig(b);
  tickets.broadcast();
  res.json({ ok: true, config });
});

reportes.router.avisar = tickets.broadcast;
reportes.router.clientes = tickets.conectados;
app.use(cuentas.router, tickets.router, reportes.router);

app.get('/manifest.json', (req, res) => {
  const titulo = leerConfig().titulo_app;
  res.json({ name: titulo, short_name: titulo.slice(0, 16), start_url: '/tablero', display: 'standalone', background_color: '#0f172a', theme_color: '#0f172a' });
});
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.get(['/', '/tablero', '/qr/:ubicacion', '/puesto/:nombre'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const respaldar = () => reportes.ejecutarBackup().catch(err => console.error('Error backup:', err.message));
respaldar();
reportes.actualizarBitacoraDrive();
setInterval(respaldar, 12 * 60 * 60 * 1000);

server.listen(PUERTO, '0.0.0.0', () => console.log(`Pizarrón Soporte corriendo en http://localhost:${PUERTO}/tablero`));
