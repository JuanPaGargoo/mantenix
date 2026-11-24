import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { ErrorHttp } from '../errores.js';
import { nombreCookie, opcionesCookie, requerirSesion } from '../middleware/autenticacion.js';
import { crearSesion, revocarSesion } from '../sesiones.js';
import { esquemaLogin } from '../validacion.js';

export const COSTO_BCRYPT = 12;

// Hash de relleno: si el correo no existe se compara contra él, para que la respuesta tarde
// lo mismo y no revele qué correos están registrados. Se calcula una vez, al primer login.
let hashDeRelleno;
const relleno = () => (hashDeRelleno ??= bcrypt.hash('relleno-para-igualar-tiempos', COSTO_BCRYPT));

export function rutasAuth({ pool, config, limiteLogin }) {
  const rutas = Router();
  const cookie = nombreCookie(config);

  rutas.post('/login', limiteLogin, async (req, res) => {
    const { email, password, organizacion } = esquemaLogin.parse(req.body);

    const { rows } = await pool.query('SELECT id, email, nombre, hash_password, activo FROM mantenix.usuarios WHERE email = $1', [email]);
    const usuario = rows[0];
    const valida = await bcrypt.compare(password, usuario?.hash_password ?? (await relleno()));
    if (!usuario || !usuario.activo || !valida) throw new ErrorHttp(401, 'Credenciales inválidas');

    const { rows: membresias } = await pool.query(
      `SELECT m.org_id, o.nombre, m.rol
         FROM mantenix.membresias m
         JOIN mantenix.organizaciones o ON o.id = m.org_id
        WHERE m.usuario_id = $1 AND m.activa
        ORDER BY o.nombre`,
      [usuario.id],
    );
    if (membresias.length === 0) throw new ErrorHttp(401, 'Credenciales inválidas');

    let elegida;
    if (organizacion) elegida = membresias.find((m) => m.org_id === organizacion);
    else if (membresias.length === 1) elegida = membresias[0];
    if (!elegida) {
      throw new ErrorHttp(400, 'Elige una organización', {
        codigo: 'ORGANIZACION_REQUERIDA',
        organizaciones: membresias.map((m) => ({ id: m.org_id, nombre: m.nombre })),
      });
    }

    // Siempre un token nuevo: evita la fijación de sesión.
    const token = await crearSesion(pool, { usuarioId: usuario.id, orgId: elegida.org_id, ttlHoras: config.sesion.ttlHoras });
    res.cookie(cookie, token, { ...opcionesCookie(config), maxAge: config.sesion.ttlHoras * 3600 * 1000 });
    res.json({
      usuario: { id: usuario.id, email: usuario.email, nombre: usuario.nombre },
      organizacion: { id: elegida.org_id, nombre: elegida.nombre },
      rol: elegida.rol,
    });
  });

  rutas.post('/logout', requerirSesion, async (req, res) => {
    await revocarSesion(pool, req.cookies[cookie]);
    res.clearCookie(cookie, opcionesCookie(config));
    res.status(204).end();
  });

  return rutas;
}
