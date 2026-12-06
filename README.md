# Plantilla: de Excel a base de datos (PostgreSQL) con panel web

> **English:** Turns a shop's hand-kept Excel sales file into a PostgreSQL database with a web dashboard. The importer cleans the data on the way in (duplicate customers, repeated rows, totals that don't add up). The schema has related tables, views and a stored function, and the dashboard shows monthly sales, best customers and what to restock, with a read-only SQL console and two user roles. Built with Node.js and PostgreSQL (PGlite), with tests. Live demo, running in your browser with invented data: https://excel-a-base-de-datos.julian-dev-es.workers.dev. The rest of this README is in Spanish.

Para negocios que llevan las ventas, los pedidos o los clientes en un Excel que ya se les queda corto: datos repetidos, nombres escritos de varias formas, totales que no cuadran e informes hechos a mano.

El ejemplo usa la tienda ficticia de café «La Molienda».

## Qué hace

- **Importa el Excel y lo limpia:**
  - unifica clientes escritos de varias formas (tildes, mayúsculas, espacios);
  - entiende importes y fechas escritos como texto;
  - no importa las filas repetidas;
  - rechaza las filas que no se pueden guardar y dice por qué (sin cantidad, producto que no existe, fecha imposible);
  - avisa si un total no coincide con precio × cantidad.
- **Guarda los datos en PostgreSQL**, en cuatro tablas relacionadas: categorías, productos, clientes y pedidos.
- **Se puede reimportar el mismo Excel**: los pedidos que ya estaban no se duplican.
- **Panel web** con las cifras del mes, ventas por producto y por mes, mejores clientes, productos para reponer y el informe de la última importación.
- **Consultas SQL desde el panel**, solo de lectura.
- **Acceso con usuario y contraseña**: sin sesión no se ve ningún dato.

## Acceso al panel

- **Dos roles:** `admin` ve todo y puede lanzar consultas SQL; `consulta` solo ve el panel. El servidor lo comprueba en cada petición, no solo la página.
- **Contraseñas:** se guarda solo el hash (scrypt, con una sal distinta por usuario). Mínimo 10 caracteres.
- **Sesiones:** cookie `HttpOnly` y `SameSite=Strict`. Caducan a las 8 horas y al salir se borran de la base de datos. De cada sesión se guarda el hash del token, no el token.
- **Intentos:** tras 5 fallos seguidos, ese usuario queda bloqueado 15 minutos desde esa dirección. El contador vive en memoria: se pone a cero si se reinicia el servidor.
- **Mismo mensaje y mismo tiempo de respuesta** exista o no el usuario, para no revelar cuáles existen.

Crear un usuario o cambiarle la contraseña (se pide por teclado y no se ve):

```powershell
node crear_usuario.mjs marta "Marta Souto" admin
```

Para probar la demo en local hay dos usuarios de ejemplo en `ejemplo/usuarios-demo.json`. Se crean con:

```powershell
node crear_usuario.mjs --demo
```

Son solo para la demo. En un panel publicado, crea los de verdad y borra ese archivo.

## Lo que garantiza la base de datos

- El importe de cada pedido lo calcula PostgreSQL (columna generada).
- La misma venta no entra dos veces (`UNIQUE`).
- El stock y las cantidades no pueden ser negativos (`CHECK`).
- Un pedido no puede apuntar a un cliente o producto que no existe (claves foráneas).
- `registrar_pedido()` bloquea la fila del producto: dos pedidos a la vez no venden la misma unidad.

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `esquema.sql` | Tablas, índices, vistas (`ventas_por_mes`, `mejores_clientes`, `productos_a_reponer`) y funciones. |
| `lib/limpiar.mjs` | Limpieza de los datos del Excel. Funciones puras. |
| `lib/base.mjs` | Conexión, guardado, resumen del mes y consulta de solo lectura. |
| `importar.mjs` | Lee el Excel (hojas «Productos» y «Ventas») y lo guarda. |
| `lib/acceso.mjs` | Usuarios, hash de contraseñas, sesiones y límite de intentos. |
| `servidor.mjs` + `web/` | El panel web y la página de entrada, sin frameworks. |
| `crear_usuario.mjs` | Crea usuarios o les cambia la contraseña desde la terminal. |
| `generar_excel_ejemplo.py` | Crea el Excel de ejemplo con los fallos típicos de una hoja llevada a mano. |
| `demo-publica/` + `wrangler.jsonc` | La versión estática que se publica como demo (ver más abajo). |
| `pruebas.test.mjs` | 15 pruebas: limpieza, reglas de la base de datos, vistas, funciones, solo lectura y acceso. |

## Probarlo

```powershell
npm install
python generar_excel_ejemplo.py
node importar.mjs ejemplo/ventas-la-molienda.xlsx
node crear_usuario.mjs --demo
node servidor.mjs
```

Abre http://localhost:3210 y entra con uno de los usuarios de `ejemplo/usuarios-demo.json`. Las pruebas se ejecutan con `npm test`.

## Demo pública

👉 https://excel-a-base-de-datos.julian-dev-es.workers.dev

Es una web estática: no hay servidor. PostgreSQL (PGlite) arranca en el navegador de quien la visita, con los datos del Excel de ejemplo ya limpios, y usa las mismas páginas y las mismas consultas (`lib/consultas.mjs`) que el panel real.

- `demo-publica/demo.js` atiende en el navegador las llamadas a `/api/...` que en la instalación real atiende `servidor.mjs`.
- La entrada es de prueba: dos botones entran como administradora o como mostrador. La página lo avisa, y avisa de que nada se guarda.
- Las consultas SQL siguen siendo de solo lectura, y cada visita empieza con los datos intactos.

Construirla y publicarla:

```powershell
node demo-publica/construir.mjs
```

```powershell
npx wrangler deploy
```

Para probarla en local antes de publicar: `node demo-publica/servir.mjs` y abre http://localhost:3220.

## Sobre PostgreSQL en la demo

La demo usa **PGlite**, que es PostgreSQL de verdad empaquetado para ejecutarse sin instalar nada. Los datos se guardan en la carpeta `datos/`.

Para un cliente, el mismo `esquema.sql` y las mismas consultas van en su PostgreSQL (Supabase, Neon o un servidor propio). Solo cambia la conexión de `lib/base.mjs`.

## Para un cliente real

- Pide una copia del Excel y adapta los nombres de las columnas en `importar.mjs`.
- Ejecuta el importador y repasa con el cliente las filas rechazadas antes de darlo por bueno.
- La base de datos y el hosting quedan en sus cuentas.
- Al publicarlo:
  - sírvelo siempre por https y arranca con `COOKIE_SEGURA=1`, para que la cookie de sesión solo viaje cifrada;
  - crea los usuarios reales con `crear_usuario.mjs` y no subas `ejemplo/usuarios-demo.json`;
  - si hay varios servidores o se reinician a menudo, pasa el límite de intentos a la base de datos.
- No incluye «he olvidado mi contraseña» por email: la cambia quien administra con `crear_usuario.mjs`. Si el cliente lo necesita, es un extra (o se usa Supabase Auth, como en Forja Gestión).
