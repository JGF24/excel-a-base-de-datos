// node --test pruebas.test.mjs
// Prueba la limpieza (funciones puras) y la base de datos de verdad (PostgreSQL en memoria con PGlite).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { guardarUsuario, hashClave, iniciarSesion, Limitador, usuarioDeSesion, verificarClave } from './lib/acceso.mjs';
import { abrir, consultar, guardar, resumen } from './lib/base.mjs';
import { crearServidor } from './servidor.mjs';
import { clave, fecha, limpiarVentas, mejorNombre, numero } from './lib/limpiar.mjs';
import { importar } from './importar.mjs';

const productos = [
  { sku: 'CAF-01', nombre: 'Café Etiopía 250 g', categoria: 'Café', precio: 11.5, stock: 3, minimo: 6 },
  { sku: 'TE-01', nombre: 'Té verde sencha', categoria: 'Té', precio: 7.2, stock: 18, minimo: 5 },
];
const venta = (extra) => ({ fila: 2, fecha: '15/11/2026 10:30', cliente: 'Ana López', producto: 'Café Etiopía 250 g', cantidad: 2, total: 23, estado: 'Enviado', ...extra });

test('clave: iguala tildes, mayúsculas y espacios', () => {
  assert.equal(clave('  ANA   López '), 'ana lopez');
  assert.equal(clave('Xoán Varela'), clave('xoan varela'));
  assert.equal(clave(null), '');
});

test('numero: entiende importes escritos como texto', () => {
  assert.equal(numero('9,90 €'), 9.9);
  assert.equal(numero('1.234,50'), 1234.5);
  assert.equal(numero(7.2), 7.2);
  assert.equal(numero('abc'), null);
  assert.equal(numero(''), null);
});

test('fecha: acepta fechas de Excel y de texto, y rechaza las imposibles', () => {
  assert.equal(fecha(new Date(Date.UTC(2026, 10, 15, 10, 30))), '2026-11-15 10:30:00');
  assert.equal(fecha('15/11/2026 10:30'), '2026-11-15 10:30:00');
  assert.equal(fecha('2026-11-15'), '2026-11-15 00:00:00');
  assert.equal(fecha('31/11/2026 10:00'), null);
  assert.equal(fecha('mañana'), null);
  assert.equal(fecha(null), null);
});

test('mejorNombre: gana la forma más usada y, si empatan, la bien escrita', () => {
  assert.equal(mejorNombre(['ana lopez', 'Ana López', 'Ana López']), 'Ana López');
  assert.equal(mejorNombre(['ANA LOPEZ', 'Ana López']), 'Ana López');
  assert.equal(mejorNombre([' Ana  López ']), 'Ana López');
});

test('limpiarVentas: unifica clientes, quita repetidas y explica cada rechazo', () => {
  const r = limpiarVentas([
    venta({ fila: 2 }),
    venta({ fila: 3, cliente: ' ana lopez', producto: 'TÉ VERDE SENCHA ', cantidad: '1', total: '7,20 €', estado: 'pendiente' }),
    venta({ fila: 4 }),                                   // repetida
    venta({ fila: 5, cantidad: null }),
    venta({ fila: 6, producto: 'Cafetera italiana' }),
    venta({ fila: 7, fecha: '31/11/2026' }),
    venta({ fila: 8, cliente: '  ' }),
    venta({ fila: 9, fecha: '16/11/2026', total: 20 }),   // total mal sumado
  ], productos);
  assert.equal(r.pedidos.length, 3);
  assert.equal(r.repetidas, 1);
  assert.deepEqual(r.clientes, [{ clave: 'ana lopez', nombre: 'Ana López' }]);
  assert.equal(r.formasDistintas, 2);
  assert.deepEqual(r.rechazadas.map((x) => x.fila), [5, 6, 7, 8]);
  assert.match(r.rechazadas[1].motivo, /Cafetera italiana/);
  assert.equal(r.avisos.length, 1);
  assert.equal(r.avisos[0].fila, 9);
  assert.deepEqual(r.pedidos[1], { fecha: '2026-11-15 10:30:00', claveCliente: 'ana lopez', sku: 'TE-01', cantidad: 1, precio: 7.2, estado: 'Pendiente' });
});

