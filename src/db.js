import { readFileSync } from 'node:fs';
import pg from 'pg';

// Nombres fijos de los roles de PostgreSQL. Las migraciones los usan tal cual.
export const ROLES_DB = Object.freeze({
  migrador: 'mantenix_migrator',
  app: 'mantenix_app',
  auditor: 'auditor_demo',
});

export function opcionesSsl(config) {
  if (config.db.sslModo !== 'verify-full') return false;
  // verify-full: cifra la conexión, valida la cadena contra el CA de RDS y comprueba
  // que el nombre del servidor coincida con el certificado.
  return { ca: readFileSync(config.db.sslCaArchivo, 'utf8'), rejectUnauthorized: true };
}

export function crearPool(config, { usuario, password, max = 10, logger } = {}) {
  const pool = new pg.Pool({
    host: config.db.host,
    port: config.db.puerto,
    database: config.db.nombre,
    user: usuario,
    password,
    ssl: opcionesSsl(config),
    max,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
    application_name: 'mantenix',
  });
  // Sin este manejador, un error en una conexión inactiva tumba el proceso.
  pool.on('error', (err) => logger?.error({ err: { message: err.message, code: err.code } }, 'error en conexión inactiva de PostgreSQL'));
  return pool;
}

export async function enTransaccion(pool, fn) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const resultado = await fn(cliente);
    await cliente.query('COMMIT');
    return resultado;
  } catch (err) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    cliente.release();
  }
}
