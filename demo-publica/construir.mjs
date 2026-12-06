// Construye la demo pública (carpeta publico/): una web estática que se puede subir a cualquier hosting.
//   node demo-publica/construir.mjs
//
// Lleva las mismas páginas del panel, las mismas consultas (lib/consultas.mjs) y PostgreSQL (PGlite)
// para ejecutarse en el navegador. Los datos salen del Excel de ejemplo, ya limpio por el importador.
import { copyFile, cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { leerExcel } from '../importar.mjs';
import { limpiarVentas } from '../lib/limpiar.mjs';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const SALIDA = `${RAIZ}publico`;
const PGLITE = `${RAIZ}node_modules/@electric-sql/pglite/dist`;
const EXCEL = `${RAIZ}ejemplo/ventas-la-molienda.xlsx`;

await rm(SALIDA, { recursive: true, force: true });
await mkdir(`${SALIDA}/lib`, { recursive: true });
await mkdir(`${SALIDA}/pglite/fs`, { recursive: true });

// 1. Las páginas del panel, con el archivo de la demo cargado antes que su propio código.
for (const pagina of ['index.html', 'login.html']) {
  const html = await readFile(`${RAIZ}web/${pagina}`, 'utf8');
  await writeFile(`${SALIDA}/${pagina}`, html.replace('</head>', '<meta name="robots" content="noindex">\n<script src="/demo.js"></script>\n</head>'));
}
await copyFile(`${RAIZ}demo-publica/demo.js`, `${SALIDA}/demo.js`);
await writeFile(`${SALIDA}/404.html`, '<!DOCTYPE html><html lang="es"><meta charset="utf-8"><meta name="robots" content="noindex"><title>No existe</title>'
  + '<body style="font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0"><p>Esta página no existe. <a href="/">Volver al panel</a></p></body></html>\n');

// 2. El esquema y las consultas, tal cual los usa el servidor (.js para que cualquier hosting los sirva como JavaScript).
await copyFile(`${RAIZ}esquema.sql`, `${SALIDA}/esquema.sql`);
await copyFile(`${RAIZ}lib/consultas.mjs`, `${SALIDA}/lib/consultas.js`);
await copyFile(`${RAIZ}lib/limitador.mjs`, `${SALIDA}/lib/limitador.js`);

// 3. PostgreSQL para el navegador.
for (const archivo of await readdir(PGLITE)) {
  if (/^(index|pglite|chunk-[\w-]+)\.js$/.test(archivo) || ['pglite.wasm', 'pglite.data'].includes(archivo)) {
    await copyFile(`${PGLITE}/${archivo}`, `${SALIDA}/pglite/${archivo}`);
  }
}
await cp(`${PGLITE}/fs`, `${SALIDA}/pglite/fs`, { recursive: true, filter: (f) => !/\.(cjs|map|d\.ts|d\.cts)$/.test(f) });

// 4. Los datos: el Excel de ejemplo, leído y limpiado por el importador de verdad.
const { productos, ventas } = await leerExcel(EXCEL);
const limpio = limpiarVentas(ventas, productos);
const ahora = new Date();
const dos = (n) => String(n).padStart(2, '0');
const importado = `${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())} ${dos(ahora.getHours())}:${dos(ahora.getMinutes())}:00`;
await writeFile(`${SALIDA}/datos.json`, JSON.stringify({ productos, limpio, archivo: 'ventas-la-molienda.xlsx', filasLeidas: ventas.length, importado }));

// 5. Cabeceras de seguridad (las leen Cloudflare y Netlify).
await writeFile(`${SALIDA}/_headers`, '/*\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: same-origin\n');

console.log(`Demo construida en publico/: ${limpio.pedidos.length} pedidos, ${limpio.clientes.length} clientes, ${productos.length} productos.`);
process.exit(0);
