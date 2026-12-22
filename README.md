# Pizarrón Soporte

Sistema de tickets de soporte para empresas: pedidos por QR sin cuenta, pizarrón en vivo para el equipo técnico, historial y exportación a Excel. Corre en una PC de la red local.

## Instalación
Requiere Node.js 22 o superior.

```bash
npm ci --ignore-scripts
npm start
```

En Windows también se puede usar `iniciar.bat`.

Abrí `http://localhost:8080/tablero` **en la PC servidor**. La primera vez aparece un asistente: nombre, cuenta de administrador, ubicaciones y categorías (vienen con un ejemplo).

Desde otros equipos: `http://IP-DEL-SERVIDOR:8080/tablero`. Cargá esa dirección en **Config → General** para que los QR funcionen en celulares.

Variables opcionales: `PORT` (puerto), `PIZARRON_TZ` (zona horaria).

## Cuentas
- Roles: Admin, Técnico y Visitante.
- Las claves que asigna un admin son temporales.
- Cambiar una clave cierra las otras sesiones.
- Clave de admin olvidada, en la PC servidor: `node restablecer-clave.js admin`

## Datos y respaldos
`pizarron.db`, `config.json`, `usuarios.json`, `.secret` y `backups/` quedan en la carpeta del programa y no se suben a GitHub. Para actualizar, reemplazá el código y conservá esos archivos.

## Seguridad
Usa HTTP: está pensado para una red local de confianza. No lo expongas a internet sin HTTPS.
