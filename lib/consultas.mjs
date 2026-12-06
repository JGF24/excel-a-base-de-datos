// Operaciones sobre la base de datos que comparten el importador, el panel y la demo pública.
// No usan nada de Node: reciben la conexión ya abierta, así que el mismo archivo sirve
// en el servidor y en el navegador (donde PostgreSQL corre con PGlite).

// Los números grandes y las fechas de PostgreSQL, en un formato que entiende el navegador.
// (JSON.stringify convierte las fechas antes de llamar a la función, por eso se mira this[clave].)
export const aJson = (dato) => JSON.stringify(dato, function (clave, v) {
  const original = this[clave];
  if (typeof original === 'bigint') return Number(original);
  if (original instanceof Date) {
    const iso = original.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
  }
  return v;
});

/**
 * Guarda el catálogo y las ventas ya limpias. Se puede repetir con el mismo Excel:
 * los productos se actualizan y los pedidos que ya estaban no se duplican.
 */
export async function guardar(db, { productos, limpio, archivo, filasLeidas }) {
  return db.transaction(async (tx) => {
    for (const nombre of new Set(productos.map((p) => p.categoria))) {
      await tx.query('INSERT INTO categorias (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING', [nombre]);
    }
    for (const p of productos) {
      await tx.query(
        `INSERT INTO productos (sku, nombre, categoria_id, precio, stock, stock_minimo)
         VALUES ($1, $2, (SELECT id FROM categorias WHERE nombre = $3), $4, $5, $6)
         ON CONFLICT (sku) DO UPDATE
           SET nombre = EXCLUDED.nombre, categoria_id = EXCLUDED.categoria_id, precio = EXCLUDED.precio,
               stock = EXCLUDED.stock, stock_minimo = EXCLUDED.stock_minimo`,
        [p.sku, p.nombre, p.categoria, p.precio, p.stock, p.minimo],
      );
    }
    for (const c of limpio.clientes) {
      await tx.query(
        'INSERT INTO clientes (nombre, clave) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET nombre = EXCLUDED.nombre',
        [c.nombre, c.clave],
      );
    }
    let nuevos = 0;
    for (const p of limpio.pedidos) {
      const r = await tx.query(
        `INSERT INTO pedidos (fecha, cliente_id, producto_id, cantidad, precio_unidad, estado)
         VALUES ($1, (SELECT id FROM clientes WHERE clave = $2), (SELECT id FROM productos WHERE sku = $3), $4, $5, $6)
         ON CONFLICT (fecha, cliente_id, producto_id, cantidad) DO NOTHING
         RETURNING id`,
        [p.fecha, p.claveCliente, p.sku, p.cantidad, p.precio, p.estado],
      );
      nuevos += r.rows.length;
    }
    const informe = {
      archivo,
      filasLeidas,
      pedidosNuevos: nuevos,
      yaEstaban: limpio.pedidos.length - nuevos,
      repetidas: limpio.repetidas,
      formasCliente: limpio.formasDistintas,
      clientes: limpio.clientes.length,
      rechazadas: limpio.rechazadas,
      avisos: limpio.avisos,
    };
    await tx.query(
      `INSERT INTO importaciones (archivo, filas_leidas, pedidos_nuevos, ya_estaban, repetidas, formas_cliente, clientes, rechazadas, avisos)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [archivo, filasLeidas, nuevos, informe.yaEstaban, informe.repetidas, informe.formasCliente, informe.clientes,
        JSON.stringify(informe.rechazadas), JSON.stringify(informe.avisos)],
    );
    return informe;
  });
}

/** Todo lo que enseña el panel para un mes («2026-11»). */
export async function resumen(db, mes) {
  const una = async (sql, p = []) => (await db.query(sql, p)).rows;
  const meses = await una('SELECT mes, pedidos::int, ventas::float8, ticket_medio::float8, clientes::int FROM ventas_por_mes');
  const elegido = mes ?? meses.at(-1)?.mes ?? null;
  const [kpis] = await una(
    `SELECT count(*)::int AS pedidos, coalesce(sum(importe), 0)::float8 AS ventas,
            coalesce(round(avg(importe), 2), 0)::float8 AS ticket_medio, count(DISTINCT cliente_id)::int AS clientes
     FROM pedidos WHERE to_char(fecha, 'YYYY-MM') = $1`, [elegido]);
  const [pend] = await una("SELECT count(*)::int AS n FROM pedidos WHERE estado = 'Pendiente'");
  const porProducto = await una(
    `SELECT pr.nombre, c.nombre AS categoria, sum(p.cantidad)::int AS unidades, sum(p.importe)::float8 AS ventas
     FROM pedidos p JOIN productos pr ON pr.id = p.producto_id JOIN categorias c ON c.id = pr.categoria_id
     WHERE to_char(p.fecha, 'YYYY-MM') = $1 GROUP BY pr.id, pr.nombre, c.nombre ORDER BY ventas DESC`, [elegido]);
  const clientes = await una(
    `SELECT c.nombre, count(*)::int AS pedidos, sum(p.importe)::float8 AS gastado
     FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
     WHERE to_char(p.fecha, 'YYYY-MM') = $1 GROUP BY c.id, c.nombre ORDER BY gastado DESC LIMIT 6`, [elegido]);
  const reponer = await una('SELECT sku, nombre, stock, stock_minimo, faltan FROM productos_a_reponer');
  const [importacion] = await una(
    `SELECT to_char(fecha, 'DD/MM/YYYY HH24:MI') AS fecha, archivo, filas_leidas, pedidos_nuevos, ya_estaban, repetidas,
            formas_cliente, clientes, rechazadas, avisos
     FROM importaciones ORDER BY id DESC LIMIT 1`);
  return { mes: elegido, meses, kpis: { ...kpis, pendientes: pend.n, a_reponer: reponer.length }, porProducto, clientes, reponer, importacion: importacion ?? null };
}

/**
 * Ejecuta una consulta escrita por el usuario del panel, solo de lectura:
 * una única sentencia SELECT, dentro de una transacción READ ONLY y con límite de tiempo y de filas.
 */
export async function consultar(db, sql) {
  const limpia = String(sql ?? '').trim().replace(/;\s*$/, '');
  if (!limpia) throw new Error('Escribe una consulta.');
  if (limpia.includes(';')) throw new Error('Solo se admite una consulta cada vez.');
  if (!/^(select|with)\b/i.test(limpia)) throw new Error('Solo se admiten consultas de lectura (SELECT).');
  return db.transaction(async (tx) => {
    await tx.exec("SET TRANSACTION READ ONLY; SET LOCAL statement_timeout = '3s'");
    const r = await tx.query(limpia, [], { rowMode: 'array' });
    return { columnas: r.fields.map((f) => f.name), filas: r.rows.slice(0, 200), total: r.rows.length };
  });
}
