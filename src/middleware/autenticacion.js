import { ErrorHttp } from '../errores.js';
import { buscarSesion } from '../sesiones.js';

// Con cookie segura se usa el prefijo __Host-: el navegador solo la acepta si llega por HTTPS,
// con Path=/ y sin Domain, así que un subdominio no puede plantar ni pisar la sesión.
export function nombreCookie(config) {
  return config.sesion.cookieSegura ? '__Host-mx_sesion' : 'mx_sesion';
}

export function opcionesCookie(config) {
  return {
    httpOnly: true,
    secure: config.sesion.cookieSegura,
    sameSite: 'strict',
    path: '/',
  };
}

export function cargarSesion({ pool, config }) {
  const nombre = nombreCookie(config);
  return async (req, _res, next) => {
    const token = req.cookies?.[nombre];
    req.sesion = token ? await buscarSesion(pool, token) : null;
    next();
  };
}

export function requerirSesion(req, _res, next) {
  if (!req.sesion) throw new ErrorHttp(401, 'Sesión requerida');
  next();
}

// RBAC: el rol se revisa antes de tocar el recurso. Un rol sin permiso recibe 403 para
// cualquier id, exista o no, así que la respuesta no revela qué registros existen.
export function requerirRol(...roles) {
  return (req, _res, next) => {
    if (!req.sesion) throw new ErrorHttp(401, 'Sesión requerida');
    if (!roles.includes(req.sesion.rol)) throw new ErrorHttp(403, 'Tu rol no permite esta operación');
    next();
  };
}