async function baseConDatos() {
  const db = await abrir();
  const limpio = limpiarVentas([
    venta({ fila: 2 }),
    venta({ fila: 3, cliente: 'Brais Otero', producto: 'Té verde sencha', cantidad: 3, total: 21.6, fecha: '20/11/2026 12:00' }),
    venta({ fila: 4, cliente: 'ana lopez', fecha: '02/12/2026 09:00', cantidad: 1, total: 11.5, estado: 'Pendiente' }),
  ], productos);
  const informe = await guardar(db, { productos, limpio, archivo: 'prueba.xlsx', filasLeidas: 3 });
  return { db, limpio, informe };
}

test('base de datos: guarda, calcula el importe y no duplica al reimportar', async () => {
  const { db, limpio, informe } = await baseConDatos();
  assert.equal(informe.pedidosNuevos, 3);
  const r = await db.query('SELECT sum(importe)::float8 AS total, count(*)::int AS n FROM pedidos');
  assert.deepEqual(r.rows[0], { total: 56.1, n: 3 });

  const otra = await guardar(db, { productos, limpio, archivo: 'prueba.xlsx', filasLeidas: 3 });
  assert.equal(otra.pedidosNuevos, 0);
  assert.equal(otra.yaEstaban, 3);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM pedidos')).rows[0].n, 3);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM clientes')).rows[0].n, 2);
  await db.close();
});

test('base de datos: las reglas las hace cumplir PostgreSQL', async () => {
  const { db } = await baseConDatos();
  await assert.rejects(db.query("UPDATE productos SET stock = -1 WHERE sku = 'CAF-01'"), /check/i);
  await assert.rejects(db.query('INSERT INTO pedidos (fecha, cliente_id, producto_id, cantidad, precio_unidad) VALUES (now(), 1, 1, 0, 5)'), /check/i);
  await assert.rejects(db.query('INSERT INTO pedidos (fecha, cliente_id, producto_id, cantidad, precio_unidad) VALUES (now(), 999, 1, 1, 5)'), /foreign key|violates/i);
  await db.close();
});

test('resumen del mes y vistas', async () => {
  const { db } = await baseConDatos();
  const r = await resumen(db, '2026-11');
  assert.equal(r.kpis.pedidos, 2);
  assert.equal(r.kpis.ventas, 44.6);
  assert.equal(r.kpis.ticket_medio, 22.3);
  assert.equal(r.kpis.pendientes, 1);
  assert.equal(r.kpis.a_reponer, 1);
  assert.deepEqual(r.meses.map((m) => m.mes), ['2026-11', '2026-12']);
  assert.equal(r.porProducto[0].nombre, 'Café Etiopía 250 g');
  assert.equal((await resumen(db)).mes, '2026-12');
  const mejor = await db.query('SELECT nombre, gastado::float8 AS gastado FROM mejores_clientes WHERE puesto = 1');
  assert.deepEqual(mejor.rows[0], { nombre: 'Ana López', gastado: 34.5 });
  await db.close();
});

