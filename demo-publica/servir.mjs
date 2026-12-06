// Sirve la carpeta publico/ en local para probar la demo antes de publicarla:
//   node demo-publica/servir.mjs   ->  http://localhost:3220
// Imita al hosting: /login sirve login.html y lo que no existe da 404.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('../publico', import.meta.url));
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.data': 'application/octet-stream',
};

createServer(async (req, res) => {
  let ruta = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (ruta.endsWith('/')) ruta += 'index.html';
  if (!extname(ruta)) ruta += '.html';
  const archivo = normalize(join(RAIZ, ruta));
  if (!archivo.startsWith(RAIZ)) { res.writeHead(403).end(); return; }
  try {
    const cuerpo = await readFile(archivo);
    res.writeHead(200, { 'Content-Type': TIPOS[extname(archivo)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(cuerpo);
  } catch {
    res.writeHead(404, { 'Content-Type': TIPOS['.html'] }).end(await readFile(join(RAIZ, '404.html')).catch(() => 'No existe'));
  }
}).listen(3220, '127.0.0.1', () => console.log('Demo en http://localhost:3220'));
