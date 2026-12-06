// Panel web de la base de datos:  node servidor.mjs   ->  http://localhost:3210
// Servidor mínimo con el módulo http de Node, sin frameworks. Todo el panel va detrás de un login.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { cerrarSesion, HORAS_SESION, iniciarSesion, Limitador, usuarioDeSesion } from './lib/acceso.mjs';
import { abrir } from './lib/base.mjs';
import { aJson, consultar, resumen } from './lib/consultas.mjs';

const WEB = fileURLToPath(new URL('./web/', import.meta.url));
const DATOS = fileURLToPath(new URL('./datos', import.meta.url));

const CABECERAS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};

function responder(res, estado, cuerpo, extra = {}) {
  const html = extra['Content-Type']?.startsWith('text/html');
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', ...CABECERAS, ...extra });
  res.end(html || typeof cuerpo === 'string' ? cuerpo : aJson(cuerpo));
}

async function cuerpoJson(req) {
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new Error('Se esperaba JSON.');
  let texto = '';
  for await (const trozo of req) {
    texto += trozo;
    if (texto.length > 20_000) throw new Error('La petición es demasiado larga.');
  }
  return JSON.parse(texto || '{}');
}

const tokenDe = (req) => /(?:^|;\s*)sesion=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? null;

/**
 * Crea el servidor del panel sobre una base de datos ya abierta.
 * cookieSegura: ponlo a true cuando el panel se sirva por https (en producción, siempre).
 */
export function crearServidor(db, { cookieSegura = false, limitador = new Limitador() } = {}) {
  const cookie = (valor, segundos) =>
    `sesion=${valor}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${segundos}${cookieSegura ? '; Secure' : ''}`;
  const pagina = async (res, archivo) =>
    responder(res, 200, await readFile(WEB + archivo, 'utf8'), { 'Content-Type': 'text/html; charset=utf-8' });

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const ruta = `${req.method} ${url.pathname}`;
    try {
      const token = tokenDe(req);
      const usuario = await usuarioDeSesion(db, token);

      // ---- Sin sesión: solo la página de entrada y el login ----
      if (ruta === 'GET /login') {
        if (usuario) return responder(res, 302, '', { Location: '/' });
        return pagina(res, 'login.html');
      }
      if (ruta === 'POST /api/login') {
        let datos;
        try { datos = await cuerpoJson(req); } catch { return responder(res, 400, { error: 'Petición no válida.' }); }
        const quien = `${req.socket.remoteAddress}|${String(datos.usuario ?? '').trim().toLowerCase()}`;
        const espera = limitador.espera(quien);
        if (espera) {
          return responder(res, 429, { error: `Demasiados intentos. Vuelve a probar en ${Math.ceil(espera / 60)} minutos.` }, { 'Retry-After': String(espera) });
        }
        const sesion = await iniciarSesion(db, datos.usuario, datos.clave);
        if (!sesion) {
          limitador.fallo(quien);
          return responder(res, 401, { error: 'El usuario o la contraseña no son correctos.' });
        }
        limitador.acierto(quien);
        return responder(res, 200, sesion.usuario, { 'Set-Cookie': cookie(sesion.token, HORAS_SESION * 3600) });
      }
      if (ruta === 'POST /api/logout') {
        await cerrarSesion(db, token);
        return responder(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
      }

      // ---- A partir de aquí, todo pide sesión ----
      if (!usuario) {
        if (url.pathname.startsWith('/api/')) return responder(res, 401, { error: 'Tienes que iniciar sesión.' });
        return responder(res, 302, '', { Location: '/login' });
      }
      if (ruta === 'GET /') return pagina(res, 'index.html');
      if (ruta === 'GET /api/yo') return responder(res, 200, usuario);
      if (ruta === 'GET /api/resumen') {
        const mes = url.searchParams.get('mes');
        if (mes && !/^\d{4}-\d{2}$/.test(mes)) return responder(res, 400, { error: 'El mes tiene que ser AAAA-MM.' });
        return responder(res, 200, await resumen(db, mes || undefined));
      }
      if (ruta === 'POST /api/consulta') {
        if (usuario.rol !== 'admin') return responder(res, 403, { error: 'Tu usuario no puede lanzar consultas.' });
        try {
          const { sql } = await cuerpoJson(req);
          return responder(res, 200, await consultar(db, sql));
        } catch (e) {
          return responder(res, 400, { error: e.message });
        }
      }
      return responder(res, 404, { error: 'No existe.' });
    } catch (e) {
      console.error(e);
      return responder(res, 500, { error: 'Error interno.' });
    }
  });
}

// Uso desde la terminal.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const puerto = Number(process.env.PORT ?? 3210);
  const db = await abrir(DATOS);
  const { n } = (await db.query('SELECT count(*)::int AS n FROM usuarios')).rows[0];
  if (!n) console.warn('Aviso: no hay ningún usuario. Crea uno con:  node crear_usuario.mjs');
  crearServidor(db, { cookieSegura: process.env.COOKIE_SEGURA === '1' })
    .listen(puerto, '127.0.0.1', () => console.log(`Panel en http://localhost:${puerto}`));
}