test('registrar_pedido: descuenta stock, reutiliza el cliente y no vende lo que no hay', async () => {
  const { db } = await baseConDatos();
  await db.query("SELECT registrar_pedido('  ANA  lópez', 'caf-01', 2)");
  assert.equal((await db.query("SELECT stock FROM productos WHERE sku = 'CAF-01'")).rows[0].stock, 1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM clientes')).rows[0].n, 2);
  await assert.rejects(db.query("SELECT registrar_pedido('Ana López', 'CAF-01', 2)"), /Solo quedan 1 unidades/);
  await assert.rejects(db.query("SELECT registrar_pedido('Ana López', 'XXX', 1)"), /No existe/);
  await assert.rejects(db.query("SELECT registrar_pedido('Ana López', 'TE-01', 0)"), /mayor que 0/);
  assert.equal((await db.query("SELECT stock FROM productos WHERE sku = 'CAF-01'")).rows[0].stock, 1);
  const iguales = await db.query("SELECT clave_nombre('  Xoán   VARELA ') AS sql");
  assert.equal(iguales.rows[0].sql, clave('  Xoán   VARELA '));
  await db.close();
});

test('consulta del panel: solo lectura', async () => {
  const { db } = await baseConDatos();
  const r = await consultar(db, 'SELECT sku, stock FROM productos ORDER BY sku;');
  assert.deepEqual(r.columnas, ['sku', 'stock']);
  assert.deepEqual(r.filas, [['CAF-01', 3], ['TE-01', 18]]);
  await assert.rejects(consultar(db, 'DELETE FROM pedidos'), /Solo se admiten consultas de lectura/);
  await assert.rejects(consultar(db, 'SELECT 1; DROP TABLE pedidos'), /una consulta cada vez/);
  await assert.rejects(consultar(db, "WITH x AS (DELETE FROM pedidos RETURNING 1) SELECT * FROM x"), /read-only/i);
  await assert.rejects(consultar(db, "SELECT registrar_pedido('Ana', 'TE-01', 1)"), /read-only/i);
  await assert.rejects(consultar(db, ''), /Escribe una consulta/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM pedidos')).rows[0].n, 3);
  await db.close();
});

// ---------- Acceso al panel ----------

test('contraseñas: se guarda un hash distinto cada vez y se verifica bien', () => {
  const h = hashClave('una-clave-larga');
  assert.match(h, /^scrypt\$16384\$8\$1\$/);
  assert.notEqual(h, hashClave('una-clave-larga'));
  assert.ok(!h.includes('una-clave-larga'));
  assert.equal(verificarClave('una-clave-larga', h), true);
  assert.equal(verificarClave('otra-clave-larga', h), false);
  assert.equal(verificarClave('', h), false);
  assert.equal(verificarClave('x', 'no-es-un-hash'), false);
});

test('usuarios: valida los datos y cambiar la contraseña cierra las sesiones', async () => {
  const db = await abrir();
  await assert.rejects(guardarUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'corta' }), /al menos 10/);
  await assert.rejects(guardarUsuario(db, { usuario: 'a b', nombre: 'Ana', clave: 'clave-de-prueba-1' }), /entre 3 y 30/);
  await assert.rejects(guardarUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-de-prueba-1', rol: 'jefa' }), /rol/);
  assert.equal((await guardarUsuario(db, { usuario: ' Ana ', nombre: 'Ana', clave: 'clave-de-prueba-1', rol: 'admin' })).nuevo, true);

  assert.equal(await iniciarSesion(db, 'ana', 'clave-equivocada'), null);
  assert.equal(await iniciarSesion(db, 'nadie', 'clave-de-prueba-1'), null);
  const s = await iniciarSesion(db, 'ANA', 'clave-de-prueba-1');
  assert.deepEqual(s.usuario, { usuario: 'ana', nombre: 'Ana', rol: 'admin' });
  assert.deepEqual(await usuarioDeSesion(db, s.token), { usuario: 'ana', nombre: 'Ana', rol: 'admin' });
  assert.equal(await usuarioDeSesion(db, 'token-inventado-que-no-existe-0123456789'), null);
  // En la base de datos no está ni la contraseña ni el token.
  const guardado = JSON.stringify((await db.query('SELECT * FROM usuarios, sesiones')).rows);
  assert.ok(!guardado.includes('clave-de-prueba-1') && !guardado.includes(s.token));

  await db.query("UPDATE sesiones SET caduca = now() - interval '1 minute'");
  assert.equal(await usuarioDeSesion(db, s.token), null);

  const s2 = await iniciarSesion(db, 'ana', 'clave-de-prueba-1');
  assert.equal((await guardarUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-de-prueba-2', rol: 'admin' })).nuevo, false);
  assert.equal(await usuarioDeSesion(db, s2.token), null);
  assert.equal(await iniciarSesion(db, 'ana', 'clave-de-prueba-1'), null);
  await db.close();
});

test('límite de intentos: bloquea tras 5 fallos y se levanta al pasar el tiempo', () => {
  let ahora = 0;
  const l = new Limitador({ maximo: 5, minutos: 15, ahora: () => ahora });
  for (let i = 0; i < 4; i++) l.fallo('ip|ana');
  assert.equal(l.espera('ip|ana'), 0);
  l.fallo('ip|ana');
  assert.equal(l.espera('ip|ana'), 900);
  assert.equal(l.espera('ip|otro'), 0);
  ahora = 15 * 60_000 + 1;
  assert.equal(l.espera('ip|ana'), 0);
  l.fallo('ip|ana');
  l.acierto('ip|ana');
  assert.equal(l.intentos.size, 0);
});

test('servidor: todo pide sesión, los roles se respetan y el login se bloquea', async () => {
  const { db } = await baseConDatos();
  await guardarUsuario(db, { usuario: 'jefa', nombre: 'La jefa', clave: 'clave-de-prueba-1', rol: 'admin' });
  await guardarUsuario(db, { usuario: 'tienda', nombre: 'Mostrador', clave: 'clave-de-prueba-2', rol: 'consulta' });
  const servidor = crearServidor(db).listen(0, '127.0.0.1');
  await new Promise((r) => servidor.once('listening', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const json = (cuerpo, cookie) => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(cuerpo) });
  const entrar = async (usuario, clave) => {
    const r = await fetch(`${base}/api/login`, json({ usuario, clave }));
    return { r, cookie: (r.headers.getSetCookie()[0] ?? '').split(';')[0] };
  };
  try {
    // Sin sesión: la portada manda al login y la API contesta 401.
    const portada = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(portada.status, 302);
    assert.equal(portada.headers.get('location'), '/login');
    assert.equal((await fetch(`${base}/api/resumen`)).status, 401);
    assert.equal((await fetch(`${base}/api/consulta`, json({ sql: 'SELECT 1' }))).status, 401);
    assert.equal((await fetch(`${base}/login`)).status, 200);

    // Contraseña mala: 401, sin cookie y con el mismo mensaje exista o no el usuario.
    const mala = await entrar('jefa', 'no-es-esta-clave');
    const nadie = await entrar('no-existe', 'no-es-esta-clave');
    assert.equal(mala.r.status, 401);
    assert.equal(mala.cookie, '');
    assert.deepEqual(await mala.r.json(), await nadie.r.json());

    // Administradora: entra, ve el panel y puede consultar.
    const jefa = await entrar('jefa', 'clave-de-prueba-1');
    assert.equal(jefa.r.status, 200);
    assert.match(jefa.r.headers.getSetCookie()[0], /^sesion=[\w-]{30,}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=28800$/);
    assert.equal((await fetch(`${base}/`, { headers: { Cookie: jefa.cookie } })).status, 200);
    assert.deepEqual(await (await fetch(`${base}/api/yo`, { headers: { Cookie: jefa.cookie } })).json(), { usuario: 'jefa', nombre: 'La jefa', rol: 'admin' });
    assert.equal((await (await fetch(`${base}/api/resumen?mes=2026-11`, { headers: { Cookie: jefa.cookie } })).json()).kpis.pedidos, 2);
    assert.equal((await fetch(`${base}/api/consulta`, json({ sql: 'SELECT count(*) FROM pedidos' }, jefa.cookie))).status, 200);
    assert.equal((await fetch(`${base}/api/consulta`, json({ sql: 'DELETE FROM pedidos' }, jefa.cookie))).status, 400);

    // Solo consulta: ve el panel pero no puede lanzar SQL.
    const tienda = await entrar('tienda', 'clave-de-prueba-2');
    assert.equal((await fetch(`${base}/api/resumen`, { headers: { Cookie: tienda.cookie } })).status, 200);
    assert.equal((await fetch(`${base}/api/consulta`, json({ sql: 'SELECT 1' }, tienda.cookie))).status, 403);

    // Al salir, la sesión deja de valer aunque alguien conserve la cookie.
    assert.equal((await fetch(`${base}/api/logout`, json({}, jefa.cookie))).status, 200);
    assert.equal((await fetch(`${base}/api/yo`, { headers: { Cookie: jefa.cookie } })).status, 401);
    assert.equal((await fetch(`${base}/api/yo`, { headers: { Cookie: 'sesion=un-token-inventado-0123456789-abcdefghij' } })).status, 401);

    // Tras 5 fallos seguidos (el acierto de antes puso el contador a cero), ni la contraseña buena entra.
    for (let i = 0; i < 4; i++) assert.equal((await entrar('jefa', 'no-es-esta-clave')).r.status, 401);
    assert.equal((await entrar('jefa', 'no-es-esta-clave')).r.status, 401);
    const bloqueada = await entrar('jefa', 'clave-de-prueba-1');
    assert.equal(bloqueada.r.status, 429);
    assert.ok(Number(bloqueada.r.headers.get('retry-after')) > 0);
    assert.equal((await entrar('tienda', 'clave-de-prueba-2')).r.status, 200);
  } finally {
    servidor.close();
    await db.close();
  }
});

test('el Excel de ejemplo entero', async () => {
  const db = await abrir();
  const ruta = fileURLToPath(new URL('./ejemplo/ventas-la-molienda.xlsx', import.meta.url));
  const i = await importar(ruta, db);
  assert.equal(i.filasLeidas, i.pedidosNuevos + i.repetidas + i.rechazadas.length);
  assert.equal(i.clientes, 14);
  assert.equal(i.repetidas, 3);
  assert.equal(i.rechazadas.length, 3);
  assert.equal(i.avisos.length, 1);
  assert.equal((await importar(ruta, db)).pedidosNuevos, 0);
  await db.close();
});
