import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { enTransaccion } from '../db.js';
import { ErrorHttp, noEncontrado } from '../errores.js';
import { requerirRol } from '../middleware/autenticacion.js';
import { esquemaCambioMiembro, esquemaNuevoMiembro, esUuid } from '../validacion.js';
import { COSTO_BCRYPT } from './auth.js';

// Solo el administrador de la organización, y siempre limitado a su organización.
export function rutasMiembros({ pool }) {
  const rutas = Router();
  rutas.use(requerirRol('admin'));

  rutas.get('/', async (req, res) => {
    const { rows } = await pool.query(
      `SELECT u.id AS usuario_id, u.email, u.nombre, m.rol, m.activa
         FROM mantenix.membresias m
         JOIN mantenix.usuarios u ON u.id = m.usuario_id
        WHERE m.org_id = $1
        ORDER BY u.email`,
      [req.sesion.orgId],
    );
    res.json({ miembros: rows });
  });

  // Si el correo ya existe (por ejemplo, en otra organización), solo se agrega la membresía
  // y la cuenta conserva su contraseña. La respuesta es la misma en ambos casos, así que no
  // revela si el correo estaba registrado.
  rutas.post('/', async (req, res) => {
    const datos = esquemaNuevoMiembro.parse(req.body);
    const { orgId } = req.sesion;
    // El hash se calcula siempre, antes de abrir la transacción.
    const hash = await bcrypt.hash(datos.password_temporal, COSTO_BCRYPT);

    const usuarioId = await enTransaccion(pool, async (db) => {
      let { rows } = await db.query('SELECT id FROM mantenix.usuarios WHERE email = $1', [datos.email]);
      if (rows.length === 0) {
        ({ rows } = await db.query(
          'INSERT INTO mantenix.usuarios (email, nombre, hash_password) VALUES ($1, $2, $3) RETURNING id',
          [datos.email, datos.nombre, hash],
        ));
      }
      const { rowCount } = await db.query(
        'INSERT INTO mantenix.membresias (usuario_id, org_id, rol) VALUES ($1, $2, $3) ON CONFLICT (usuario_id, org_id) DO NOTHING',
        [rows[0].id, orgId, datos.rol],
      );
      if (rowCount === 0) throw new ErrorHttp(409, 'La persona ya es miembro de tu organización');
      return rows[0].id;
    });

    res.status(201).json({ usuario_id: usuarioId, email: datos.email, rol: datos.rol, activa: true });
  });

  rutas.patch('/:usuarioId', async (req, res) => {
    const { usuarioId } = req.params;
    if (!esUuid(usuarioId)) throw noEncontrado();
    const cambios = esquemaCambioMiembro.parse(req.body);
    // Evita que el único admin se quite el rol o se desactive por error.
    if (usuarioId === req.sesion.usuarioId) throw new ErrorHttp(409, 'No puedes cambiar tu propia membresía');

    const fila = await enTransaccion(pool, async (db) => {
      const { rows } = await db.query(
        `UPDATE mantenix.membresias
            SET rol = COALESCE($3, rol), activa = COALESCE($4, activa)
          WHERE usuario_id = $1 AND org_id = $2
          RETURNING usuario_id, rol, activa`,
        [usuarioId, req.sesion.orgId, cambios.rol ?? null, cambios.activa ?? null],
      );
      if (rows.length === 0) throw noEncontrado();
      // Al desactivar, se revocan sus sesiones en esta organización: reactivarla no las revive.
      if (cambios.activa === false) {
        await db.query(
          'UPDATE mantenix.sesiones SET revocada_en = now() WHERE usuario_id = $1 AND org_id = $2 AND revocada_en IS NULL',
          [usuarioId, req.sesion.orgId],
        );
      }
      return rows[0];
    });
    res.json(fila);
  });

  return rutas;
}
