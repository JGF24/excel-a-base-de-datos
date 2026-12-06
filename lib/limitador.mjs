// Límite de intentos de entrada. Sin dependencias: sirve en el servidor y en la demo del navegador.

/** Frena los intentos de adivinar contraseñas: tras varios fallos seguidos, bloquea un rato. */
export class Limitador {
  constructor({ maximo = 5, minutos = 15, ahora = () => Date.now() } = {}) {
    Object.assign(this, { maximo, ms: minutos * 60_000, ahora, intentos: new Map() });
  }

  /** Segundos que faltan para poder volver a intentarlo (0 si no está bloqueado). */
  espera(clave) {
    const i = this.intentos.get(clave);
    if (!i) return 0;
    if (i.hasta && i.hasta > this.ahora()) return Math.ceil((i.hasta - this.ahora()) / 1000);
    if (this.ahora() - i.ultimo > this.ms) this.intentos.delete(clave);
    return 0;
  }

  fallo(clave) {
    const i = this.intentos.get(clave) ?? { fallos: 0, hasta: 0, ultimo: 0 };
    i.fallos += 1;
    i.ultimo = this.ahora();
    if (i.fallos >= this.maximo) { i.hasta = this.ahora() + this.ms; i.fallos = 0; }
    this.intentos.set(clave, i);
  }

  acierto(clave) {
    this.intentos.delete(clave);
  }
}
