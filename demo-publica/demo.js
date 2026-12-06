// DEMO PÚBLICA. Este archivo solo se usa en la versión estática que se publica para enseñar el panel.
//
// En la instalación real, las llamadas a /api/... las atiende servidor.mjs contra el PostgreSQL del cliente,
// y el login lo comprueba el servidor (lib/acceso.mjs). Aquí no hay servidor: este archivo atiende esas
// mismas llamadas dentro del navegador, con un PostgreSQL de verdad (PGlite) que arranca en la propia página
// y las mismas consultas de lib/consultas.mjs. La entrada es de prueba y nada de lo que se haga se guarda.
(() => {
  const pedirReal = window.fetch.bind(window);
  const USUARIOS = {
    marta: { nombre: 'Marta Souto', rol: 'admin', etiqueta: 'administradora' },
    tienda: { nombre: 'Mostrador', rol: 'consulta', etiqueta: 'mostrador (solo ve el panel)' },
  };
  const MES_INICIAL = '2026-11'; // el último mes completo de los datos de ejemplo
  const CLAVE_DEMO = 'demo-la-molienda'; // pública a propósito: se enseña en la página de entrada
  const HORAS_SESION = 8;
  window.DEMO = true;

  const json = (estado, cuerpo) => new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
    { status: estado, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

  function sesion() {
    try {
      const s = JSON.parse(sessionStorage.getItem('demo-sesion'));
      const u = s && s.caduca > Date.now() && USUARIOS[s.usuario];
      return u ? { usuario: s.usuario, nombre: u.nombre, rol: u.rol } : null;
    } catch {
      return null;
    }
  }

  // ---- Aviso mientras arranca la base de datos ----
  function aviso(texto, error = false) {
    let caja = document.getElementById('demo-aviso');
    if (!texto) { caja?.remove(); return; }
    if (!caja) {
      caja = document.createElement('div');
      caja.id = 'demo-aviso';
      caja.setAttribute('role', 'status');
      caja.style.cssText = 'position:fixed;inset:0;z-index:50;display:grid;place-items:center;background:rgba(20,35,59,.55);padding:24px;font:600 1rem system-ui,sans-serif';
      document.body.append(caja);
    }
    caja.innerHTML = `<div style="background:#fff;color:${error ? '#b3261e' : '#172033'};border-radius:14px;padding:22px 26px;max-width:420px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.3)"></div>`;
    caja.firstChild.textContent = texto;
  }

  // ---- PostgreSQL en el navegador: se arranca una vez, al pedir los primeros datos ----
  let arranque;
  function base() {
    if (!arranque) {
      aviso('Arrancando PostgreSQL en tu navegador…');
      arranque = (async () => {
        const [{ PGlite }, consultas, esquema, datos] = await Promise.all([
          import('/pglite/index.js'),
          import('/lib/consultas.js'),
          pedirReal('/esquema.sql').then((r) => r.text()),
          pedirReal('/datos.json').then((r) => r.json()),
        ]);
        const db = new PGlite();
        await db.exec("SET TIME ZONE 'Europe/Madrid'");
        await db.exec(esquema);
        await consultas.guardar(db, datos);
        await db.query('UPDATE importaciones SET fecha = $1', [datos.importado]);
        aviso(null);
        return { db, consultas };
      })();
      arranque.catch((e) => {
        console.error(e);
        aviso('No se ha podido arrancar la base de datos en este navegador. Prueba con una versión reciente de Chrome, Edge, Firefox o Safari.', true);
      });
    }
    return arranque;
  }

  let limitador;
  const elLimitador = () => (limitador ??= import('/lib/limitador.js').then((m) => new m.Limitador()));

  // ---- Las mismas rutas que servidor.mjs ----
  async function atender(metodo, url, cuerpo) {
    const ruta = `${metodo} ${url.pathname}`;

    if (ruta === 'POST /api/login') {
      const quien = String(cuerpo.usuario ?? '').trim().toLowerCase();
      const freno = await elLimitador();
      const espera = freno.espera(quien);
      if (espera) return json(429, { error: `Demasiados intentos. Vuelve a probar en ${Math.ceil(espera / 60)} minutos.` });
      const u = USUARIOS[quien];
      if (!u || cuerpo.clave !== CLAVE_DEMO) {
        freno.fallo(quien);
        return json(401, { error: 'El usuario o la contraseña no son correctos.' });
      }
      freno.acierto(quien);
      sessionStorage.setItem('demo-sesion', JSON.stringify({ usuario: quien, caduca: Date.now() + HORAS_SESION * 3_600_000 }));
      return json(200, { usuario: quien, nombre: u.nombre, rol: u.rol });
    }
    if (ruta === 'POST /api/logout') {
      sessionStorage.removeItem('demo-sesion');
      return json(200, { ok: true });
    }

    const usuario = sesion();
    if (!usuario) return json(401, { error: 'Tienes que iniciar sesión.' });
    if (ruta === 'GET /api/yo') return json(200, usuario);
    if (ruta === 'GET /api/resumen') {
      const mes = url.searchParams.get('mes');
      if (mes && !/^\d{4}-\d{2}$/.test(mes)) return json(400, { error: 'El mes tiene que ser AAAA-MM.' });
      const { db, consultas } = await base();
      return json(200, consultas.aJson(await consultas.resumen(db, mes || MES_INICIAL)));
    }
    if (ruta === 'POST /api/consulta') {
      if (usuario.rol !== 'admin') return json(403, { error: 'Tu usuario no puede lanzar consultas.' });
      const { db, consultas } = await base();
      try {
        return json(200, consultas.aJson(await consultas.consultar(db, cuerpo.sql)));
      } catch (e) {
        return json(400, { error: e.message });
      }
    }
    return json(404, { error: 'No existe.' });
  }

  window.fetch = async (recurso, opciones = {}) => {
    const url = new URL(typeof recurso === 'string' ? recurso : recurso.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return pedirReal(recurso, opciones);
    let cuerpo = {};
    try { cuerpo = opciones.body ? JSON.parse(opciones.body) : {}; } catch { return json(400, { error: 'Petición no válida.' }); }
    try {
      return await atender((opciones.method ?? 'GET').toUpperCase(), url, cuerpo);
    } catch (e) {
      console.error(e);
      return json(500, { error: 'Error interno.' });
    }
  };

  // ---- Avisos de que esto es una demo, y usuarios de prueba en la página de entrada ----
  document.addEventListener('DOMContentLoaded', () => {
    const entrada = document.getElementById('f');
    const franja = document.createElement('div');
    franja.textContent = 'Demo pública con datos ficticios. PostgreSQL se ejecuta en tu navegador: lo que hagas aquí no se guarda en ningún sitio.';
    franja.style.cssText = 'background:#fff4ce;color:#5c4400;font:500 .85rem system-ui,sans-serif;text-align:center;padding:8px 16px;'
      + (entrada ? 'position:fixed;top:0;left:0;right:0' : '');
    document.body.prepend(franja);

    if (!entrada) return;
    const bloque = document.createElement('div');
    bloque.style.cssText = 'background:#f3f6fb;border:1px solid #d9e1ee;border-radius:10px;padding:12px;display:grid;gap:8px;font-size:.85rem';
    bloque.innerHTML = '<strong>Usuarios de prueba</strong><div style="display:flex;gap:8px;flex-wrap:wrap"></div>'
      + '<span style="color:#5d6880">En una instalación real, la contraseña la comprueba el servidor y solo se guarda su hash.</span>';
    for (const [usuario, u] of Object.entries(USUARIOS)) {
      const boton = document.createElement('button');
      boton.type = 'button';
      boton.textContent = `Entrar como ${u.etiqueta}`;
      boton.style.cssText = 'flex:1;margin:0;padding:8px 10px;font-size:.85rem;background:#fff;color:#27548a;border:1px solid #27548a';
      boton.addEventListener('click', () => {
        document.getElementById('usuario').value = usuario;
        document.getElementById('clave').value = CLAVE_DEMO;
        entrada.requestSubmit();
      });
      bloque.children[1].append(boton);
    }
    entrada.querySelector('.sub').after(bloque);
  });
})();
