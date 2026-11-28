// Pruebas P01–P04 de la rúbrica contra Mantenix desplegado (solo la API pública, como un navegador).
//   node scripts/pruebas-p01-p04.js [URL base] [archivo de evidencia]
//   node scripts/pruebas-p01-p04.js https://app.juanpagargoo.dev ../evidencias/P01-P04-api.txt
// La contraseña de los usuarios de prueba sale de SEED_PASSWORD o, si no está, de Secrets Manager
// (secreto mantenix/app, perfil aws-toolkit). Nunca se imprime. Hace 3 inicios de sesión: el límite es 5 por minuto.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const BASE = (process.argv[2] ?? 'https://app.juanpagargoo.dev').replace(/\/$/, '');
const ARCHIVO = process.argv[3];
const lineas = [];
let fallas = 0;

const log = (texto = '') => {
  console.log(texto);
  lineas.push(texto);
};

function passwordDePrueba() {
  if (process.env.SEED_PASSWORD) return process.env.SEED_PASSWORD;
  const perfil = process.env.AWS_PROFILE ?? 'aws-toolkit';
  const json = execFileSync('aws', ['secretsmanager', 'get-secret-value', '--secret-id', 'mantenix/app', '--query', 'SecretString',
    '--output', 'text', '--region', 'us-east-2', '--profile', perfil], { encoding: 'utf8' });
  return JSON.parse(json).SEED_PASSWORD;
}

