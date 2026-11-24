import { ZodError } from 'zod';

export class ErrorHttp extends Error {
  constructor(estado, mensaje, detalles) {
    super(mensaje);
    this.estado = estado;
    this.detalles = detalles;
  }
}

export const noEncontrado = () => new ErrorHttp(404, 'No encontrado');

// Códigos de PostgreSQL que provienen de datos inválidos, no de fallas del servidor.
const ENTRADA_INVALIDA_PG = new Set([
  '23503', // violación de llave foránea (por ejemplo, un área de otra organización)
  '23514', // violación de CHECK
  '22P02', // representación de texto inválida
  '22001', // texto demasiado largo
]);

// Convención documentada: 400 entrada inválida, 401 sin sesión, 403 rol sin permiso,
// 404 recurso inexistente en tu organización, 409 conflicto con el estado actual.
// Los mensajes son genéricos: nunca incluyen valores recibidos ni detalles internos.
export function manejadorErrores(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    let estado = 500;
    let cuerpo = { error: 'Error interno' };

    if (err instanceof ErrorHttp) {
      estado = err.estado;
      cuerpo = { error: err.message, ...(err.detalles ?? {}) };
    } else if (err instanceof ZodError) {
      estado = 400;
      const campos = [...new Set(err.issues.map((i) => i.path.join('.') || '(cuerpo)'))];
      cuerpo = { error: 'Entrada inválida', campos };
    } else if (err?.type === 'entity.parse.failed') {
      estado = 400;
      cuerpo = { error: 'JSON inválido' };
    } else if (err?.type === 'entity.too.large') {
      estado = 413;
      cuerpo = { error: 'Cuerpo demasiado grande' };
    } else if (ENTRADA_INVALIDA_PG.has(err?.code)) {
      estado = 400;
      cuerpo = { error: 'Entrada inválida' };
    } else if (err?.code === '23505') {
      estado = 409;
      cuerpo = { error: 'El registro ya existe' };
    }

    if (estado >= 500) {
      logger.error({ request_id: req.id, err: { message: err?.message, code: err?.code, name: err?.name } }, 'error no controlado');
    }
    res.status(estado).json({ ...cuerpo, request_id: req.id });
  };
}
