// Recupera el acceso desde la PC servidor:  node restablecer-clave.js [usuario]
const crypto = require('crypto');
const { leerUsuarios, guardarUsuarios, cifrar, limpiarUsuario } = require('./src/cuentas');

const usuarios = leerUsuarios();
const usuario = limpiarUsuario(process.argv[2]);
if (!usuarios[usuario]) {
  console.log('Uso: node restablecer-clave.js USUARIO');
  console.log('Usuarios existentes: ' + (Object.keys(usuarios).join(', ') || '(ninguno)'));
  process.exit(1);
}
const clave = crypto.randomBytes(9).toString('base64url');
Object.assign(usuarios[usuario], { pass: cifrar(clave), debe_cambiar: true, v: (usuarios[usuario].v || 0) + 1 });
guardarUsuarios(usuarios);
console.log(`Clave temporal de "${usuario}": ${clave}`);
console.log('Se pedirá cambiarla al ingresar.');
