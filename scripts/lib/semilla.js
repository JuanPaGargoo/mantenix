import bcrypt from 'bcryptjs';
import { enTransaccion } from '../../src/db.js';
import { COSTO_BCRYPT } from '../../src/rutas/auth.js';

const DIA = 24 * 3600 * 1000;
const RUTA_ESTADOS = ['abierta', 'en_proceso', 'resuelta', 'cerrada'];

// Dos organizaciones ficticias con los mismos tres roles y datos distintos.
export const ORGANIZACIONES = [
  {
    clave: 'org_a',
    nombre: 'Residencial Los Pinos',
    sufijo: 'a',
    areas: ['Alberca', 'Elevador B', 'Estacionamiento'],
    incidencias: [
      { titulo: 'Fuga en regadera de la alberca', area: 'Alberca', categoria: 'fuga', prioridad: 'alta', estado: 'abierta', responsable: null, diasAtras: 1 },
      { titulo: 'Elevador B se detiene entre pisos', area: 'Elevador B', categoria: 'elevador', prioridad: 'urgente', estado: 'en_proceso', responsable: 'Elevadores del Norte', diasAtras: 3 },
      { titulo: 'Lámpara fundida en el cajón 14', area: 'Estacionamiento', categoria: 'alumbrado', prioridad: 'baja', estado: 'resuelta', responsable: 'Conserje', diasAtras: 6 },
      { titulo: 'La pluma del estacionamiento no abre con tarjeta', area: 'Estacionamiento', categoria: 'acceso', prioridad: 'media', estado: 'abierta', responsable: null, diasAtras: 2 },
      { titulo: 'Limpieza del filtro de la alberca', area: 'Alberca', categoria: 'limpieza', prioridad: 'media', estado: 'cerrada', responsable: 'Mantenimiento Acuático', diasAtras: 10 },
    ],
  },
  {
    clave: 'org_b',
    nombre: 'Torres del Valle',
    sufijo: 'b',
    areas: ['Gimnasio', 'Elevador 1', 'Portón principal'],
    incidencias: [
      { titulo: 'Caminadora del gimnasio sin corriente', area: 'Gimnasio', categoria: 'electrico', prioridad: 'media', estado: 'abierta', responsable: null, diasAtras: 1 },
      { titulo: 'Elevador 1 hace ruido al subir', area: 'Elevador 1', categoria: 'elevador', prioridad: 'alta', estado: 'en_proceso', responsable: 'Elevadores del Norte', diasAtras: 4 },
      { titulo: 'El portón principal tarda en cerrar', area: 'Portón principal', categoria: 'acceso', prioridad: 'alta', estado: 'resuelta', responsable: 'Herrería Torres', diasAtras: 7 },
      { titulo: 'Fuga en el baño del gimnasio', area: 'Gimnasio', categoria: 'fuga', prioridad: 'urgente', estado: 'abierta', responsable: null, diasAtras: 0 },
      { titulo: 'Foco fundido frente al portón', area: 'Portón principal', categoria: 'alumbrado', prioridad: 'baja', estado: 'cerrada', responsable: 'Conserje', diasAtras: 12 },
    ],
  },
];

export const usuariosDe = (org) => [
  { email: `admin.${org.sufijo}@mantenix.test`, nombre: `Admin ${org.nombre}`, rol: 'admin' },
  { email: `captura.${org.sufijo}@mantenix.test`, nombre: `Captura ${org.nombre}`, rol: 'capturista' },
  { email: `lector.${org.sufijo}@mantenix.test`, nombre: `Lector ${org.nombre}`, rol: 'lector' },
];

// Se ejecuta con la cuenta mantenix_migrator (dueña del esquema).
export async function sembrar({ pool, eventos, password, reiniciar = false }) {
  if (!password || password.length < 12) throw new Error('SEED_PASSWORD debe tener al menos 12 caracteres');

  if (reiniciar) {
    await pool.query(
      'TRUNCATE mantenix.sesiones, mantenix.incidencias, mantenix.areas, mantenix.membresias, mantenix.usuarios, mantenix.organizaciones',
    );
  } else {
    const { rowCount } = await pool.query("SELECT 1 FROM mantenix.organizaciones WHERE clave = 'org_a'");
    if (rowCount > 0) return { creado: false };
  }

  // Un hash por usuario (cada uno con su propia sal), calculado antes de abrir la transacción.
  const hashes = new Map();
  for (const org of ORGANIZACIONES) {
    for (const u of usuariosDe(org)) hashes.set(u.email, await bcrypt.hash(password, COSTO_BCRYPT));
  }

  const resumen = {};
  await enTransaccion(pool, async (db) => {
    for (const org of ORGANIZACIONES) {
      const { rows: [{ id: orgId }] } = await db.query(
        'INSERT INTO mantenix.organizaciones (clave, nombre) VALUES ($1, $2) RETURNING id',
        [org.clave, org.nombre],
      );

      const areas = new Map();
      for (const nombre of org.areas) {
        const { rows: [{ id }] } = await db.query('INSERT INTO mantenix.areas (org_id, nombre) VALUES ($1, $2) RETURNING id', [orgId, nombre]);
        areas.set(nombre, id);
      }

      const usuarios = new Map();
      for (const u of usuariosDe(org)) {
        const { rows: [{ id }] } = await db.query(
          'INSERT INTO mantenix.usuarios (email, nombre, hash_password) VALUES ($1, $2, $3) RETURNING id',
          [u.email, u.nombre, hashes.get(u.email)],
        );
        await db.query('INSERT INTO mantenix.membresias (usuario_id, org_id, rol) VALUES ($1, $2, $3)', [id, orgId, u.rol]);
        usuarios.set(u.rol, { id, email: u.email });
      }

      const capturista = usuarios.get('capturista');
      for (const inc of org.incidencias) {
        const creada = new Date(Date.now() - inc.diasAtras * DIA - 3600 * 1000);
        const { rows: [{ id }] } = await db.query(
          `INSERT INTO mantenix.incidencias
             (org_id, area_id, titulo, descripcion, categoria, prioridad, estado, responsable, creada_por, creada_en, actualizada_en)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
           RETURNING id`,
          [orgId, areas.get(inc.area), inc.titulo, 'Dato de prueba (ficticio).', inc.categoria, inc.prioridad, inc.estado, inc.responsable, capturista.id, creada],
        );

        // Historial coherente con el estado: CREADA, ASIGNADA y un cambio por cada paso de estado.
        const base = { orgId, incidenciaId: id, actor: capturista.email, rol: 'capturista', requestId: 'semilla' };
        let momento = creada.getTime();
        const siguiente = () => new Date((momento += 2 * 3600 * 1000));
        await eventos.registrar({ ...base, tipo: 'CREADA', despues: { titulo: inc.titulo, estado: 'abierta', prioridad: inc.prioridad, categoria: inc.categoria }, fecha: creada });
        if (inc.responsable) {
          await eventos.registrar({ ...base, tipo: 'ASIGNADA', antes: { responsable: null }, despues: { responsable: inc.responsable }, fecha: siguiente() });
        }
        for (let i = 1; i <= RUTA_ESTADOS.indexOf(inc.estado); i++) {
          await eventos.registrar({ ...base, tipo: 'ESTADO_CAMBIADO', antes: { estado: RUTA_ESTADOS[i - 1] }, despues: { estado: RUTA_ESTADOS[i] }, fecha: siguiente() });
        }
      }
      resumen[org.clave] = { orgId, areas: areas.size, usuarios: usuarios.size, incidencias: org.incidencias.length };
    }
  });

  return { creado: true, resumen };
}
