import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { ErrorHttp, manejadorErrores } from './errores.js';
import { cargarSesion, requerirSesion } from './middleware/autenticacion.js';
import { registroPeticiones } from './middleware/registro.js';
import { rutasAreas } from './rutas/areas.js';
import { rutasAuth } from './rutas/auth.js';
import { rutasIncidencias } from './rutas/incidencias.js';
import { rutasMiembros } from './rutas/miembros.js';

const CARPETA_WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');

function limitador(limite, ventanaMs) {
  return rateLimit({
    windowMs: ventanaMs,
    limit: limite,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Demasiadas solicitudes, intenta más tarde', request_id: req.id }),
  });
}

export function crearApp({ config, pool, eventos, logger }) {
  const app = express();
  // Cuántos proxies hay delante (Nginx y CloudFront en AWS). Define de dónde sale req.ip,
  // que usa el límite de solicitudes.
  app.set('trust proxy', config.proxyConfiable);

  app.use(registroPeticiones(logger));
  app.use(helmet());

  // /api/health va antes del límite de solicitudes: la medición de disponibilidad la consulta
  // muchas veces seguidas. No revela versión, configuración ni dependencias.
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

  app.use('/api', limitador(config.limites.apiMax, config.limites.apiVentanaMs));
  app.use('/api', express.json({ limit: '20kb' }));
  app.use('/api', cookieParser());
  app.use('/api', cargarSesion({ pool, config }));

  app.use('/api/auth', rutasAuth({ pool, config, limiteLogin: limitador(config.limites.loginMax, config.limites.loginVentanaMs) }));
  app.get('/api/me', requerirSesion, (req, res) => {
    const { usuarioId, email, nombre, orgId, orgNombre, rol } = req.sesion;
    res.json({ usuario: { id: usuarioId, email, nombre }, organizacion: { id: orgId, nombre: orgNombre }, rol });
  });
  app.use('/api/areas', requerirSesion, rutasAreas({ pool }));
  app.use('/api/incidencias', requerirSesion, rutasIncidencias({ pool, eventos }));
  app.use('/api/miembros', requerirSesion, rutasMiembros({ pool }));
  app.use('/api', () => {
    throw new ErrorHttp(404, 'Ruta no encontrada');
  });

  // Solo en local. En AWS los estáticos salen de S3 por CloudFront (OAC).
  if (config.servirEstaticos) app.use(express.static(CARPETA_WEB));

  app.use(manejadorErrores(logger));
  return app;
}
