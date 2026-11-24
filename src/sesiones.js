import { createHash, randomBytes } from 'node:crypto';

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export async function crearSesion(db, { usuarioId, orgId, ttlHoras }) {
  // 32 bytes aleatorios: imposible de adivinar. En la base solo queda el hash.
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO mantenix.sesiones (token_hash, usuario_id, org_id, expira_en)
     VALUES ($1, $2, $3, now() + make_interval(hours => $4::int))`,
    [hashToken(token), usuarioId, orgId, ttlHoras],
  );
  return token;
}

// La organización y el rol se leen de la membresía en cada petición: si un admin cambia
// el rol o desactiva a alguien, el cambio aplica en la siguiente petición.
export async function buscarSesion(db, token) {
  if (typeof token !== 'string' || token.length !== 43) return null;
  const { rows } = await db.query(
    `SELECT u.id AS usuario_id, u.email, u.nombre, o.id AS org_id, o.nombre AS org_nombre, m.rol
       FROM mantenix.sesiones s
       JOIN mantenix.usuarios u ON u.id = s.usuario_id
       JOIN mantenix.membresias m ON m.usuario_id = s.usuario_id AND m.org_id = s.org_id
       JOIN mantenix.organizaciones o ON o.id = s.org_id
      WHERE s.token_hash = $1
        AND s.revocada_en IS NULL
        AND s.expira_en > now()
        AND u.activo
        AND m.activa`,
    [hashToken(token)],
  );
  const fila = rows[0];
  if (!fila) return null;
  return {
    usuarioId: fila.usuario_id,
    email: fila.email,
    nombre: fila.nombre,
    orgId: fila.org_id,
    orgNombre: fila.org_nombre,
    rol: fila.rol,
  };
}

export async function revocarSesion(db, token) {
  if (typeof token !== 'string') return;
  await db.query('UPDATE mantenix.sesiones SET revocada_en = now() WHERE token_hash = $1 AND revocada_en IS NULL', [hashToken(token)]);
}
