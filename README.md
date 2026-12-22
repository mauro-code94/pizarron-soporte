# Pizarrón Soporte

Sistema web en tiempo real para gestión de tickets de soporte técnico, monitoreo de ubicaciones y seguimiento por QR.

## Características principales
- **Pizarrón en vivo (TV / PC / Móvil):** columnas organizadas (`HOY`, `CON FECHA`, `SIN FECHA`) sincronizadas vía WebSocket.
- **Puestos prioritarios:** los solicitantes marcados como *Importante* quedan destacados arriba del tablero con alerta sonora especial.
- **Solicitudes por QR:** acceso rápido por ubicación sin inicio de sesión, seguimiento de estado en vivo y filtro anti-spam por problema.
- **Dashboard y Bitácora:** métricas operativas, tiempos de reacción, historial filtrable y exportación a Excel (`.xlsx`).
- **Trazabilidad:** registro de técnico interviniente, edición, comentarios de usuarios y descarte/eliminación de tickets con motivo opcional.

## Tecnologías
- **Backend:** Node.js, Express, SQLite, WebSockets
- **Frontend:** HTML5, CSS responsivo (temas Claro / Oscuro / Alto Contraste), JavaScript

## Inicio rápido
1. Instalar dependencias:
   npm install
2. Iniciar el servidor (opcionalmente definiendo la clave inicial):
   $env:PIZARRON_CLAVE = "TuClaveSegura"
   node server.js
3. Abrir en el navegador:
   - Formulario público: http://localhost:8080/
   - Tablero técnico: http://localhost:8080/tablero (si no definís PIZARRON_CLAVE, se genera una clave aleatoria que aparece en la consola al arrancar).
