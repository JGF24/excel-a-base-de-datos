// Conexión a la base de datos y operaciones que comparten el importador, el panel y las pruebas.
//
// La demo usa PGlite: PostgreSQL de verdad, empaquetado para ejecutarse sin instalar nada.
// Para un cliente, el mismo esquema.sql y las mismas consultas van en su PostgreSQL
// (Supabase, Neon, un servidor propio…) cambiando solo esta conexión.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const ZONA_HORARIA = /^[\w/+-]+$/.test(process.env.ZONA_HORARIA ?? '') ? process.env.ZONA_HORARIA : 'Europe/Madrid';

/** Abre la base de datos (en la carpeta dada, o en memoria si no se pasa) y crea las tablas si faltan. */
export async function abrir(carpeta) {
  const db = carpeta ? new PGlite(carpeta) : new PGlite();
  // Las horas (importaciones, pedidos nuevos) en la hora del negocio, no en UTC.
  await db.exec(`SET TIME ZONE '${ZONA_HORARIA}'`);
  await db.exec(await readFile(`${RAIZ}/esquema.sql`, 'utf8'));
  return db;
}

export { consultar, guardar, resumen } from './consultas.mjs';
