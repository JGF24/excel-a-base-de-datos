-- De Excel a base de datos: esquema en PostgreSQL para una tienda pequeña.
-- La hoja plana de «Ventas» (todo repetido en cada fila) pasa a cuatro tablas relacionadas.
-- Se puede ejecutar varias veces: no borra datos.

CREATE TABLE IF NOT EXISTS categorias (
  id      serial PRIMARY KEY,
  nombre  text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS productos (
  id            serial PRIMARY KEY,
  sku           text NOT NULL UNIQUE,
  nombre        text NOT NULL,
  categoria_id  integer NOT NULL REFERENCES categorias (id),
  precio        numeric(10, 2) NOT NULL CHECK (precio >= 0),
  stock         integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  stock_minimo  integer NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0)
);

-- «clave» es el nombre sin tildes, en minúsculas y sin espacios de más:
-- así «Ana López», «ana lopez » y «ANA LÓPEZ» son la misma clienta.
CREATE TABLE IF NOT EXISTS clientes (
  id      serial PRIMARY KEY,
  nombre  text NOT NULL,
  clave   text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS pedidos (
  id             serial PRIMARY KEY,
  fecha          timestamp NOT NULL,
  cliente_id     integer NOT NULL REFERENCES clientes (id),
  producto_id    integer NOT NULL REFERENCES productos (id),
  cantidad       integer NOT NULL CHECK (cantidad > 0),
  precio_unidad  numeric(10, 2) NOT NULL CHECK (precio_unidad >= 0),
  -- El importe lo calcula la base de datos: no puede quedar descuadrado como en la hoja.
  importe        numeric(10, 2) GENERATED ALWAYS AS (cantidad * precio_unidad) STORED,
  estado         text NOT NULL DEFAULT 'Pendiente' CHECK (estado IN ('Pendiente', 'Enviado')),
  -- La misma venta no entra dos veces, aunque se importe el Excel otra vez.
  UNIQUE (fecha, cliente_id, producto_id, cantidad)
);

CREATE INDEX IF NOT EXISTS pedidos_fecha_idx ON pedidos (fecha);
CREATE INDEX IF NOT EXISTS pedidos_cliente_idx ON pedidos (cliente_id);

-- Registro de cada importación, con lo que se rechazó y por qué.
CREATE TABLE IF NOT EXISTS importaciones (
  id              serial PRIMARY KEY,
  fecha           timestamp NOT NULL DEFAULT now(),
  archivo         text NOT NULL,
  filas_leidas    integer NOT NULL,
  pedidos_nuevos  integer NOT NULL,
  ya_estaban      integer NOT NULL,
  repetidas       integer NOT NULL,
  formas_cliente  integer NOT NULL,
  clientes        integer NOT NULL,
  rechazadas      jsonb NOT NULL DEFAULT '[]',
  avisos          jsonb NOT NULL DEFAULT '[]'
);

-- ---------- Acceso al panel ----------

-- La contraseña nunca se guarda: solo su hash (scrypt, con sal distinta para cada usuario).
CREATE TABLE IF NOT EXISTS usuarios (
  id          serial PRIMARY KEY,
  usuario     text NOT NULL UNIQUE CHECK (usuario = lower(usuario)),
  nombre      text NOT NULL,
  clave_hash  text NOT NULL,
  -- «admin» ve todo y puede lanzar consultas SQL; «consulta» solo ve el panel.
  rol         text NOT NULL DEFAULT 'consulta' CHECK (rol IN ('admin', 'consulta')),
  creado      timestamptz NOT NULL DEFAULT now()
);

-- De cada sesión se guarda el hash del token, no el token: si alguien lee esta tabla, no puede entrar.
CREATE TABLE IF NOT EXISTS sesiones (
  token_hash  text PRIMARY KEY,
  usuario_id  integer NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  caduca      timestamptz NOT NULL
);

-- ---------- Vistas: los informes que antes se hacían a mano ----------

CREATE OR REPLACE VIEW ventas_por_mes AS
SELECT to_char(date_trunc('month', fecha), 'YYYY-MM') AS mes,
       count(*)                                       AS pedidos,
       sum(importe)                                   AS ventas,
       round(avg(importe), 2)                         AS ticket_medio,
       count(DISTINCT cliente_id)                     AS clientes
FROM pedidos
GROUP BY 1
ORDER BY 1;

CREATE OR REPLACE VIEW productos_a_reponer AS
SELECT sku, nombre, stock, stock_minimo, stock_minimo - stock AS faltan
FROM productos
WHERE stock <= stock_minimo
ORDER BY stock, nombre;

CREATE OR REPLACE VIEW mejores_clientes AS
SELECT rank() OVER (ORDER BY sum(p.importe) DESC) AS puesto,
       c.nombre,
       count(*)           AS pedidos,
       sum(p.importe)     AS gastado,
       max(p.fecha)::date AS ultimo_pedido
FROM pedidos p
JOIN clientes c ON c.id = p.cliente_id
GROUP BY c.id, c.nombre;

-- ---------- Funciones ----------

-- La misma regla de «clave» que usa el importador (lib/limpiar.mjs).
CREATE OR REPLACE FUNCTION clave_nombre(nombre text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(translate(trim(regexp_replace(nombre, '\s+', ' ', 'g')),
                         'áéíóúüñàèìòùÁÉÍÓÚÜÑÀÈÌÒÙ', 'aeiouunaeiouAEIOUUNAEIOU'));
$$;

-- Registra un pedido nuevo y descuenta el stock en una sola operación.
-- Bloquea la fila del producto: dos pedidos a la vez no pueden vender la misma unidad.
CREATE OR REPLACE FUNCTION registrar_pedido(p_cliente text, p_sku text, p_cantidad integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  v_producto  productos%ROWTYPE;
  v_cliente   integer;
  v_pedido    integer;
BEGIN
  IF p_cantidad IS NULL OR p_cantidad < 1 THEN
    RAISE EXCEPTION 'La cantidad tiene que ser mayor que 0';
  END IF;
  IF coalesce(trim(p_cliente), '') = '' THEN
    RAISE EXCEPTION 'Falta el nombre del cliente';
  END IF;

  SELECT * INTO v_producto FROM productos WHERE sku = upper(trim(p_sku)) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe ningún producto con el código %', p_sku;
  END IF;
  IF v_producto.stock < p_cantidad THEN
    RAISE EXCEPTION 'Solo quedan % unidades de %', v_producto.stock, v_producto.nombre;
  END IF;

  INSERT INTO clientes (nombre, clave)
  VALUES (trim(regexp_replace(p_cliente, '\s+', ' ', 'g')), clave_nombre(p_cliente))
  ON CONFLICT (clave) DO UPDATE SET clave = EXCLUDED.clave
  RETURNING id INTO v_cliente;

  INSERT INTO pedidos (fecha, cliente_id, producto_id, cantidad, precio_unidad)
  VALUES (date_trunc('second', localtimestamp), v_cliente, v_producto.id, p_cantidad, v_producto.precio)
  RETURNING id INTO v_pedido;

  UPDATE productos SET stock = stock - p_cantidad WHERE id = v_producto.id;
  RETURN v_pedido;
END;
$$;