async function pedir(metodo, ruta, { cookie, cuerpo } = {}) {
  const res = await fetch(BASE + ruta, {
    method: metodo,
    redirect: 'manual',
    headers: { ...(cuerpo ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // 204 o cuerpo vacío
  }
  return { estado: res.status, json, requestId: res.headers.get('x-request-id'), cookies: res.headers.getSetCookie() };
}

async function iniciarSesion(email, password) {
  const r = await pedir('POST', '/api/auth/login', { cuerpo: { email, password } });
  if (r.estado !== 200) throw new Error(`No se pudo iniciar sesión como ${email}: HTTP ${r.estado} ${JSON.stringify(r.json)}`);
  return { email, cookie: r.cookies.map((c) => c.split(';')[0]).join('; '), org: r.json.organizacion.nombre, rol: r.json.rol };
}

function comprobar(id, quien, accion, esperado, r, nota = '') {
  const ok = r.estado === esperado;
  if (!ok) fallas++;
  log(`${ok ? 'OK   ' : 'FALLA'} ${id}  ${quien.padEnd(24)} ${accion.padEnd(46)} esperado ${esperado} | obtenido ${r.estado} | request_id ${r.requestId ?? '-'}${nota ? ` | ${nota}` : ''}`);
}

function afirmar(id, descripcion, condicion) {
  if (!condicion) fallas++;
  log(`${condicion ? 'OK   ' : 'FALLA'} ${id}  ${descripcion}`);
}

const visibles = (i) => ({ titulo: i.titulo, estado: i.estado, prioridad: i.prioridad, responsable: i.responsable, actualizada_en: i.actualizada_en });

log(`Mantenix: pruebas P01–P04 contra ${BASE}`);
log(`Fecha: ${new Date().toISOString()}`);
log('');

const password = passwordDePrueba();

// P04 (sin sesión)
comprobar('P04', '(sin sesión)', 'GET /api/incidencias', 401, await pedir('GET', '/api/incidencias'));

// P01: captura.a crea un registro válido
const capturaA = await iniciarSesion('captura.a@mantenix.test', password);
log(`      sesión: ${capturaA.email} → ${capturaA.org} (${capturaA.rol})`);
const areas = (await pedir('GET', '/api/areas', { cookie: capturaA.cookie })).json.areas;
const area = areas.find((a) => a.nombre === 'Alberca') ?? areas[0];
const antes = (await pedir('GET', '/api/incidencias', { cookie: capturaA.cookie })).json.incidencias.length;
const alta = await pedir('POST', '/api/incidencias', {
  cookie: capturaA.cookie,
  cuerpo: { area_id: area.id, titulo: 'Fuga en alberca', descripcion: 'Prueba P01 de la rúbrica', categoria: 'fuga', prioridad: 'alta' },
});
comprobar('P01', capturaA.email, 'POST /api/incidencias «Fuga en alberca»', 201, alta, `id ${alta.json?.id}`);
const id = alta.json.id;
const historialA = await pedir('GET', `/api/incidencias/${id}/historial`, { cookie: capturaA.cookie });
comprobar('P01', capturaA.email, 'GET /api/incidencias/:id/historial', 200, historialA,
  `eventos en DynamoDB: ${historialA.json?.eventos?.map((e) => e.tipo).join(', ')}`);
afirmar('P01', 'el historial incluye el evento CREADA', historialA.json?.eventos?.some((e) => e.tipo === 'CREADA'));

// P04: entrada inválida con sesión autorizada (prioridad inexistente y título con inyección SQL)
const invalida = await pedir('POST', '/api/incidencias', {
  cookie: capturaA.cookie,
  cuerpo: { area_id: area.id, titulo: "' OR 1=1 --", categoria: 'fuga', prioridad: 'urgentisima' },
});
comprobar('P04', capturaA.email, 'POST prioridad="urgentisima", titulo con \' OR 1=1 --', 400, invalida, `error: ${invalida.json?.error}`);
const despues = (await pedir('GET', '/api/incidencias', { cookie: capturaA.cookie })).json.incidencias;
afirmar('P04', `nada insertado: había ${antes}, P01 agregó 1 y ahora hay ${despues.length}`, despues.length === antes + 1);
afirmar('P04', 'ningún registro tiene el título con la inyección', !despues.some((i) => i.titulo.includes('OR 1=1')));

// P02: lector.a consulta e intenta modificar
const lectorA = await iniciarSesion('lector.a@mantenix.test', password);
log(`      sesión: ${lectorA.email} → ${lectorA.org} (${lectorA.rol})`);
const leida = await pedir('GET', `/api/incidencias/${id}`, { cookie: lectorA.cookie });
comprobar('P02', lectorA.email, 'GET /api/incidencias/:id', 200, leida);
comprobar('P02', lectorA.email, 'PATCH /api/incidencias/:id {prioridad: "baja"}', 403,
  await pedir('PATCH', `/api/incidencias/${id}`, { cookie: lectorA.cookie, cuerpo: { prioridad: 'baja' } }));
const releida = await pedir('GET', `/api/incidencias/${id}`, { cookie: lectorA.cookie });
afirmar('P02', `el registro conserva sus valores: ${JSON.stringify(visibles(releida.json))}`,
  JSON.stringify(visibles(releida.json)) === JSON.stringify(visibles(leida.json)));

// P03: un usuario de B intenta consultar, modificar y ver el historial del registro de A
const capturaB = await iniciarSesion('captura.b@mantenix.test', password);
log(`      sesión: ${capturaB.email} → ${capturaB.org} (${capturaB.rol})`);
const listaB = (await pedir('GET', '/api/incidencias', { cookie: capturaB.cookie })).json.incidencias;
afirmar('P03', `el listado de ${capturaB.org} (${listaB.length} incidencias) no incluye el registro de A`, !listaB.some((i) => i.id === id));
comprobar('P03', capturaB.email, 'GET /api/incidencias/:id (de A)', 404, await pedir('GET', `/api/incidencias/${id}`, { cookie: capturaB.cookie }));
comprobar('P03', capturaB.email, 'PATCH /api/incidencias/:id (de A)', 404,
  await pedir('PATCH', `/api/incidencias/${id}`, { cookie: capturaB.cookie, cuerpo: { prioridad: 'baja' } }));
comprobar('P03', capturaB.email, 'GET /api/incidencias/:id/historial (de A)', 404,
  await pedir('GET', `/api/incidencias/${id}/historial`, { cookie: capturaB.cookie }));

for (const sesion of [capturaA, lectorA, capturaB]) await pedir('POST', '/api/auth/logout', { cookie: sesion.cookie });

log('');
log(fallas === 0 ? 'Todos los resultados coinciden con lo esperado.' : `${fallas} resultado(s) no coinciden.`);
log(`Registro creado en P01: ${id}`);
if (ARCHIVO) {
  writeFileSync(ARCHIVO, `${lineas.join('\n')}\n`, 'utf8');
  console.log(`Evidencia guardada en ${ARCHIVO}`);
}
process.exitCode = fallas === 0 ? 0 : 1;
