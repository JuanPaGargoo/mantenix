import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  esquemaCambioIncidencia,
  esquemaLogin,
  esquemaNuevaIncidencia,
  esUuid,
  transicionPermitida,
} from '../../src/validacion.js';

const AREA = '7f3c2b1a-9d4e-4c5f-8a6b-1c2d3e4f5a6b';
const base = { area_id: AREA, titulo: 'Fuga en alberca', categoria: 'fuga', prioridad: 'alta' };

describe('reglas de transición de estado', () => {
  it('permite avanzar un paso y reabrir una resuelta', () => {
    assert.equal(transicionPermitida('abierta', 'en_proceso'), true);
    assert.equal(transicionPermitida('en_proceso', 'resuelta'), true);
    assert.equal(transicionPermitida('resuelta', 'cerrada'), true);
    assert.equal(transicionPermitida('resuelta', 'en_proceso'), true);
  });
  it('rechaza saltos, retrocesos no previstos y estados desconocidos', () => {
    assert.equal(transicionPermitida('abierta', 'cerrada'), false);
    assert.equal(transicionPermitida('cerrada', 'abierta'), false);
    assert.equal(transicionPermitida('abierta', 'inventado'), false);
    assert.equal(transicionPermitida('inventado', 'abierta'), false);
  });
});

describe('validación de entradas', () => {
  it('acepta una incidencia válida y recorta espacios', () => {
    const datos = esquemaNuevaIncidencia.parse({ ...base, titulo: '  Fuga en alberca  ' });
    assert.equal(datos.titulo, 'Fuga en alberca');
    assert.equal(datos.descripcion, '');
  });
  it('rechaza un org_id enviado por el cliente', () => {
    const r = esquemaNuevaIncidencia.safeParse({ ...base, org_id: AREA });
    assert.equal(r.success, false);
  });
  it('rechaza una prioridad fuera de la lista (caso P04)', () => {
    const r = esquemaNuevaIncidencia.safeParse({ ...base, prioridad: 'urgentisima' });
    assert.equal(r.success, false);
    assert.deepEqual(r.error.issues.map((i) => i.path.join('.')), ['prioridad']);
  });
  it('acepta texto con comillas: la protección contra inyección es la consulta parametrizada', () => {
    const r = esquemaNuevaIncidencia.safeParse({ ...base, titulo: "x' OR 1=1 --" });
    assert.equal(r.success, true);
  });
  it('exige al menos un cambio en PATCH', () => {
    assert.equal(esquemaCambioIncidencia.safeParse({}).success, false);
    assert.equal(esquemaCambioIncidencia.safeParse({ estado: 'en_proceso' }).success, true);
    assert.equal(esquemaCambioIncidencia.safeParse({ responsable: null }).success, true);
  });
  it('normaliza el correo del login a minúsculas', () => {
    assert.equal(esquemaLogin.parse({ email: ' Captura.A@Mantenix.TEST ', password: 'x' }).email, 'captura.a@mantenix.test');
  });
  it('reconoce UUID válidos', () => {
    assert.equal(esUuid(AREA), true);
    assert.equal(esUuid('1 OR 1=1'), false);
    assert.equal(esUuid(`${AREA}#INC#x`), false);
  });
});
