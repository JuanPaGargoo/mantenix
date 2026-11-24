import { randomUUID } from 'node:crypto';

// Una línea por petición con request_id, método, ruta, estado y duración.
// Nunca se registran cuerpos, cookies, encabezados ni la cadena de consulta.
export function registroPeticiones(logger) {
  return (req, res, next) => {
    const inicio = process.hrtime.bigint();
    req.id = randomUUID();
    res.setHeader('X-Request-Id', req.id);

    res.on('finish', () => {
      const duracionMs = Number(process.hrtime.bigint() - inicio) / 1e6;
      logger.info(
        {
          request_id: req.id,
          // CloudFront manda este identificador al origen: une la línea con su registro de acceso.
          cf_id: req.get('x-amz-cf-id'),
          metodo: req.method,
          ruta: req.originalUrl.split('?')[0],
          estado: res.statusCode,
          duracion_ms: Math.round(duracionMs * 10) / 10,
          org_id: req.sesion?.orgId,
          usuario_id: req.sesion?.usuarioId,
        },
        'peticion',
      );
    });
    next();
  };
}
