// Paso 2 de la base: aplica las migraciones de db/migraciones en orden, como mantenix_migrator.
// Cada migración corre en su propia transacción y queda registrada con su checksum.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, secreto } from '../src/config.js';
import { crearPool, ROLES_DB } from '../src/db.js';
import { conReintentos, ejecutar } from './lib/comun.js';

const CARPETA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migraciones');

ejecutar(async () => {
  const config = cargarConfig();
  const pool = crearPool(config, { usuario: ROLES_DB.migrador, password: secreto('DB_MIGRATOR_PASSWORD'), max: 1 });
  const cliente = await conReintentos(() => pool.connect());

  try {
    // Evita que dos procesos migren al mismo tiempo.
    await cliente.query("SELECT pg_advisory_lock(hashtext('mantenix_migraciones'))");
    // Registro de migraciones en un esquema aparte, sin privilegios para la app.
    await cliente.query('CREATE SCHEMA IF NOT EXISTS mantenix_meta');
    await cliente.query(`CREATE TABLE IF NOT EXISTS mantenix_meta.migraciones (
      nombre text PRIMARY KEY,
      checksum text NOT NULL,
      aplicada_en timestamptz NOT NULL DEFAULT now()
    )`);

    const { rows } = await cliente.query('SELECT nombre, checksum FROM mantenix_meta.migraciones');
    const aplicadas = new Map(rows.map((r) => [r.nombre, r.checksum]));
    const archivos = readdirSync(CARPETA).filter((f) => /^\d{3}_[\w-]+\.sql$/.test(f)).sort();

    let nuevas = 0;
    for (const archivo of archivos) {
      // Se normalizan los fines de línea para que el checksum sea igual en Windows y en Linux.
      const sql = readFileSync(path.join(CARPETA, archivo), 'utf8').replace(/\r\n/g, '\n');
      const checksum = createHash('sha256').update(sql).digest('hex');

      if (aplicadas.has(archivo)) {
        if (aplicadas.get(archivo) !== checksum) {
          throw new Error(`La migración ${archivo} cambió después de aplicarse. Crea una migración nueva en lugar de editarla.`);
        }
        continue;
      }

      await cliente.query('BEGIN');
      try {
        await cliente.query(sql);
        await cliente.query('INSERT INTO mantenix_meta.migraciones (nombre, checksum) VALUES ($1, $2)', [archivo, checksum]);
        await cliente.query('COMMIT');
      } catch (err) {
        await cliente.query('ROLLBACK');
        throw new Error(`Falló ${archivo}: ${err.message}`);
      }
      console.log(`Aplicada: ${archivo}`);
      nuevas++;
    }
    console.log(nuevas === 0 ? 'Sin migraciones pendientes.' : `${nuevas} migración(es) aplicada(s).`);
  } finally {
    await cliente.query("SELECT pg_advisory_unlock(hashtext('mantenix_migraciones'))").catch(() => {});
    cliente.release();
    await pool.end();
  }
});
