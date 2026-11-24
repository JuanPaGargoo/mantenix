// Evidencia de P07: muestra el permiso configurado y su efecto en operaciones concretas.
//   DAC: el dueño de demo.prueba_dac concede SELECT a auditor_demo, se lee, se revoca y se vuelve a intentar.
//   Mínimo privilegio: mantenix_app opera datos, pero no puede crear tablas, borrar ni cambiar org_id.
// Termina con código 1 si algún resultado no coincide con lo esperado.
import { cargarConfig, secreto } from '../src/config.js';
import { crearPool, ROLES_DB } from '../src/db.js';
import { ejecutar } from './lib/comun.js';

const ahora = () => new Date().toISOString().slice(11, 19);

ejecutar(async () => {
  const config = cargarConfig();
  const dueno = crearPool(config, { usuario: ROLES_DB.migrador, password: secreto('DB_MIGRATOR_PASSWORD'), max: 1 });
  const auditor = crearPool(config, { usuario: ROLES_DB.auditor, password: secreto('DB_AUDITOR_PASSWORD'), max: 1 });
  const app = crearPool(config, { usuario: ROLES_DB.app, password: secreto('DB_APP_PASSWORD'), max: 1 });
  let fallas = 0;

  async function paso(identidad, pool, sql, esperado) {
    let obtenido;
    let detalle;
    try {
      const r = await pool.query(sql);
      obtenido = 'permitido';
      detalle = r.command === 'SELECT' ? `${r.rowCount} fila(s)` : r.command;
    } catch (err) {
      obtenido = err.code === '42501' ? 'denegado' : 'error';
      detalle = `${err.code}: ${err.message}`;
    }
    const ok = obtenido === esperado;
    if (!ok) fallas++;
    console.log(`[${ahora()}] ${ok ? 'OK   ' : 'FALLA'} ${identidad.padEnd(17)} ${sql}`);
    console.log(`           esperado: ${esperado} | obtenido: ${obtenido} (${detalle})`);
  }

  try {
    console.log('Privilegios configurados para mantenix_app (information_schema):');
    const { rows: tablas } = await dueno.query(
      `SELECT table_schema || '.' || table_name AS tabla, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privilegios
         FROM information_schema.role_table_grants WHERE grantee = 'mantenix_app' GROUP BY 1 ORDER BY 1`,
    );
    for (const t of tablas) console.log(`  ${t.tabla.padEnd(28)} ${t.privilegios}`);
    const { rows: columnas } = await dueno.query(
      `SELECT table_name || '.' || column_name AS columna FROM information_schema.column_privileges
        WHERE grantee = 'mantenix_app' AND privilege_type = 'UPDATE' ORDER BY 1`,
    );
    console.log(`  UPDATE por columna: ${columnas.map((c) => c.columna).join(', ')}\n`);

    console.log('DAC: el dueño de la tabla decide quién la lee.');
    await dueno.query('REVOKE ALL ON demo.prueba_dac FROM auditor_demo'); // punto de partida conocido
    await paso('auditor_demo', auditor, 'SELECT * FROM demo.prueba_dac', 'denegado');
    await paso('mantenix_migrator', dueno, 'GRANT SELECT ON demo.prueba_dac TO auditor_demo', 'permitido');
    await paso('auditor_demo', auditor, 'SELECT * FROM demo.prueba_dac', 'permitido');
    await paso('mantenix_migrator', dueno, 'REVOKE SELECT ON demo.prueba_dac FROM auditor_demo', 'permitido');
    await paso('auditor_demo', auditor, 'SELECT * FROM demo.prueba_dac', 'denegado');

    console.log('\nMínimo privilegio de la cuenta de ejecución:');
    await paso('mantenix_app', app, 'SELECT count(*) FROM mantenix.incidencias', 'permitido');
    await paso('mantenix_app', app, 'CREATE TABLE mantenix.intrusa (id integer)', 'denegado');
    await paso('mantenix_app', app, 'DELETE FROM mantenix.incidencias WHERE false', 'denegado');
    await paso('mantenix_app', app, 'UPDATE mantenix.incidencias SET org_id = org_id WHERE false', 'denegado');
    await paso('mantenix_app', app, 'SELECT * FROM demo.prueba_dac', 'denegado');

    console.log(fallas === 0 ? '\nTodos los resultados coinciden con lo esperado.' : `\n${fallas} resultado(s) no coinciden.`);
  } finally {
    await Promise.all([dueno.end(), auditor.end(), app.end()]);
  }
  if (fallas > 0) process.exitCode = 1;
});
