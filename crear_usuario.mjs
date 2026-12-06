// Crea un usuario del panel o le cambia la contraseña:
//   node crear_usuario.mjs marta "Marta Souto" admin
//   node crear_usuario.mjs tienda "Mostrador" consulta
// La contraseña se pide por teclado y no se ve al escribirla.
//
//   node crear_usuario.mjs --demo     crea los usuarios de ejemplo/usuarios-demo.json (solo para la demo)
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { guardarUsuario, MINIMO_CLAVE } from './lib/acceso.mjs';
import { abrir } from './lib/base.mjs';

const DATOS = fileURLToPath(new URL('./datos', import.meta.url));
const DEMO = fileURLToPath(new URL('./ejemplo/usuarios-demo.json', import.meta.url));

/** Pide un texto por teclado sin mostrarlo. */
function pedirOculto(pregunta) {
  return new Promise((resolver, rechazar) => {
    const entrada = process.stdin;
    if (!entrada.isTTY) return rechazar(new Error('La contraseña hay que escribirla en la terminal.'));
    process.stdout.write(pregunta);
    let texto = '';
    entrada.setRawMode(true);
    entrada.resume();
    entrada.setEncoding('utf8');
    const tecla = (t) => {
      if (t === '\r' || t === '\n') {
        entrada.setRawMode(false);
        entrada.pause();
        entrada.off('data', tecla);
        process.stdout.write('\n');
        resolver(texto);
      } else if (t === '\u0003') { // Ctrl+C
        entrada.setRawMode(false);
        process.stdout.write('\n');
        process.exit(1);
      } else if (t === '\u007f' || t === '\b') {
        texto = texto.slice(0, -1);
      } else {
        texto += t;
      }
    };
    entrada.on('data', tecla);
  });
}

const db = await abrir(DATOS);
try {
  if (process.argv[2] === '--demo') {
    for (const u of JSON.parse(await readFile(DEMO, 'utf8')).usuarios) {
      const r = await guardarUsuario(db, u);
      console.log(`${r.nuevo ? 'Creado' : 'Actualizado'}: ${r.usuario} (${u.rol})`);
    }
  } else {
    const [usuario, nombre, rol = 'consulta'] = process.argv.slice(2);
    if (!usuario || !nombre) {
      console.error('Uso: node crear_usuario.mjs <usuario> "<Nombre>" [admin|consulta]');
      process.exit(1);
    }
    const clave = await pedirOculto(`Contraseña para ${usuario} (mínimo ${MINIMO_CLAVE} caracteres): `);
    if (clave !== await pedirOculto('Repítela: ')) throw new Error('Las dos contraseñas no coinciden.');
    const r = await guardarUsuario(db, { usuario, nombre, clave, rol });
    console.log(`${r.nuevo ? 'Usuario creado' : 'Usuario actualizado'}: ${r.usuario} (${rol})`);
  }
} catch (e) {
  console.error(`No se ha podido guardar: ${e.message}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
