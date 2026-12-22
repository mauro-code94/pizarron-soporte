// Base de datos SQLite y migraciones
const path = require('path');
const Database = require('better-sqlite3');
const { RAIZ } = require('./comun');

const db = new Database(path.join(RAIZ, 'pizarron.db'));
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ubicacion TEXT NOT NULL,
    motivo TEXT NOT NULL,
    problemas TEXT DEFAULT '{}',
    solicitante TEXT DEFAULT '',
    origen TEXT DEFAULT 'Web',
    columna TEXT NOT NULL DEFAULT 'HOY',
    fecha_prog TEXT DEFAULT '',
    estado TEXT NOT NULL DEFAULT 'NUEVO',
    tecnico TEXT DEFAULT '',
    ultimo_editor TEXT DEFAULT '',
    etapas TEXT DEFAULT '',
    t0_creacion TEXT NOT NULL,
    t1_inicio TEXT DEFAULT '',
    t2_cierre TEXT DEFAULT '',
    min_reaccion INTEGER,
    min_total INTEGER
  );
`);

try { db.prepare("ALTER TABLE tickets ADD COLUMN nota_cierre TEXT DEFAULT ''").run(); } catch (e) {}
try { db.prepare("ALTER TABLE tickets ADD COLUMN comentario_docente TEXT DEFAULT ''").run(); } catch (e) {}

const colsExistentes = db.prepare("PRAGMA table_info(tickets)").all().map(c => c.name);
const colsRequeridas = [
  ['ultimo_editor', "TEXT DEFAULT ''"],
  ['t1_inicio', "TEXT DEFAULT ''"],
  ['t2_cierre', "TEXT DEFAULT ''"],
  ['min_reaccion', 'INTEGER'],
  ['min_total', 'INTEGER'],
  ['problemas', "TEXT DEFAULT '{}'"]
];
for (const [col, def] of colsRequeridas) {
  if (!colsExistentes.includes(col)) {
    db.exec(`ALTER TABLE tickets ADD COLUMN ${col} ${def}`);
  }
}

module.exports = db;
