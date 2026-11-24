import { Router } from 'express';
import { requerirRol } from '../middleware/autenticacion.js';

// Catálogo de áreas de la organización, para el formulario de alta.
export function rutasAreas({ pool }) {
  const rutas = Router();
  rutas.get('/', requerirRol('admin', 'capturista', 'lector'), async (req, res) => {
    const { rows } = await pool.query('SELECT id, nombre FROM mantenix.areas WHERE org_id = $1 ORDER BY nombre', [req.sesion.orgId]);
    res.json({ areas: rows });
  });
  return rutas;
}
