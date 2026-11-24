import pino from 'pino';

export function crearLogger(nivel = 'info') {
  return pino({
    level: nivel,
    base: { app: 'mantenix' },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Red de seguridad: si algún día se registra un objeto con estos campos, salen ocultos.
    redact: {
      paths: ['password', '*.password', 'password_temporal', '*.password_temporal', 'hash_password', '*.hash_password', 'token', '*.token', 'cookie', '*.cookie'],
      censor: '[oculto]',
    },
  });
}
