// Usuarios, contraseñas y sesiones del panel. Sin librerías: solo node:crypto y PostgreSQL.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const COSTE = { N: 16384, r: 8, p: 1 };
const LARGO_HASH = 64;
export const HORAS_SESION = 8;
export const MINIMO_CLAVE = 10;

/** Hash de una contraseña con scrypt y una sal aleatoria: «scrypt$N$r$p$sal$hash». */
export function hashClave(clave) {
  const sal = randomBytes(16);
  const hash = scryptSync(String(clave), sal, LARGO_HASH, COSTE);
  return ['scrypt', COSTE.N, COSTE.r, COSTE.p, sal.toString('base64'), hash.toString('base64')].join('$');
}

/** Comprueba una contraseña contra su hash, en tiempo constante. */
export function verificarClave(clave, guardado) {
  const [algoritmo, N, r, p, sal, hash] = String(guardado ?? '').split('$');
  if (algoritmo !== 'scrypt' || !sal || !hash) return false;
  const esperado = Buffer.from(hash, 'base64');
  const calculado = scryptSync(String(clave ?? ''), Buffer.from(sal, 'base64'), esperado.length, { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(calculado, esperado);
}

// Si el usuario no existe se comprueba igualmente contra este hash: así la respuesta tarda lo mismo
// y no se puede averiguar qué usuarios existen midiendo el tiempo.
const HASH_FALSO = hashClave(randomBytes(18).toString('hex'));

const huella = (token) => createHash('sha256').update(token).digest('hex');

/** Crea un usuario o, si ya existe, le cambia nombre, contraseña y rol (y cierra sus sesiones). */
export async function guardarUsuario(db, { usuario, nombre, clave, rol = 'consulta' }) {
  const id = String(usuario ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(id)) throw new Error('El usuario tiene que tener entre 3 y 30 letras, números, puntos o guiones.');
  if (!String(nombre ?? '').trim()) throw new Error('Falta el nombre.');
  if (String(clave ?? '').length < MINIMO_CLAVE) throw new Error(`La contraseña tiene que tener al menos ${MINIMO_CLAVE} caracteres.`);
  if (!['admin', 'consulta'].includes(rol)) throw new Error('El rol tiene que ser «admin» o «consulta».');
  return db.transaction(async (tx) => {
    const antes = await tx.query('SELECT id FROM usuarios WHERE usuario = $1', [id]);
    const r = await tx.query(
      `INSERT INTO usuarios (usuario, nombre, clave_hash, rol) VALUES ($1, $2, $3, $4)
       ON CONFLICT (usuario) DO UPDATE SET nombre = EXCLUDED.nombre, clave_hash = EXCLUDED.clave_hash, rol = EXCLUDED.rol
       RETURNING id`,
      [id, String(nombre).trim(), hashClave(clave), rol],
    );
    await tx.query('DELETE FROM sesiones WHERE usuario_id = $1', [r.rows[0].id]);
    return { id: r.rows[0].id, usuario: id, nuevo: antes.rows.length === 0 };
  });
}

/** Si el usuario y la contraseña son correctos, abre una sesión y devuelve su token. Si no, null. */
export async function iniciarSesion(db, usuario, clave) {
  const id = String(usuario ?? '').trim().toLowerCase();
  const u = (await db.query('SELECT id, nombre, rol, clave_hash FROM usuarios WHERE usuario = $1', [id])).rows[0];
  const correcta = verificarClave(clave, u?.clave_hash ?? HASH_FALSO);
  if (!u || !correcta) return null;
  const token = randomBytes(32).toString('base64url');
  await db.query('DELETE FROM sesiones WHERE caduca < now()');
  await db.query(
    `INSERT INTO sesiones (token_hash, usuario_id, caduca) VALUES ($1, $2, now() + interval '${HORAS_SESION} hours')`,
    [huella(token), u.id],
  );
  return { token, usuario: { usuario: id, nombre: u.nombre, rol: u.rol } };
}

/** El usuario de una sesión que sigue en vigor, o null. */
export async function usuarioDeSesion(db, token) {
  if (!token || !/^[\w-]{30,100}$/.test(token)) return null;
  const r = await db.query(
    `SELECT u.usuario, u.nombre, u.rol FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
     WHERE s.token_hash = $1 AND s.caduca > now()`,
    [huella(token)],
  );
  return r.rows[0] ?? null;
}

export async function cerrarSesion(db, token) {
  if (token) await db.query('DELETE FROM sesiones WHERE token_hash = $1', [huella(String(token))]);
}

export { Limitador } from './limitador.mjs';
