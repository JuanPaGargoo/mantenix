// Configuración leída de variables de entorno. Falla al arrancar si falta algo obligatorio,
// en lugar de fallar a medias con la primera petición.

function leer(env, nombre, { requerida = false, porDefecto } = {}) {
  const valor = env[nombre];
  if (valor === undefined || valor === '') {
    if (requerida) throw new Error(`Falta la variable de entorno ${nombre}`);
    return porDefecto;
  }
  return valor;
}

function entero(env, nombre, porDefecto) {
  const valor = leer(env, nombre, { porDefecto: String(porDefecto) });
  const numero = Number.parseInt(valor, 10);
  if (!Number.isInteger(numero) || numero < 0) throw new Error(`${nombre} debe ser un entero no negativo`);
  return numero;
}

function booleano(env, nombre, porDefecto) {
  const valor = leer(env, nombre);
  if (valor === undefined) return porDefecto;
  if (valor === 'true') return true;
  if (valor === 'false') return false;
  throw new Error(`${nombre} debe ser true o false`);
}

function proxyConfiable(valor) {
  if (valor === undefined || valor === 'false') return false;
  if (/^\d+$/.test(valor)) return Number(valor);
  return valor; // por ejemplo "loopback"
}

export function cargarConfig(env = process.env) {
  const entorno = leer(env, 'NODE_ENV', { porDefecto: 'development' });
  const produccion = entorno === 'production';

  const dynamoEndpoint = leer(env, 'DYNAMODB_ENDPOINT');
  if (!produccion && !dynamoEndpoint) {
    throw new Error('DYNAMODB_ENDPOINT es obligatorio fuera de producción, para no escribir en AWS por accidente');
  }

  const sslModo = leer(env, 'DB_SSL_MODE', { porDefecto: produccion ? 'verify-full' : 'disable' });
  if (!['disable', 'verify-full'].includes(sslModo)) throw new Error('DB_SSL_MODE debe ser disable o verify-full');

  return Object.freeze({
    entorno,
    produccion,
    host: leer(env, 'HOST', { porDefecto: '127.0.0.1' }),
    puerto: entero(env, 'PORT', 3000),
    nivelLog: leer(env, 'LOG_LEVEL', { porDefecto: 'info' }),
    db: Object.freeze({
      host: leer(env, 'PGHOST', { porDefecto: '127.0.0.1' }),
      puerto: entero(env, 'PGPORT', 5432),
      nombre: leer(env, 'PGDATABASE', { porDefecto: 'mantenix' }),
      sslModo,
      sslCaArchivo: leer(env, 'DB_SSL_CA_FILE', { requerida: sslModo === 'verify-full' }),
    }),
    aws: Object.freeze({
      region: leer(env, 'AWS_REGION', { porDefecto: 'us-east-2' }),
      tablaEventos: leer(env, 'DYNAMODB_TABLE', { porDefecto: 'mantenix-eventos' }),
      dynamoEndpoint,
    }),
    sesion: Object.freeze({
      ttlHoras: entero(env, 'SESSION_TTL_HOURS', 8),
      cookieSegura: booleano(env, 'COOKIE_SECURE', true),
    }),
    limites: Object.freeze({
      apiMax: entero(env, 'RATE_LIMIT_API_MAX', 100),
      apiVentanaMs: 15 * 60 * 1000,
      loginMax: entero(env, 'RATE_LIMIT_LOGIN_MAX', 5),
      loginVentanaMs: 60 * 1000,
    }),
    proxyConfiable: proxyConfiable(leer(env, 'TRUST_PROXY')),
    servirEstaticos: booleano(env, 'SERVE_STATIC', !produccion),
  });
}

// Contraseñas de base de datos: se leen solo donde se necesitan, nunca se guardan en el objeto
// de configuración (así no terminan en un registro por accidente).
export function secreto(nombre, env = process.env) {
  return leer(env, nombre, { requerida: true });
}
