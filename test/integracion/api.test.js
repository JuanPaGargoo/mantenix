// Pruebas contra PostgreSQL y DynamoDB Local reales (docker compose).
// Usan su propia base (mantenix_test) y su propia tabla (mantenix-eventos-test), definidas en
// .env.test: recargan esos datos en cada corrida y nunca tocan los de desarrollo.
// Se niegan a correr contra AWS o contra una base o tabla que no sea de pruebas.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { crearApp } from '../../src/app.js';
import { cargarConfig, secreto } from '../../src/config.js';
import { crearPool, ROLES_DB } from '../../src/db.js';
import { crearClienteDynamo, crearClienteDynamoBase, crearRepositorioEventos } from '../../src/eventos.js';
import { crearLogger } from '../../src/logger.js';
import { exigirBaseDePruebas, exigirEntornoLocal } from '../../scripts/lib/comun.js';
import { sembrar } from '../../scripts/lib/semilla.js';
import { borrarTablaEventos, crearTablaEventos } from '../../scripts/lib/tabla-eventos.js';

const entorno = { ...process.env, SERVE_STATIC: 'false', LOG_LEVEL: 'silent', RATE_LIMIT_LOGIN_MAX: '1000', RATE_LIMIT_API_MAX: '10000' };
const config = cargarConfig({ ...entorno, COOKIE_SECURE: 'false' });
exigirEntornoLocal(config);
exigirBaseDePruebas(config);
const PASSWORD = secreto('SEED_PASSWORD');

let poolApp;
let poolDueno;
let eventos;
let app;
const org = {};

before(async () => {
  poolApp = crearPool(config, { usuario: ROLES_DB.app, password: secreto('DB_APP_PASSWORD') });
  poolDueno = crearPool(config, { usuario: ROLES_DB.migrador, password: secreto('DB_MIGRATOR_PASSWORD') });
  const base = crearClienteDynamoBase(config);
  await borrarTablaEventos(base, config.aws.tablaEventos);
  await crearTablaEventos(base, config.aws.tablaEventos);
  eventos = crearRepositorioEventos({ dynamo: crearClienteDynamo(config), tabla: config.aws.tablaEventos });
  await sembrar({ pool: poolDueno, eventos, password: PASSWORD, reiniciar: true });
  app = crearApp({ config, pool: poolApp, eventos, logger: crearLogger('silent') });

  const { rows } = await poolDueno.query(
    `SELECT o.clave, o.id, (SELECT a.id FROM mantenix.areas a WHERE a.org_id = o.id ORDER BY a.nombre LIMIT 1) AS area_id
       FROM mantenix.organizaciones o`,
  );
  for (const r of rows) org[r.clave] = { id: r.id, areaId: r.area_id };
});

after(async () => {
  await poolApp?.end();
  await poolDueno?.end();
});

async function entrar(email, instancia = app) {
  const agente = request.agent(instancia);
  const r = await agente.post('/api/auth/login').send({ email, password: PASSWORD });
  assert.equal(r.status, 200, `login de ${email}`);
  return agente;
}

const nueva = (extra = {}) => ({ area_id: org.org_a.areaId, titulo: 'Fuga en alberca', categoria: 'fuga', prioridad: 'alta', ...extra });
const contarDe = async (clave) => Number((await poolDueno.query('SELECT count(*) FROM mantenix.incidencias WHERE org_id = $1', [org[clave].id])).rows[0].count);

