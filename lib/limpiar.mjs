// Limpieza de los datos del Excel antes de guardarlos. Funciones puras, con pruebas en pruebas.test.mjs.

/** Nombre sin tildes, en minúsculas y sin espacios de más: sirve para saber si dos textos son lo mismo. */
export function clave(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Convierte «9,90 €», «1.234,50» o 9.9 en un número. Devuelve null si no lo es. */
export function numero(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (valor == null) return null;
  let s = String(valor).replace(/[€\s]/g, '');
  if (s === '') return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const dos = (n) => String(n).padStart(2, '0');

/**
 * Convierte una fecha de Excel (Date) o un texto «15/11/2026 10:30» o «2026-11-15 10:30»
 * en «2026-11-15 10:30:00». Devuelve null si no es una fecha real.
 */
export function fecha(valor) {
  let a, m, d, h = 0, mi = 0, s = 0;
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return null;
    // Las fechas de Excel llegan como hora «de pared» en UTC.
    [a, m, d, h, mi, s] = [valor.getUTCFullYear(), valor.getUTCMonth() + 1, valor.getUTCDate(),
      valor.getUTCHours(), valor.getUTCMinutes(), valor.getUTCSeconds()];
  } else {
    const t = String(valor ?? '').trim();
    let r = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
    if (r) [d, m, a, h, mi, s] = [r[1], r[2], r[3], r[4] ?? 0, r[5] ?? 0, r[6] ?? 0].map(Number);
    else {
      r = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
      if (!r) return null;
      [a, m, d, h, mi, s] = [r[1], r[2], r[3], r[4] ?? 0, r[5] ?? 0, r[6] ?? 0].map(Number);
    }
  }
  const real = new Date(Date.UTC(a, m - 1, d, h, mi, s));
  if (real.getUTCFullYear() !== a || real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d) return null;
  if (h > 23 || mi > 59 || s > 59) return null;
  return `${a}-${dos(m)}-${dos(d)} ${dos(h)}:${dos(mi)}:${dos(s)}`;
}

/** De varias formas de escribir un nombre elige la más usada; si empatan, la que lleva tildes y mayúsculas. */
export function mejorNombre(formas) {
  const cuenta = new Map();
  for (const f of formas) {
    const limpio = String(f).replace(/\s+/g, ' ').trim();
    cuenta.set(limpio, (cuenta.get(limpio) ?? 0) + 1);
  }
  const calidad = (n) => (/[áéíóúñü]/i.test(n) ? 2 : 0) + (/^\p{Lu}\p{Ll}/u.test(n) ? 1 : 0);
  return [...cuenta.entries()].sort((x, y) => y[1] - x[1] || calidad(y[0]) - calidad(x[0]) || x[0].localeCompare(y[0]))[0][0];
}

const ESTADOS = { enviado: 'Enviado', enviada: 'Enviado', entregado: 'Enviado', pendiente: 'Pendiente' };

/**
 * Revisa las filas de la hoja «Ventas» contra el catálogo.
 * filas: [{ fila, fecha, cliente, producto, cantidad, total, estado }]
 * productos: [{ sku, nombre, precio }]
 * Devuelve los pedidos listos para guardar, los clientes unificados y lo que no se pudo importar.
 */
export function limpiarVentas(filas, productos) {
  const porNombre = new Map(productos.map((p) => [clave(p.nombre), p]));
  const porSku = new Map(productos.map((p) => [clave(p.sku), p]));
  const formas = new Map(); // clave del cliente -> formas de escribirlo
  const vistos = new Set();
  const pedidos = [];
  const rechazadas = [];
  const avisos = [];
  let repetidas = 0;

  for (const f of filas) {
    const cuando = fecha(f.fecha);
    if (!cuando) { rechazadas.push({ fila: f.fila, motivo: 'La fecha no es válida' }); continue; }

    const claveCliente = clave(f.cliente);
    if (!claveCliente) { rechazadas.push({ fila: f.fila, motivo: 'Falta el cliente' }); continue; }

    const producto = porNombre.get(clave(f.producto)) ?? porSku.get(clave(f.producto));
    if (!producto) {
      rechazadas.push({ fila: f.fila, motivo: clave(f.producto) ? `Producto que no está en el catálogo: «${String(f.producto).trim()}»` : 'Falta el producto' });
      continue;
    }

    const cantidad = numero(f.cantidad);
    if (!Number.isInteger(cantidad) || cantidad < 1) { rechazadas.push({ fila: f.fila, motivo: 'La cantidad no es un número entero mayor que 0' }); continue; }

    const huella = `${cuando}|${claveCliente}|${producto.sku}|${cantidad}`;
    if (vistos.has(huella)) { repetidas += 1; continue; }
    vistos.add(huella);

    const esperado = Math.round(cantidad * producto.precio * 100) / 100;
    const total = numero(f.total);
    if (total != null && Math.abs(total - esperado) > 0.005) {
      avisos.push({ fila: f.fila, aviso: `El total de la hoja (${total.toFixed(2)} €) no coincide con precio × cantidad (${esperado.toFixed(2)} €). Se guarda ${esperado.toFixed(2)} €.` });
    }

    if (!formas.has(claveCliente)) formas.set(claveCliente, []);
    formas.get(claveCliente).push(String(f.cliente));

    pedidos.push({
      fecha: cuando,
      claveCliente,
      sku: producto.sku,
      cantidad,
      precio: producto.precio,
      estado: ESTADOS[clave(f.estado)] ?? 'Enviado',
    });
  }

  const clientes = [...formas.entries()].map(([k, v]) => ({ clave: k, nombre: mejorNombre(v) }));
  const formasDistintas = [...formas.values()].reduce((n, v) => n + new Set(v).size, 0);
  return { pedidos, clientes, rechazadas, avisos, repetidas, formasDistintas };
}
