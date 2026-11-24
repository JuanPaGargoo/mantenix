import { z } from 'zod';

export const CATEGORIAS = ['fuga', 'electrico', 'elevador', 'alumbrado', 'acceso', 'limpieza', 'otro'];
export const PRIORIDADES = ['baja', 'media', 'alta', 'urgente'];
export const ESTADOS = ['abierta', 'en_proceso', 'resuelta', 'cerrada'];
export const ROLES = ['admin', 'capturista', 'lector'];

// Reglas del proceso: solo se avanza un paso, y una incidencia resuelta se puede reabrir.
const TRANSICIONES = {
  abierta: ['en_proceso'],
  en_proceso: ['resuelta'],
  resuelta: ['cerrada', 'en_proceso'],
  cerrada: [],
};

export function transicionPermitida(desde, hacia) {
  return TRANSICIONES[desde]?.includes(hacia) ?? false;
}

const texto = (min, max) => z.string().trim().min(min).max(max);
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

// strictObject rechaza campos desconocidos: si el cliente manda org_id, la petición falla con 400.
export const esquemaLogin = z.strictObject({
  email,
  password: z.string().min(1).max(200),
  organizacion: z.uuid().optional(),
});

export const esquemaNuevaIncidencia = z.strictObject({
  area_id: z.uuid(),
  titulo: texto(3, 120),
  descripcion: z.string().trim().max(2000).default(''),
  categoria: z.enum(CATEGORIAS),
  prioridad: z.enum(PRIORIDADES),
  responsable: texto(1, 120).nullish(),
});

export const esquemaCambioIncidencia = z
  .strictObject({
    estado: z.enum(ESTADOS).optional(),
    prioridad: z.enum(PRIORIDADES).optional(),
    responsable: texto(1, 120).nullable().optional(),
  })
  .refine((cambios) => Object.keys(cambios).length > 0, { message: 'Sin cambios' });

export const esquemaNuevoMiembro = z.strictObject({
  email,
  nombre: texto(2, 120),
  rol: z.enum(ROLES),
  password_temporal: z.string().min(12).max(200),
});

export const esquemaCambioMiembro = z
  .strictObject({
    rol: z.enum(ROLES).optional(),
    activa: z.boolean().optional(),
  })
  .refine((cambios) => Object.keys(cambios).length > 0, { message: 'Sin cambios' });

export const esquemaFiltroIncidencias = z.object({
  incluirCanceladas: z.enum(['true', 'false']).default('false'),
});

const uuid = z.uuid();
export const esUuid = (valor) => uuid.safeParse(valor).success;
