// Carga las dos organizaciones ficticias. Sin argumentos, no hace nada si ya hay datos.
// Con --reiniciar (solo local) vacía las tablas, recrea la tabla de eventos y vuelve a cargar.
import { cargarConfig, secreto } from '../src/config.js';
import { crearPool, ROLES_DB } from '../src/db.js';
import { crearClienteDynamo, crearClienteDynamoBase, crearRepositorioEventos } from '../src/eventos.js';
import { ejecutar, exigirEntornoLocal } from './lib/comun.js';
import { ORGANIZACIONES, sembrar, usuariosDe } from './lib/semilla.js';
import { borrarTablaEventos, crearTablaEventos } from './lib/tabla-eventos.js';

ejecutar(async () => {
  const config = cargarConfig();
  const reiniciar = process.argv.includes('--reiniciar');
  if (reiniciar) {
    exigirEntornoLocal(config);
    const base = crearClienteDynamoBase(config);
    await borrarTablaEventos(base, config.aws.tablaEventos);
    await crearTablaEventos(base, config.aws.tablaEventos);
  }

  const pool = crearPool(config, { usuario: ROLES_DB.migrador, password: secreto('DB_MIGRATOR_PASSWORD'), max: 2 });
  const eventos = crearRepositorioEventos({ dynamo: crearClienteDynamo(config), tabla: config.aws.tablaEventos });
  try {
    const { creado, resumen } = await sembrar({ pool, eventos, password: secreto('SEED_PASSWORD'), reiniciar });
    if (!creado) {
      console.log('Ya hay datos semilla; no se cambió nada. Usa "npm run seed -- --reiniciar" para recargarlos (solo local).');
      return;
    }
    for (const org of ORGANIZACIONES) {
      const r = resumen[org.clave];
      console.log(`${org.nombre} (${org.clave}): ${r.areas} áreas, ${r.incidencias} incidencias`);
      for (const u of usuariosDe(org)) console.log(`  ${u.rol.padEnd(10)} ${u.email}`);
    }
    console.log('Contraseña de todos los usuarios de prueba: el valor de SEED_PASSWORD en .env');
  } finally {
    await pool.end();
  }
});
