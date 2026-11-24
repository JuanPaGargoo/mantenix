// Interfaz de Mantenix. Ocultar un botón aquí es solo comodidad: quien decide es el servidor.
// Todo el texto se inserta como texto (nunca como HTML), así que un título malicioso no se ejecuta.

const vista = document.getElementById('vista');
let sesion = null;
let areasCache = null;

const ESTADOS = { abierta: 'Abierta', en_proceso: 'En proceso', resuelta: 'Resuelta', cerrada: 'Cerrada' };
const SIGUIENTES = { abierta: ['en_proceso'], en_proceso: ['resuelta'], resuelta: ['cerrada', 'en_proceso'], cerrada: [] };
const CATEGORIAS = ['fuga', 'electrico', 'elevador', 'alumbrado', 'acceso', 'limpieza', 'otro'];
const PRIORIDADES = ['baja', 'media', 'alta', 'urgente'];
const ROLES = ['admin', 'capturista', 'lector'];

function h(etiqueta, atributos = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [clave, valor] of Object.entries(atributos)) {
    if (valor === undefined || valor === null || valor === false) continue;
    if (clave.startsWith('on')) el.addEventListener(clave.slice(2), valor);
    else if (clave === 'class') el.className = valor;
    else if (clave === 'value') el.value = valor;
    else el.setAttribute(clave, valor === true ? '' : valor);
  }
  for (const hijo of hijos.flat()) {
    if (hijo === null || hijo === undefined || hijo === false) continue;
    el.append(hijo instanceof Node ? hijo : String(hijo));
  }
  return el;
}

const opciones = (valores, elegido, etiquetas = {}) =>
  valores.map((v) => h('option', { value: v, selected: v === elegido }, etiquetas[v] ?? v));

async function api(metodo, ruta, cuerpo) {
  const respuesta = await fetch(`/api${ruta}`, {
    method: metodo,
    headers: cuerpo ? { 'Content-Type': 'application/json' } : {},
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    credentials: 'same-origin',
  });
  const datos = respuesta.status === 204 ? null : await respuesta.json().catch(() => null);
  if (!respuesta.ok) {
    const error = new Error(datos?.error ?? `Error ${respuesta.status}`);
    error.estado = respuesta.status;
    error.datos = datos;
    throw error;
  }
  return datos;
}

const mostrar = (...nodos) => vista.replaceChildren(...nodos.filter((n) => n != null && n !== false));
const mensaje = (texto, tipo = 'error') => h('div', { class: `mensaje ${tipo}`, role: tipo === 'error' ? 'alert' : 'status' }, texto);
const fecha = (iso) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
const etiquetaEstado = (estado) => h('span', { class: `etiqueta estado-${estado}` }, ESTADOS[estado] ?? estado);
const datosDe = (form) => Object.fromEntries(new FormData(form).entries());

function actualizarBarra() {
  document.getElementById('navegacion').hidden = !sesion;
  document.getElementById('btn-salir').hidden = !sesion;
  document.getElementById('enlace-miembros').hidden = sesion?.rol !== 'admin';
  document.getElementById('contexto').textContent = sesion
    ? `${sesion.usuario.email} · ${sesion.organizacion.nombre} · ${sesion.rol}`
    : '';
}

async function obtenerAreas() {
  areasCache ??= (await api('GET', '/areas')).areas;
  return areasCache;
}

// ---------- Inicio de sesión ----------

