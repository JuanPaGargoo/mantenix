// Controles de la API que actúan antes de consultar la base. La base es falsa y falla si
// alguien la toca: así se comprueba que estas peticiones se rechazan sin llegar a ella.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import request from 'supertest';
import { crearApp } from '../../src/app.js';
import { cargarConfig } from '../../src/config.js';
import { crearLogger } from '../../src/logger.js';

const poolIntocable = {
  query: async () => {
    throw new Error('la base no debía consultarse');
  },
  connect: async () => {
    throw new Error('la base no debía consultarse');
  },
};

function app(extra = {}) {
  const config = cargarConfig({ DYNAMODB_ENDPOINT: 'http://127.0.0.1:8000', SERVE_STATIC: 'false', ...extra });
  return crearApp({ config, pool: poolIntocable, eventos: {}, logger: crearLogger('silent') });
}

describe('API sin base de datos', () => {
  it('/api/health responde 200 sin revelar configuración', async () => {
    const r = await request(app()).get('/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { status: 'ok' });
    assert.equal(r.headers['x-powered-by'], undefined);
  });

  it('agrega identificador de petición y encabezados de seguridad', async () => {
    const r = await request(app()).get('/api/health');
    assert.match(r.headers['x-request-id'], /^[0-9a-f-]{36}$/);
    assert.ok(r.headers['content-security-policy']);
    assert.ok(r.headers['strict-transport-security']);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  });

  it('rechaza rutas protegidas sin sesión con 401 (caso P04)', async () => {
    for (const [metodo, ruta] of [['get', '/api/incidencias'], ['post', '/api/incidencias'], ['get', '/api/me'], ['get', '/api/miembros'], ['post', '/api/auth/logout']]) {
      const r = await request(app())[metodo](ruta).send({});
      assert.equal(r.status, 401, `${metodo} ${ruta}`);
      assert.ok(r.body.request_id);
    }
  });

  it('rechaza un login mal formado con 400 genérico, sin eco de los valores', async () => {
    const r = await request(app()).post('/api/auth/login').send({ email: 'no-es-correo', password: 'secreta-123', org_id: 'x' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'Entrada inválida');
    assert.equal(JSON.stringify(r.body).includes('secreta-123'), false);
  });

  it('rechaza JSON inválido y cuerpos demasiado grandes', async () => {
    const roto = await request(app()).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    assert.equal(roto.status, 400);
    const grande = await request(app()).post('/api/auth/login').send({ email: 'a@b.test', password: 'x'.repeat(30000) });
    assert.equal(grande.status, 413);
  });

  it('limita los intentos de login por IP', async () => {
    const instancia = app({ RATE_LIMIT_LOGIN_MAX: '2' });
    const cuerpo = { email: 'mal', password: 'x' };
    assert.equal((await request(instancia).post('/api/auth/login').send(cuerpo)).status, 400);
    assert.equal((await request(instancia).post('/api/auth/login').send(cuerpo)).status, 400);
    const bloqueado = await request(instancia).post('/api/auth/login').send(cuerpo);
    assert.equal(bloqueado.status, 429);
    assert.ok(bloqueado.headers['ratelimit-policy'] || bloqueado.headers.ratelimit);
  });

  it('responde 404 en rutas de API inexistentes', async () => {
    const r = await request(app()).get('/api/no-existe');
    assert.equal(r.status, 404);
  });
});
