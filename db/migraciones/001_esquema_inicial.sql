-- Esquema transaccional de Mantenix. Se ejecuta como mantenix_migrator, que queda como
-- dueño de todo. La API usa mantenix_app, que solo recibe los privilegios listados al final.

CREATE SCHEMA mantenix;

CREATE TABLE mantenix.organizaciones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clave      text NOT NULL UNIQUE CHECK (clave ~ '^[a-z0-9_]{2,30}$'),
  nombre     text NOT NULL CHECK (char_length(nombre) BETWEEN 2 AND 120),
  creada_en  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mantenix.usuarios (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL UNIQUE CHECK (email = lower(email) AND char_length(email) <= 254),
  nombre         text NOT NULL CHECK (char_length(nombre) BETWEEN 2 AND 120),
  hash_password  text NOT NULL,
  activo         boolean NOT NULL DEFAULT true,
  creado_en      timestamptz NOT NULL DEFAULT now()
);

-- El rol vive en la membresía (usuario + organización), no en el usuario.
CREATE TABLE mantenix.membresias (
  usuario_id  uuid NOT NULL REFERENCES mantenix.usuarios (id),
  org_id      uuid NOT NULL REFERENCES mantenix.organizaciones (id),
  rol         text NOT NULL CHECK (rol IN ('admin', 'capturista', 'lector')),
  activa      boolean NOT NULL DEFAULT true,
  creada_en   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (usuario_id, org_id)
);
CREATE INDEX membresias_org_idx ON mantenix.membresias (org_id);

CREATE TABLE mantenix.areas (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id  uuid NOT NULL REFERENCES mantenix.organizaciones (id),
  nombre  text NOT NULL CHECK (char_length(nombre) BETWEEN 1 AND 80),
  UNIQUE (org_id, id),
  UNIQUE (org_id, nombre)
);

CREATE TABLE mantenix.incidencias (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES mantenix.organizaciones (id),
  area_id         uuid NOT NULL,
  titulo          text NOT NULL CHECK (char_length(titulo) BETWEEN 3 AND 120),
  descripcion     text NOT NULL DEFAULT '' CHECK (char_length(descripcion) <= 2000),
  categoria       text NOT NULL CHECK (categoria IN ('fuga', 'electrico', 'elevador', 'alumbrado', 'acceso', 'limpieza', 'otro')),
  prioridad       text NOT NULL CHECK (prioridad IN ('baja', 'media', 'alta', 'urgente')),
  estado          text NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'en_proceso', 'resuelta', 'cerrada')),
  responsable     text CHECK (char_length(responsable) BETWEEN 1 AND 120),
  creada_por      uuid NOT NULL REFERENCES mantenix.usuarios (id),
  creada_en       timestamptz NOT NULL DEFAULT now(),
  actualizada_en  timestamptz NOT NULL DEFAULT now(),
  activa          boolean NOT NULL DEFAULT true,
  UNIQUE (org_id, id),
  -- FK compuesta: un área de otra organización no se puede referenciar.
  FOREIGN KEY (org_id, area_id) REFERENCES mantenix.areas (org_id, id)
);
CREATE INDEX incidencias_org_idx ON mantenix.incidencias (org_id, creada_en DESC);

-- Privilegios de la cuenta de ejecución: explícitos por tabla y, para UPDATE, por columna.
-- Sin CREATE ni DELETE. Ni siquiera con un error en el código la API podría cambiar el
-- org_id de una incidencia o de una membresía.
GRANT USAGE ON SCHEMA mantenix TO mantenix_app;
GRANT SELECT ON mantenix.organizaciones TO mantenix_app;
GRANT SELECT, INSERT ON mantenix.usuarios TO mantenix_app;
GRANT SELECT, INSERT ON mantenix.membresias TO mantenix_app;
GRANT UPDATE (rol, activa) ON mantenix.membresias TO mantenix_app;
GRANT SELECT ON mantenix.areas TO mantenix_app;
GRANT SELECT, INSERT ON mantenix.incidencias TO mantenix_app;
GRANT UPDATE (estado, prioridad, responsable, activa, actualizada_en) ON mantenix.incidencias TO mantenix_app;
