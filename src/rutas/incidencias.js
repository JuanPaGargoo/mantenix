import { Router } from 'express';
import { enTransaccion } from '../db.js';
import { ErrorHttp, noEncontrado } from '../errores.js';
import { requerirRol } from '../middleware/autenticacion.js';
import {
  esquemaCambioIncidencia,
  esquemaFiltroIncidencias,
  esquemaNuevaIncidencia,
  esUuid,
  transicionPermitida,
} from '../validacion.js';

const TODOS = ['admin', 'capturista', 'lector'];

const TIPO_POR_CAMPO = {
  estado: 'ESTADO_CAMBIADO',
  responsable: 'ASIGNADA',
  prioridad: 'PRIORIDAD_CAMBIADA',
};

// Toda consulta lleva org_id = organización de la sesión. Un id de otra organización
// simplemente no aparece, y la API responde 404 sin revelar que existe.
const SELECT_INCIDENCIA = `
  SELECT i.id, i.area_id, a.nombre AS area, i.titulo, i.descripcion, i.categoria, i.prioridad,
         i.estado, i.responsable, i.activa, i.creada_en, i.actualizada_en, u.email AS creada_por
    FROM mantenix.incidencias i
    JOIN mantenix.areas a ON a.org_id = i.org_id AND a.id = i.area_id
    JOIN mantenix.usuarios u ON u.id = i.creada_por`;

function idDeRuta(req) {
  const { id } = req.params;
  if (!esUuid(id)) throw noEncontrado();
  return id;
}

async function obtener(db, orgId, id) {
  const { rows } = await db.query(`${SELECT_INCIDENCIA} WHERE i.org_id = $1 AND i.id = $2`, [orgId, id]);
  return rows[0];
}

// Bloquea la fila dentro de la transacción para que dos cambios simultáneos no se pisen.
async function bloquearParaCambio(db, orgId, id) {
  const { rows } = await db.query(
    'SELECT estado, prioridad, responsable, activa FROM mantenix.incidencias WHERE org_id = $1 AND id = $2 FOR UPDATE',
    [orgId, id],
  );
  const actual = rows[0];
  if (!actual) throw noEncontrado();
  if (!actual.activa) throw new ErrorHttp(409, 'La incidencia está cancelada');
  return actual;
}

export function rutasIncidencias({ pool, eventos }) {
  const rutas = Router();

  rutas.get('/', requerirRol(...TODOS), async (req, res) => {
    const { incluirCanceladas } = esquemaFiltroIncidencias.parse(req.query);
    const { rows } = await pool.query(
      `${SELECT_INCIDENCIA} WHERE i.org_id = $1 AND ($2::boolean OR i.activa) ORDER BY i.creada_en DESC LIMIT 200`,
      [req.sesion.orgId, incluirCanceladas === 'true'],
    );
    res.json({ incidencias: rows });
  });

  rutas.get('/:id', requerirRol(...TODOS), async (req, res) => {
    const incidencia = await obtener(pool, req.sesion.orgId, idDeRuta(req));
    if (!incidencia) throw noEncontrado();
    res.json(incidencia);
  });

  rutas.post('/', requerirRol('capturista'), async (req, res) => {
    const datos = esquemaNuevaIncidencia.parse(req.body);
    const { orgId, usuarioId, email, rol } = req.sesion;

    // Registro en PostgreSQL y evento en DynamoDB dentro de la misma transacción:
    // si DynamoDB falla, se hace ROLLBACK y no queda una incidencia sin su evento CREADA.
    const id = await enTransaccion(pool, async (db) => {
      const { rows } = await db.query(
        `INSERT INTO mantenix.incidencias (org_id, area_id, titulo, descripcion, categoria, prioridad, responsable, creada_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [orgId, datos.area_id, datos.titulo, datos.descripcion, datos.categoria, datos.prioridad, datos.responsable ?? null, usuarioId],
      );
      const nuevoId = rows[0].id;
      await eventos.registrar({
        orgId,
        incidenciaId: nuevoId,
        tipo: 'CREADA',
        actor: email,
        rol,
        despues: { titulo: datos.titulo, estado: 'abierta', prioridad: datos.prioridad, categoria: datos.categoria },
        requestId: req.id,
      });
      return nuevoId;
    });

    res.status(201).location(`/api/incidencias/${id}`).json(await obtener(pool, orgId, id));
  });

  rutas.patch('/:id', requerirRol('capturista'), async (req, res) => {
    const id = idDeRuta(req);
    const cambios = esquemaCambioIncidencia.parse(req.body);
    const { orgId, email, rol } = req.sesion;

    await enTransaccion(pool, async (db) => {
      const actual = await bloquearParaCambio(db, orgId, id);
      if (cambios.estado && cambios.estado !== actual.estado && !transicionPermitida(actual.estado, cambios.estado)) {
        throw new ErrorHttp(409, `No se puede pasar de ${actual.estado} a ${cambios.estado}`);
      }

      const final = { ...actual, ...cambios };
      const diferencias = Object.keys(TIPO_POR_CAMPO).filter((campo) => campo in cambios && cambios[campo] !== actual[campo]);
      if (diferencias.length === 0) return;

      // Consulta fija y parametrizada: nunca se arma SQL con datos del cliente.
      await db.query(
        `UPDATE mantenix.incidencias
            SET estado = $3, prioridad = $4, responsable = $5, actualizada_en = now()
          WHERE org_id = $1 AND id = $2`,
        [orgId, id, final.estado, final.prioridad, final.responsable],
      );
      // Un milisegundo de diferencia entre eventos de la misma petición: la clave de
      // ordenamiento empieza con la fecha, así el historial conserva el orden.
      const inicio = Date.now();
      for (const [i, campo] of diferencias.entries()) {
        await eventos.registrar({
          fecha: new Date(inicio + i),
          orgId,
          incidenciaId: id,
          tipo: TIPO_POR_CAMPO[campo],
          actor: email,
          rol,
          antes: { [campo]: actual[campo] },
          despues: { [campo]: final[campo] },
          requestId: req.id,
        });
      }
    });

    res.json(await obtener(pool, orgId, id));
  });

  // Baja lógica: la fila se conserva con activa = false. La cuenta de la API no tiene DELETE.
  rutas.delete('/:id', requerirRol('capturista'), async (req, res) => {
    const id = idDeRuta(req);
    const { orgId, email, rol } = req.sesion;

    await enTransaccion(pool, async (db) => {
      await bloquearParaCambio(db, orgId, id);
      await db.query('UPDATE mantenix.incidencias SET activa = false, actualizada_en = now() WHERE org_id = $1 AND id = $2', [orgId, id]);
      await eventos.registrar({
        orgId,
        incidenciaId: id,
        tipo: 'CANCELADA',
        actor: email,
        rol,
        antes: { activa: true },
        despues: { activa: false },
        requestId: req.id,
      });
    });

    res.json(await obtener(pool, orgId, id));
  });

  rutas.get('/:id/historial', requerirRol(...TODOS), async (req, res) => {
    const id = idDeRuta(req);
    const { orgId } = req.sesion;
    // Primero se confirma en PostgreSQL que la incidencia es de la organización de la sesión;
    // solo entonces se arma la clave de DynamoDB, también con el org_id de la sesión.
    const { rowCount } = await pool.query('SELECT 1 FROM mantenix.incidencias WHERE org_id = $1 AND id = $2', [orgId, id]);
    if (rowCount === 0) throw noEncontrado();
    res.json({ eventos: await eventos.historial({ orgId, incidenciaId: id }) });
  });

  return rutas;
}
