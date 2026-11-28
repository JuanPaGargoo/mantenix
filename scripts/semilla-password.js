// Pone SEED_PASSWORD como contraseña de los seis usuarios de prueba (por ejemplo, después de
// cambiar el secreto para la demostración). Solo toca esos usuarios; no cambia incidencias ni eventos.
import bcrypt from 'bcryptjs';
import { cargarConfig, secreto } from '../src/config.js';
import { crearPool, ROLES_DB } from '../src/db.js';
import { COSTO_BCRYPT } from '../src/rutas/auth.js';
import { ejecutar } from './lib/comun.js';
import { ORGANIZACIONES, usuariosDe } from './lib/semilla.js';

ejecutar(async () => {
  const config = cargarConfig();
  const pool = crearPool(config, { usuario: ROLES_DB.migrador, password: secreto('DB_MIGRATOR_PASSWORD'), max: 1 });
  try {
    const hash = await bcrypt.hash(secreto('SEED_PASSWORD'), COSTO_BCRYPT);
    const correos = ORGANIZACIONES.flatMap((org) => usuariosDe(org).map((u) => u.email));
    const { rowCount } = await pool.query('UPDATE mantenix.usuarios SET hash_password = $1 WHERE email = ANY($2::text[])', [hash, correos]);
    // Las sesiones abiertas con la contraseña anterior dejan de valer.
    await pool.query('DELETE FROM mantenix.sesiones WHERE usuario_id IN (SELECT id FROM mantenix.usuarios WHERE email = ANY($1::text[]))', [correos]);
    console.log(`Contraseña actualizada en ${rowCount} usuarios de prueba: ${correos.join(', ')}`);
  } finally {
    await pool.end();
  }
});