function vistaLogin(aviso, organizaciones, email = '') {
  const form = h(
    'form',
    {
      onsubmit: async (ev) => {
        ev.preventDefault();
        const datos = datosDe(form);
        if (!datos.organizacion) delete datos.organizacion;
        try {
          sesion = await api('POST', '/auth/login', datos);
          areasCache = null;
          actualizarBarra();
          location.hash = '#/incidencias';
          await enrutar();
        } catch (e) {
          if (e.datos?.codigo === 'ORGANIZACION_REQUERIDA') vistaLogin('Elige la organización con la que quieres entrar.', e.datos.organizaciones, datos.email);
          else vistaLogin(e.message, organizaciones, datos.email);
        }
      },
    },
    h('label', {}, 'Correo', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username', value: email })),
    h('label', {}, 'Contraseña', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' })),
    organizaciones
      ? h('label', {}, 'Organización', h('select', { name: 'organizacion', required: true }, organizaciones.map((o) => h('option', { value: o.id }, o.nombre))))
      : null,
    h('button', { type: 'submit' }, 'Entrar'),
  );
  mostrar(h('div', { class: 'tarjeta angosta' }, h('h1', {}, 'Entrar a Mantenix'), aviso ? mensaje(aviso) : null, form));
}

// ---------- Listado ----------

function formularioNueva(areas) {
  const form = h(
    'form',
    {
      onsubmit: async (ev) => {
        ev.preventDefault();
        const datos = datosDe(form);
        if (!datos.responsable) delete datos.responsable;
        try {
          const creada = await api('POST', '/incidencias', datos);
          location.hash = `#/incidencias/${creada.id}`;
        } catch (e) {
          form.prepend(mensaje(e.datos?.campos ? `${e.message}: ${e.datos.campos.join(', ')}` : e.message));
        }
      },
    },
    h('div', { class: 'fila' },
      h('label', {}, 'Área', h('select', { name: 'area_id', required: true }, areas.map((a) => h('option', { value: a.id }, a.nombre)))),
      h('label', {}, 'Categoría', h('select', { name: 'categoria', required: true }, opciones(CATEGORIAS, 'otro'))),
      h('label', {}, 'Prioridad', h('select', { name: 'prioridad', required: true }, opciones(PRIORIDADES, 'media'))),
    ),
    h('label', {}, 'Título', h('input', { name: 'titulo', required: true, minlength: 3, maxlength: 120 })),
    h('label', {}, 'Descripción', h('textarea', { name: 'descripcion', maxlength: 2000 })),
    h('label', {}, 'Responsable (opcional)', h('input', { name: 'responsable', maxlength: 120 })),
    h('div', { class: 'acciones' }, h('button', { type: 'submit' }, 'Registrar incidencia')),
  );
  return h('div', { class: 'tarjeta' }, h('h2', {}, 'Nueva incidencia'), form);
}

async function vistaIncidencias() {
  const [{ incidencias }, areas] = await Promise.all([api('GET', '/incidencias'), obtenerAreas()]);
  const filas = incidencias.map((i) =>
    h('tr', {},
      h('td', {}, h('a', { href: `#/incidencias/${i.id}` }, i.titulo)),
      h('td', {}, i.area),
      h('td', {}, i.prioridad),
      h('td', {}, etiquetaEstado(i.estado)),
      h('td', {}, i.responsable ?? '—'),
      h('td', { class: 'tenue' }, fecha(i.creada_en)),
    ),
  );
  const tabla = filas.length
    ? h('table', {}, h('thead', {}, h('tr', {}, ['Título', 'Área', 'Prioridad', 'Estado', 'Responsable', 'Creada'].map((t) => h('th', {}, t)))), h('tbody', {}, filas))
    : h('p', { class: 'tenue' }, 'No hay incidencias activas.');
  mostrar(
    h('h1', {}, `Incidencias de ${sesion.organizacion.nombre}`),
    sesion.rol === 'capturista' ? formularioNueva(areas) : null,
    h('div', { class: 'tarjeta' }, tabla),
  );
}

// ---------- Detalle ----------

function describirEvento(e) {
  const cambio = (campo) => `${e.antes?.[campo] ?? '—'} → ${e.despues?.[campo] ?? '—'}`;
  switch (e.tipo) {
    case 'CREADA': return 'Incidencia registrada';
    case 'ESTADO_CAMBIADO': return `Estado: ${cambio('estado')}`;
    case 'ASIGNADA': return `Responsable: ${cambio('responsable')}`;
    case 'PRIORIDAD_CAMBIADA': return `Prioridad: ${cambio('prioridad')}`;
    case 'CANCELADA': return 'Incidencia cancelada';
    default: return e.tipo;
  }
}

function accionesCapturista(inc, recargar, avisar) {
  const cambiar = async (cuerpo) => {
    try {
      await api('PATCH', `/incidencias/${inc.id}`, cuerpo);
      await recargar('Cambio guardado.');
    } catch (e) {
      avisar(e.message);
    }
  };
  const botonesEstado = SIGUIENTES[inc.estado].map((siguiente) =>
    h('button', { type: 'button', class: 'secundario', onclick: () => cambiar({ estado: siguiente }) }, `Pasar a ${ESTADOS[siguiente]}`),
  );

  const form = h(
    'form',
    {
      onsubmit: (ev) => {
        ev.preventDefault();
        const { prioridad, responsable } = datosDe(form);
        cambiar({ prioridad, responsable: responsable.trim() ? responsable : null });
      },
    },
    h('div', { class: 'fila' },
      h('label', {}, 'Prioridad', h('select', { name: 'prioridad' }, opciones(PRIORIDADES, inc.prioridad))),
      h('label', {}, 'Responsable', h('input', { name: 'responsable', maxlength: 120, value: inc.responsable ?? '' })),
    ),
    h('div', { class: 'acciones' }, h('button', { type: 'submit' }, 'Guardar')),
  );

  // Confirmación en dos pasos, sin ventanas emergentes.
  const cancelar = h('button', {
    type: 'button',
    class: 'peligro',
    onclick: async () => {
      if (!cancelar.dataset.confirmar) {
        cancelar.dataset.confirmar = '1';
        cancelar.textContent = 'Confirmar cancelación';
        return;
      }
      try {
        await api('DELETE', `/incidencias/${inc.id}`);
        await recargar('Incidencia cancelada.');
      } catch (e) {
        avisar(e.message);
      }
    },
  }, 'Cancelar incidencia');

  return h('div', { class: 'tarjeta' }, h('h2', {}, 'Acciones'), h('div', { class: 'acciones' }, botonesEstado, cancelar), form);
}

async function vistaDetalle(id, aviso) {
  let inc;
  try {
    inc = await api('GET', `/incidencias/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e.estado === 404) {
      mostrar(h('h1', {}, 'Incidencia no encontrada'), h('p', { class: 'tenue' }, 'No existe en tu organización.'), h('a', { href: '#/incidencias' }, 'Volver al listado'));
      return;
    }
    throw e;
  }
  const { eventos } = await api('GET', `/incidencias/${inc.id}/historial`);
  const zonaAviso = h('div', {}, aviso ? mensaje(aviso, 'ok') : null);
  const avisar = (texto) => zonaAviso.replaceChildren(mensaje(texto));
  const recargar = (texto) => vistaDetalle(inc.id, texto);

  mostrar(
    h('p', {}, h('a', { href: '#/incidencias' }, '← Volver al listado')),
    h('h1', {}, inc.titulo),
    zonaAviso,
    h('div', { class: 'tarjeta' },
      h('dl', {},
        h('dt', {}, 'Estado'), h('dd', {}, etiquetaEstado(inc.estado), inc.activa ? null : ' (cancelada)'),
        h('dt', {}, 'Área'), h('dd', {}, inc.area),
        h('dt', {}, 'Categoría'), h('dd', {}, inc.categoria),
        h('dt', {}, 'Prioridad'), h('dd', {}, inc.prioridad),
        h('dt', {}, 'Responsable'), h('dd', {}, inc.responsable ?? '—'),
        h('dt', {}, 'Descripción'), h('dd', {}, inc.descripcion || '—'),
        h('dt', {}, 'Creada'), h('dd', {}, `${fecha(inc.creada_en)} por ${inc.creada_por}`),
      ),
    ),
    sesion.rol === 'capturista' && inc.activa ? accionesCapturista(inc, recargar, avisar) : null,
    h('div', { class: 'tarjeta' },
      h('h2', {}, 'Historial (DynamoDB)'),
      h('ul', { class: 'historial' },
        eventos.map((e) => h('li', {}, describirEvento(e), h('div', { class: 'tenue' }, `${fecha(e.creado_en)} · ${e.actor} (${e.rol})`))),
      ),
    ),
  );
}

// ---------- Miembros (solo admin) ----------

async function vistaMiembros(aviso) {
  if (sesion.rol !== 'admin') {
    mostrar(mensaje('Solo el administrador de la organización gestiona miembros.'));
    return;
  }
  const { miembros } = await api('GET', '/miembros');
  const zonaAviso = h('div', {}, aviso ? mensaje(aviso, 'ok') : null);
  const avisar = (texto) => zonaAviso.replaceChildren(mensaje(texto));
  const cambiar = async (usuarioId, cuerpo) => {
    try {
      await api('PATCH', `/miembros/${usuarioId}`, cuerpo);
      await vistaMiembros('Membresía actualizada.');
    } catch (e) {
      avisar(e.message);
    }
  };

  const filas = miembros.map((m) => {
    const propio = m.usuario_id === sesion.usuario.id;
    return h('tr', {},
      h('td', {}, m.email),
      h('td', {}, m.nombre),
      h('td', {}, h('select', { disabled: propio, onchange: (ev) => cambiar(m.usuario_id, { rol: ev.target.value }) }, opciones(ROLES, m.rol))),
      h('td', {}, m.activa ? 'Activa' : 'Inactiva'),
      h('td', {}, propio ? h('span', { class: 'tenue' }, 'Tú') : h('button', { type: 'button', class: 'secundario', onclick: () => cambiar(m.usuario_id, { activa: !m.activa }) }, m.activa ? 'Desactivar' : 'Activar')),
    );
  });

  const form = h(
    'form',
    {
      onsubmit: async (ev) => {
        ev.preventDefault();
        try {
          await api('POST', '/miembros', datosDe(form));
          await vistaMiembros('Miembro agregado.');
        } catch (e) {
          avisar(e.datos?.campos ? `${e.message}: ${e.datos.campos.join(', ')}` : e.message);
        }
      },
    },
    h('div', { class: 'fila' },
      h('label', {}, 'Correo', h('input', { name: 'email', type: 'email', required: true })),
      h('label', {}, 'Nombre', h('input', { name: 'nombre', required: true, minlength: 2 })),
      h('label', {}, 'Rol', h('select', { name: 'rol' }, opciones(ROLES, 'lector'))),
      h('label', {}, 'Contraseña temporal', h('input', { name: 'password_temporal', type: 'password', required: true, minlength: 12, autocomplete: 'new-password' })),
    ),
    h('div', { class: 'acciones' }, h('button', { type: 'submit' }, 'Agregar miembro')),
  );

  mostrar(
    h('h1', {}, `Miembros de ${sesion.organizacion.nombre}`),
    zonaAviso,
    h('div', { class: 'tarjeta' }, h('table', {}, h('thead', {}, h('tr', {}, ['Correo', 'Nombre', 'Rol', 'Membresía', ''].map((t) => h('th', {}, t)))), h('tbody', {}, filas))),
    h('div', { class: 'tarjeta' }, h('h2', {}, 'Agregar miembro'), form),
  );
}

// ---------- Navegación ----------

async function enrutar() {
  if (!sesion) {
    vistaLogin();
    return;
  }
  const ruta = location.hash.slice(1) || '/incidencias';
  try {
    const detalle = ruta.match(/^\/incidencias\/([^/]+)$/);
    if (ruta === '/miembros') await vistaMiembros();
    else if (detalle) await vistaDetalle(decodeURIComponent(detalle[1]));
    else await vistaIncidencias();
  } catch (e) {
    if (e.estado === 401) {
      sesion = null;
      actualizarBarra();
      vistaLogin('Tu sesión terminó. Vuelve a entrar.');
      return;
    }
    mostrar(mensaje(e.message));
  }
}

document.getElementById('btn-salir').addEventListener('click', async () => {
  await api('POST', '/auth/logout').catch(() => {});
  sesion = null;
  areasCache = null;
  actualizarBarra();
  vistaLogin();
});

window.addEventListener('hashchange', enrutar);

try {
  sesion = await api('GET', '/me');
} catch {
  sesion = null;
}
actualizarBarra();
await enrutar();
