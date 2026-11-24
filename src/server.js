import { crearApp } from './app.js';
import { cargarConfig, secreto } from './config.js';
import { crearPool, ROLES_DB } from './db.js';
import { crearClienteDynamo, crearRepositorioEventos } from './eventos.js';
import { crearLogger } from './logger.js';

const config = cargarConfig();
const logger = crearLogger(config.nivelLog);

// La API se conecta solo con la cuenta de ejecución (sin CREATE ni DELETE).
const pool = crearPool(config, { usuario: ROLES_DB.app, password: secreto('DB_APP_PASSWORD'), logger });
const eventos = crearRepositorioEventos({ dynamo: crearClienteDynamo(config), tabla: config.aws.tablaEventos });
const app = crearApp({ config, pool, eventos, logger });

const servidor = app.listen(config.puerto, config.host, () => {
  logger.info({ host: config.host, puerto: config.puerto, entorno: config.entorno }, 'Mantenix escuchando');
});

function apagar(senal) {
  logger.info({ senal }, 'apagando');
  servidor.close(() => pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => apagar('SIGTERM'));
process.on('SIGINT', () => apagar('SIGINT'));
