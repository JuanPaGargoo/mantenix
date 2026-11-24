// Crea la base de las pruebas de integración (mantenix_test) si no existe. Después,
// npm run test:preparar le aplica el mismo bootstrap y las mismas migraciones que a la de
// desarrollo, así que tiene el mismo esquema y los mismos privilegios.
// Corre con la cuenta maestra y con .env.test cargado después de .env.
import { cargarConfig, secreto } from '../src/config.js';
import { crearPool } from '../src/db.js';
import { conReintentos, ejecutar, exigirBaseDePruebas, exigirEntornoLocal } from './lib/comun.js';

ejecutar(async () => {
  const config = cargarConfig();
  exigirEntornoLocal(config);
  exigirBaseDePruebas(config);
  const base = config.db.nombre;

  // CREATE DATABASE no puede correr dentro de la base que crea: se conecta a la de mantenimiento.
  const pool = crearPool(
    { ...config, db: { ...config.db, nombre: 'postgres' } },
    { usuario: secreto('DB_MASTER_USER'), password: secreto('DB_MASTER_PASSWORD'), max: 1 },
  );
  try {
    await conReintentos(() => pool.query('SELECT 1'));
    const { rowCount } = await pool.query('SELECT 1 FROM pg_database WHERE datname = $1', [base]);
    if (rowCount > 0) {
      console.log(`Base de pruebas existente: ${base}`);
      return;
    }
    // El nombre no puede ir como parámetro: format() con %I lo escapa como identificador.
    const { rows } = await pool.query("SELECT format('CREATE DATABASE %I', $1::text) AS sql", [base]);
    await pool.query(rows[0].sql);
    console.log(`Base de pruebas creada: ${base}`);
  } finally {
    await pool.end();
  }
});
