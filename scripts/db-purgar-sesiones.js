// Borra sesiones vencidas o revocadas hace más de un día. Corre como mantenix_migrator,
// porque la cuenta de la API no tiene DELETE.
import { cargarConfig, secreto } from '../src/config.js';
import { crearPool, ROLES_DB } from '../src/db.js';
import { ejecutar } from './lib/comun.js';

ejecutar(async () => {
  const config = cargarConfig();
  const pool = crearPool(config, { usuario: ROLES_DB.migrador, password: secreto('DB_MIGRATOR_PASSWORD'), max: 1 });
  try {
    const { rowCount } = await pool.query(
      "DELETE FROM mantenix.sesiones WHERE expira_en < now() - interval '1 day' OR revocada_en < now() - interval '1 day'",
    );
    console.log(`Sesiones eliminadas: ${rowCount}`);
  } finally {
    await pool.end();
  }
});
