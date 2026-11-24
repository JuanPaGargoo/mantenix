-- Sesiones del lado del servidor. La cookie lleva un token aleatorio; aquí solo se guarda
-- su hash SHA-256, así que una copia de la tabla no sirve para suplantar a nadie.
-- Cerrar sesión marca revocada_en (la API no tiene DELETE). La limpieza la hace
-- mantenix_migrator con `npm run db:purgar-sesiones`.

CREATE TABLE mantenix.sesiones (
  token_hash   text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  usuario_id   uuid NOT NULL,
  org_id       uuid NOT NULL,
  creada_en    timestamptz NOT NULL DEFAULT now(),
  expira_en    timestamptz NOT NULL,
  revocada_en  timestamptz,
  FOREIGN KEY (usuario_id, org_id) REFERENCES mantenix.membresias (usuario_id, org_id)
);
CREATE INDEX sesiones_usuario_idx ON mantenix.sesiones (usuario_id);

GRANT SELECT, INSERT ON mantenix.sesiones TO mantenix_app;
GRANT UPDATE (revocada_en) ON mantenix.sesiones TO mantenix_app;
