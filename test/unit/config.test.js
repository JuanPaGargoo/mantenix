import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cargarConfig } from '../../src/config.js';

describe('configuración', () => {
  it('exige DYNAMODB_ENDPOINT fuera de producción', () => {
    assert.throws(() => cargarConfig({ NODE_ENV: 'development' }), /DYNAMODB_ENDPOINT/);
  });
  it('en producción exige TLS verificado con el CA de RDS', () => {
    assert.throws(() => cargarConfig({ NODE_ENV: 'production' }), /DB_SSL_CA_FILE/);
    const config = cargarConfig({ NODE_ENV: 'production', DB_SSL_CA_FILE: '/etc/ssl/rds.pem' });
    assert.equal(config.db.sslModo, 'verify-full');
    assert.equal(config.servirEstaticos, false);
  });
  it('usa valores seguros por defecto', () => {
    const config = cargarConfig({ DYNAMODB_ENDPOINT: 'http://127.0.0.1:8000' });
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.aws.region, 'us-east-2');
    assert.equal(config.sesion.cookieSegura, true);
    assert.equal(config.limites.loginMax, 5);
    assert.equal(config.proxyConfiable, false);
  });
  it('rechaza valores mal escritos', () => {
    assert.throws(() => cargarConfig({ DYNAMODB_ENDPOINT: 'x', COOKIE_SECURE: 'si' }), /COOKIE_SECURE/);
    assert.throws(() => cargarConfig({ DYNAMODB_ENDPOINT: 'x', DB_SSL_MODE: 'require' }), /DB_SSL_MODE/);
  });
});
