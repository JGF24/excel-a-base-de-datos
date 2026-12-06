// Importa un Excel de ventas a la base de datos:  node importar.mjs ejemplo/ventas-la-molienda.xlsx
//
// El Excel tiene dos hojas:
//   Productos: SKU | Producto | Categoría | Precio | Stock | Mínimo
//   Ventas:    Fecha | Cliente | Producto | Cantidad | Total | Estado   (una fila por venta, como se apunta a mano)
import ExcelJS from 'exceljs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrir, guardar } from './lib/base.mjs';
import { clave, limpiarVentas, numero } from './lib/limpiar.mjs';

export const CARPETA_DATOS = fileURLToPath(new URL('./datos', import.meta.url));

/** El valor de una celda como texto, número o fecha (ExcelJS devuelve objetos en fórmulas y textos con formato). */
function valor(celda) {
  const v = celda?.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return v.result;
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return v.text;
    return null;
  }
  return v ?? null;
}

/** Lee una hoja como lista de objetos; las columnas se reconocen por su título, estén en el orden que estén. */
function leerHoja(hoja, columnas) {
  const titulos = {};
  hoja.getRow(1).eachCell((celda, n) => { titulos[clave(valor(celda))] = n; });
  const indice = {};
  for (const [campo, nombres] of Object.entries(columnas)) {
    const encontrada = nombres.find((n) => titulos[n]);
    if (!encontrada) throw new Error(`En la hoja «${hoja.name}» falta la columna «${nombres[0]}».`);
    indice[campo] = titulos[encontrada];
  }
  const filas = [];
  hoja.eachRow((fila, n) => {
    if (n === 1) return;
    const dato = { fila: n };
    for (const [campo, col] of Object.entries(indice)) dato[campo] = valor(fila.getCell(col));
    if (Object.entries(dato).some(([k, v]) => k !== 'fila' && v != null && String(v).trim() !== '')) filas.push(dato);
  });
  return filas;
}

export async function leerExcel(ruta) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.readFile(ruta);
  const hojaProductos = libro.getWorksheet('Productos');
  const hojaVentas = libro.getWorksheet('Ventas');
  if (!hojaProductos || !hojaVentas) throw new Error('El Excel tiene que tener las hojas «Productos» y «Ventas».');

  const productos = leerHoja(hojaProductos, {
    sku: ['sku', 'codigo', 'referencia'], nombre: ['producto', 'nombre'], categoria: ['categoria'],
    precio: ['precio', 'pvp'], stock: ['stock', 'existencias'], minimo: ['minimo', 'stock minimo'],
  }).map((p) => ({
    sku: String(p.sku).trim().toUpperCase(),
    nombre: String(p.nombre).replace(/\s+/g, ' ').trim(),
    categoria: String(p.categoria ?? 'Sin categoría').trim(),
    precio: numero(p.precio) ?? 0,
    stock: Math.max(0, Math.trunc(numero(p.stock) ?? 0)),
    minimo: Math.max(0, Math.trunc(numero(p.minimo) ?? 0)),
  }));

  const ventas = leerHoja(hojaVentas, {
    fecha: ['fecha'], cliente: ['cliente'], producto: ['producto', 'articulo'],
    cantidad: ['cantidad', 'uds', 'unidades'], total: ['total', 'importe'], estado: ['estado'],
  });
  return { productos, ventas };
}

export async function importar(ruta, db) {
  const { productos, ventas } = await leerExcel(ruta);
  const limpio = limpiarVentas(ventas, productos);
  return guardar(db, { productos, limpio, archivo: basename(ruta), filasLeidas: ventas.length });
}

// Uso desde la terminal.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ruta = process.argv[2];
  if (!ruta) {
    console.error('Uso: node importar.mjs ruta/al/archivo.xlsx');
    process.exit(1);
  }
  const db = await abrir(CARPETA_DATOS);
  const i = await importar(ruta, db);
  console.log(`\n${i.archivo}: ${i.filasLeidas} filas leídas`);
  console.log(`  ${i.pedidosNuevos} pedidos nuevos guardados (${i.yaEstaban} ya estaban en la base de datos)`);
  console.log(`  ${i.repetidas} filas repetidas dentro del Excel, sin importar`);
  console.log(`  ${i.formasCliente} formas de escribir los clientes → ${i.clientes} clientes`);
  console.log(`  ${i.rechazadas.length} filas rechazadas:`);
  for (const r of i.rechazadas) console.log(`    fila ${r.fila}: ${r.motivo}`);
  console.log(`  ${i.avisos.length} avisos:`);
  for (const a of i.avisos) console.log(`    fila ${a.fila}: ${a.aviso}`);
  await db.close();
}
