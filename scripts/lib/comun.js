const HOSTS_LOCALES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

// Las operaciones destructivas (vaciar tablas, borrar la tabla de eventos) solo corren
// contra los contenedores locales. Nunca contra RDS ni contra DynamoDB en AWS.
export function exigirEntornoLocal(config) {
  if (config.produccion) throw new Error('Operación destructiva bloqueada: NODE_ENV=production');
  if (!HOSTS_LOCALES.has(config.db.host)) throw new Error(`Operación destructiva bloqueada: PGHOST=${config.db.host} no es local`);
  const endpoint = config.aws.dynamoEndpoint ? new URL(config.aws.dynamoEndpoint) : null;
  if (!endpoint || !HOSTS_LOCALES.has(endpoint.hostname)) {
    throw new Error('Operación destructiva bloqueada: DYNAMODB_ENDPOINT no apunta a DynamoDB Local');
  }
}

export async function conReintentos(fn, { intentos = 15, esperaMs = 1000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const deRed = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(err?.code) || err?.name === 'TimeoutError';
      if (!deRed || i >= intentos) throw err;
      await new Promise((r) => setTimeout(r, esperaMs));
    }
  }
}

export function ejecutar(principal) {
  principal().then(
    () => process.exit(process.exitCode ?? 0),
    (err) => {
      console.error(`ERROR: ${err.message}`);
      if (err.code === 'ECONNREFUSED') console.error('No hay servicio escuchando en esa dirección. ¿Ya corriste "npm run db:up"?');
      process.exit(1);
    },
  );
}
