import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cargarConfig } from '../../src/config.js';
import { exigirBaseDePruebas, exigirEntornoLocal } from '../../scripts/lib/comun.js';

const local = { DYNAMODB_ENDPOINT: 'http://127.0.0.1:8000', PGHOST: '127.0.0.1' };

describe('candados de las pruebas de integración', () => {
  it('rechazan la base y la tabla de desarrollo', () => {
    const config = cargarConfig({ ...local, PGDATABASE: 'mantenix', DYNAMODB_TABLE: 'mantenix-eventos' });
    assert.throws(() => exigirBaseDePruebas(config), /PGDATABASE=mantenix no termina en _test/);
    const soloBase = cargarConfig({ ...local, PGDATABASE: 'mantenix_test', DYNAMODB_TABLE: 'mantenix-eventos' });
    assert.throws(() => exigirBaseDePruebas(soloBase), /DYNAMODB_TABLE=mantenix-eventos no termina en -test/);
  });
  it('aceptan la base y la tabla de pruebas', () => {
    const config = cargarConfig({ ...local, PGDATABASE: 'mantenix_test', DYNAMODB_TABLE: 'mantenix-eventos-test' });
    assert.doesNotThrow(() => exigirBaseDePruebas(config));
    assert.doesNotThrow(() => exigirEntornoLocal(config));
  });
  it('una base de pruebas remota sigue bloqueada por exigirEntornoLocal', () => {
    const config = cargarConfig({ ...local, PGHOST: 'mantenix.abc123.us-east-2.rds.amazonaws.com', PGDATABASE: 'mantenix_test', DYNAMODB_TABLE: 'mantenix-eventos-test' });
    assert.throws(() => exigirEntornoLocal(config), /no es local/);
  });
});
