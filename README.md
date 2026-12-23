<div align="center">

# Pizarrón Soporte

**Pedidos de asistencia técnica por QR y un tablero en vivo para el equipo.**

Corre en una computadora de la red local · Sin cuentas para quien pide · Sin servicios pagos

![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-local-003B57?logo=sqlite&logoColor=white)
![Red local](https://img.shields.io/badge/uso-red%20local-2563eb)

<img src="docs/img/tablero.png" alt="Tablero con las columnas Con fecha, Sin fecha y Hoy" width="100%">

</div>

## Cómo funciona

```mermaid
flowchart LR
    A["Escanear QR"] --> B["Marcar el problema"]
    B --> C["Aparece en el tablero"]
    C --> D["Voy"]
    D --> E["Solucionado"]
    E --> F["Bitácora y Excel"]
```

## Para quien pide

Escanea el código del lugar, marca qué falla y envía. La pantalla muestra el estado de su pedido.

<p align="center">
  <img src="docs/img/pedir.png" alt="Formulario en el celular" width="260">
  &nbsp;&nbsp;
  <img src="docs/img/seguir.png" alt="Estado del pedido en el celular" width="260">
</p>

## Para el equipo técnico

| Función | Detalle |
| --- | --- |
| Tablero en vivo | Columnas Hoy, Con fecha y Sin fecha, con aviso sonoro |
| Atención | Voy, Solucionado, Mover y etapas en los pendientes |
| Puestos | Enlace propio por puesto, con prioridad opcional |
| Parte del día | Resumen listo para copiar |
| Métricas | Por ubicación, categoría y técnico |
| Excel | Bitácora para informes |

![Métricas](docs/img/metricas.png)

## Configuración sin tocar código

Nombre del sistema, columnas, ubicaciones con sus QR, categorías, cuentas y puestos se cambian desde **Config**.

<p align="center"><img src="docs/img/configuracion.png" alt="Configuración de ubicaciones y QR" width="640"></p>

*Las capturas usan datos de ejemplo.*

## Instalación

Requiere [Node.js](https://nodejs.org) 22 o superior.

```bash
git clone https://github.com/mauro-code94/pizarron-soporte.git
cd pizarron-soporte
git checkout version-generica
npm ci --ignore-scripts
npm start
```

En Windows también se puede usar `iniciar.bat`.

1. Abrir `http://localhost:8080/tablero` **en la computadora servidor**. La primera vez aparece un asistente: nombre, cuenta de administrador, ubicaciones y categorías.
2. En **Config → General**, cargar la dirección del servidor (`IP:8080`) para que los QR funcionen en celulares.
3. En **Config → Ubicaciones y QR**, imprimir los códigos.

Variables opcionales: `PORT` (puerto) y `PIZARRON_TZ` (zona horaria).

## Cuentas

- Roles: Admin, Técnico y Visitante.
- Las claves que asigna un admin son temporales.
- Cambiar una clave cierra las otras sesiones.
- Clave de admin olvidada, en el servidor: `node restablecer-clave.js admin`

## Datos, respaldos y seguridad

- `pizarron.db`, `config.json`, `usuarios.json`, `.secret` y `backups/` quedan en la carpeta del programa y no se suben a GitHub.
- Para actualizar, reemplazar el código y conservar esos archivos.
- Hay un respaldo automático al iniciar y cada 12 horas; se conservan 30.
- Las contraseñas se guardan cifradas.
- Usa HTTP: está pensado para una red local de confianza. **No exponer a internet sin HTTPS.**

---

Desarrollado por Mauro Adrian Duarte.
