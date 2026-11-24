// Paso 1 de la base: crea los roles y los privilegios a nivel de base de datos.
// Corre con la cuenta maestra (postgres en local, la cuenta maestra de RDS en AWS).
// Es idempotente: si un rol ya existe, solo actualiza su contraseña.
import { cargarConfig, secreto } from '../src/config.js';
import { crearPool, ROLES_DB } from '../src/db.js';
import { conReintentos, ejecutar } from './lib/comun.js';

ejecutar(async () => {
  const config = cargarConfig();
  const pool = crearPool(config, { usuario: secreto('DB_MASTER_USER'), password: secreto('DB_MASTER_PASSWORD'), max: 1 });

  // Los nombres y contraseñas no pueden ir como parámetros en CREATE ROLE, así que el propio
  // servidor arma la sentencia con format(): %I escapa identificadores y %L literales.
  const ejecutarFormateado = async (plantilla, ...valores) => {
    const parametros = valores.map((_, i) => `$${i + 1}::text`).join(', ');
    const { rows } = await pool.query(`SELECT format('${plantilla}', ${parametros}) AS sql`, valores);
    await pool.query(rows[0].sql);
  };

  try {
    await conReintentos(() => pool.query('SELECT 1'));

    const roles = [
      [ROLES_DB.migrador, secreto('DB_MIGRATOR_PASSWORD')],
      [ROLES_DB.app, secreto('DB_APP_PASSWORD')],
      [ROLES_DB.auditor, secreto('DB_AUDITOR_PASSWORD')],
    ];
    for (const [rol, password] of roles) {
      const { rowCount } = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [rol]);
      if (rowCount === 0) {
        await ejecutarFormateado('CREATE ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', rol, password);
        console.log(`Rol creado: ${rol}`);
      } else {
        await ejecutarFormateado('ALTER ROLE %I WITH LOGIN PASSWORD %L', rol, password);
        console.log(`Rol existente, contraseña actualizada: ${rol}`);
      }
    }

    const base = config.db.nombre;
    // Por defecto, PUBLIC (cualquier rol) puede conectarse y crear tablas temporales. Se quita
    // y solo se concede CONNECT a los tres roles de la aplicación.
    await ejecutarFormateado('REVOKE ALL ON DATABASE %I FROM PUBLIC', base);
    await ejecutarFormateado('GRANT CONNECT ON DATABASE %I TO mantenix_migrator, mantenix_app, auditor_demo', base);
    // El migrador crea los esquemas (y queda como su dueño). La app y el auditor no.
    await ejecutarFormateado('GRANT CREATE ON DATABASE %I TO mantenix_migrator', base);
    // PostgreSQL 15+ ya lo hace por defecto; se deja explícito.
    await pool.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');

    console.log(`Privilegios de la base ${base} configurados.`);
  } finally {
    await pool.end();
  }
});