describe('matriz P01–P04 y aislamiento entre organizaciones', () => {
  let idA;

  it('P01: captura.a crea un registro; pertenece a A en PostgreSQL y genera su evento en DynamoDB', async () => {
    const captura = await entrar('captura.a@mantenix.test');
    const r = await captura.post('/api/incidencias').send(nueva());
    assert.equal(r.status, 201);
    idA = r.body.id;

    const { rows } = await poolDueno.query('SELECT org_id, estado FROM mantenix.incidencias WHERE id = $1', [idA]);
    assert.equal(rows[0].org_id, org.org_a.id);
    assert.equal(rows[0].estado, 'abierta');

    const historial = await eventos.historial({ orgId: org.org_a.id, incidenciaId: idA });
    assert.equal(historial.length, 1);
    assert.equal(historial[0].tipo, 'CREADA');
    assert.equal(historial[0].request_id, r.headers['x-request-id'], 'el evento enlaza con el registro de la petición');
  });

  it('P02: lector.a consulta; su modificación recibe 403 y el registro conserva sus valores', async () => {
    const lector = await entrar('lector.a@mantenix.test');
    assert.equal((await lector.get(`/api/incidencias/${idA}`)).status, 200);
    const r = await lector.patch(`/api/incidencias/${idA}`).send({ estado: 'en_proceso' });
    assert.equal(r.status, 403);
    assert.equal((await lector.delete(`/api/incidencias/${idA}`)).status, 403);
    const { rows } = await poolDueno.query('SELECT estado, activa FROM mantenix.incidencias WHERE id = $1', [idA]);
    assert.deepEqual(rows[0], { estado: 'abierta', activa: true });
  });

  it('P03: captura.b no puede consultar, modificar ni ver el historial del registro de A (404)', async () => {
    const capturaB = await entrar('captura.b@mantenix.test');
    assert.equal((await capturaB.get(`/api/incidencias/${idA}`)).status, 404);
    assert.equal((await capturaB.patch(`/api/incidencias/${idA}`).send({ estado: 'en_proceso' })).status, 404);
    assert.equal((await capturaB.get(`/api/incidencias/${idA}/historial`)).status, 404);
    assert.equal((await capturaB.delete(`/api/incidencias/${idA}`)).status, 404);
    const listado = await capturaB.get('/api/incidencias');
    assert.equal(listado.body.incidencias.some((i) => i.id === idA), false);

    const adminB = await entrar('admin.b@mantenix.test');
    assert.equal((await adminB.get(`/api/incidencias/${idA}`)).status, 404, 'ser admin de B no da acceso a A');
    const { rows } = await poolDueno.query('SELECT estado, activa FROM mantenix.incidencias WHERE id = $1', [idA]);
    assert.deepEqual(rows[0], { estado: 'abierta', activa: true });
  });

  it('P04: entrada inválida con sesión autorizada produce 400 controlado y no se almacena', async () => {
    const captura = await entrar('captura.a@mantenix.test');
    const antes = await contarDe('org_a');
    const r = await captura.post('/api/incidencias').send(nueva({ prioridad: 'urgentisima', titulo: "' OR 1=1 --" }));
    assert.equal(r.status, 400);
    assert.deepEqual(r.body.campos, ['prioridad']);
    assert.equal(await contarDe('org_a'), antes);
    assert.equal((await request(app).get('/api/incidencias')).status, 401, 'sin sesión');
  });

  it('el texto con SQL se guarda literal gracias a las consultas parametrizadas', async () => {
    const captura = await entrar('captura.a@mantenix.test');
    const titulo = "x'); DROP TABLE mantenix.incidencias; --";
    const r = await captura.post('/api/incidencias').send(nueva({ titulo }));
    assert.equal(r.status, 201);
    const { rows } = await poolDueno.query('SELECT titulo FROM mantenix.incidencias WHERE id = $1', [r.body.id]);
    assert.equal(rows[0].titulo, titulo);
  });

  it('no se puede usar un área de otra organización (FK compuesta)', async () => {
    const captura = await entrar('captura.a@mantenix.test');
    const antes = await contarDe('org_a');
    const r = await captura.post('/api/incidencias').send(nueva({ area_id: org.org_b.areaId }));
    assert.equal(r.status, 400);
    assert.equal(await contarDe('org_a'), antes);
  });

  it('el cliente no puede elegir la organización: un org_id en el cuerpo se rechaza', async () => {
    const captura = await entrar('captura.a@mantenix.test');
    const r = await captura.post('/api/incidencias').send(nueva({ org_id: org.org_b.id }));
    assert.equal(r.status, 400);
  });

  it('aplica las reglas del proceso y registra cada cambio en el historial', async () => {
    const captura = await entrar('captura.a@mantenix.test');
    assert.equal((await captura.patch(`/api/incidencias/${idA}`).send({ estado: 'cerrada' })).status, 409);
    const r = await captura.patch(`/api/incidencias/${idA}`).send({ estado: 'en_proceso', responsable: 'Plomería Ruiz' });
    assert.equal(r.status, 200);
    assert.equal(r.body.estado, 'en_proceso');
    const tipos = (await captura.get(`/api/incidencias/${idA}/historial`)).body.eventos.map((e) => e.tipo);
    assert.deepEqual(tipos, ['CREADA', 'ESTADO_CAMBIADO', 'ASIGNADA']);
  });

  it('la baja es lógica: la fila se conserva, se genera CANCELADA y no se puede cancelar dos veces', async () => {
    const captura = await entrar('captura.a@mantenix.test');
    const r = await captura.delete(`/api/incidencias/${idA}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.activa, false);
    assert.equal((await captura.delete(`/api/incidencias/${idA}`)).status, 409);
    assert.equal((await captura.get('/api/incidencias')).body.incidencias.some((i) => i.id === idA), false);
    const tipos = (await captura.get(`/api/incidencias/${idA}/historial`)).body.eventos.map((e) => e.tipo);
    assert.equal(tipos.at(-1), 'CANCELADA');
    assert.equal((await poolDueno.query('SELECT 1 FROM mantenix.incidencias WHERE id = $1', [idA])).rowCount, 1);
  });
});

describe('roles (RBAC) y sesión', () => {
  it('el admin gestiona miembros solo de su organización y no crea incidencias', async () => {
    const admin = await entrar('admin.a@mantenix.test');
    const { body } = await admin.get('/api/miembros');
    assert.equal(body.miembros.length, 3);
    assert.ok(body.miembros.every((m) => m.email.endsWith('.a@mantenix.test')));
    assert.equal((await admin.post('/api/incidencias').send(nueva())).status, 403);
  });

  it('capturista y lector no gestionan miembros', async () => {
    for (const email of ['captura.a@mantenix.test', 'lector.a@mantenix.test']) {
      const agente = await entrar(email);
      assert.equal((await agente.get('/api/miembros')).status, 403, email);
    }
  });

  it('desactivar una membresía corta la sesión abierta y reactivarla no la revive', async () => {
    const admin = await entrar('admin.a@mantenix.test');
    const lector = await entrar('lector.a@mantenix.test');
    const { body } = await admin.get('/api/miembros');
    const idLector = body.miembros.find((m) => m.email === 'lector.a@mantenix.test').usuario_id;

    assert.equal((await admin.patch(`/api/miembros/${idLector}`).send({ activa: false })).status, 200);
    assert.equal((await lector.get('/api/incidencias')).status, 401);
    assert.equal((await admin.patch(`/api/miembros/${idLector}`).send({ activa: true })).status, 200);
    assert.equal((await lector.get('/api/incidencias')).status, 401, 'la sesión vieja sigue revocada');
    assert.equal((await (await entrar('lector.a@mantenix.test')).get('/api/incidencias')).status, 200);

    const propio = body.miembros.find((m) => m.email === 'admin.a@mantenix.test').usuario_id;
    assert.equal((await admin.patch(`/api/miembros/${propio}`).send({ rol: 'lector' })).status, 409);
  });

  it('cerrar sesión revoca el token en el servidor', async () => {
    const login = await request(app).post('/api/auth/login').send({ email: 'lector.a@mantenix.test', password: PASSWORD });
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    assert.equal((await request(app).get('/api/me').set('Cookie', cookie)).status, 200);
    assert.equal((await request(app).post('/api/auth/logout').set('Cookie', cookie)).status, 204);
    assert.equal((await request(app).get('/api/me').set('Cookie', cookie)).status, 401);
  });

  it('una contraseña incorrecta y un correo inexistente reciben la misma respuesta', async () => {
    const a = await request(app).post('/api/auth/login').send({ email: 'lector.a@mantenix.test', password: 'incorrecta-123' });
    const b = await request(app).post('/api/auth/login').send({ email: 'nadie@mantenix.test', password: 'incorrecta-123' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.body.error, b.body.error);
  });

  it('con HTTPS, la cookie usa el prefijo __Host- y las banderas HttpOnly, Secure y SameSite=Strict', async () => {
    const segura = crearApp({ config: cargarConfig({ ...entorno, COOKIE_SECURE: 'true' }), pool: poolApp, eventos, logger: crearLogger('silent') });
    const r = await request(segura).post('/api/auth/login').send({ email: 'lector.a@mantenix.test', password: PASSWORD });
    const cookie = r.headers['set-cookie'][0];
    assert.match(cookie, /^__Host-mx_sesion=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Path=\//);
  });
});

describe('PostgreSQL: privilegios de la cuenta de ejecución (P07)', () => {
  const denegado = async (sql) => {
    await assert.rejects(poolApp.query(sql), (err) => err.code === '42501');
  };

  it('mantenix_app lee datos pero no puede crear tablas', async () => {
    await poolApp.query('SELECT count(*) FROM mantenix.incidencias');
    await denegado('CREATE TABLE mantenix.intrusa (id integer)');
  });

  it('mantenix_app no puede borrar filas ni cambiar el org_id', async () => {
    await denegado('DELETE FROM mantenix.incidencias WHERE false');
    await denegado('UPDATE mantenix.incidencias SET org_id = org_id WHERE false');
    await denegado('UPDATE mantenix.membresias SET org_id = org_id WHERE false');
  });

  it('mantenix_app no ve la tabla de la demostración DAC', async () => {
    await denegado('SELECT * FROM demo.prueba_dac');
  });
});
