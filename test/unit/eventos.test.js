import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { claveParticion, crearRepositorioEventos } from '../../src/eventos.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const INC = '22222222-2222-4222-8222-222222222222';

function dynamoFalso(respuesta = {}) {
  const enviados = [];
  return { enviados, send: async (comando) => (enviados.push(comando), respuesta) };
}

describe('clave de partición de DynamoDB', () => {
  it('incorpora la organización y la incidencia', () => {
    assert.equal(claveParticion(ORG, INC), `ORG#${ORG}#INC#${INC}`);
  });
  it('rechaza identificadores que no son UUID (no se puede inyectar "#")', () => {
    assert.throws(() => claveParticion(`${ORG}#INC#otro`, INC));
    assert.throws(() => claveParticion(ORG, '*'));
  });
});

describe('repositorio de eventos', () => {
  it('registra con PutItem condicionado a que el evento no exista', async () => {
    const dynamo = dynamoFalso();
    const eventos = crearRepositorioEventos({ dynamo, tabla: 'mantenix-eventos' });
    await eventos.registrar({ orgId: ORG, incidenciaId: INC, tipo: 'CREADA', actor: 'captura.a@mantenix.test', rol: 'capturista', requestId: 'r1' });
    const { input } = dynamo.enviados[0];
    assert.equal(input.TableName, 'mantenix-eventos');
    assert.equal(input.ConditionExpression, 'attribute_not_exists(PK)');
    assert.equal(input.Item.PK, `ORG#${ORG}#INC#${INC}`);
    assert.match(input.Item.SK, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z#[0-9a-f-]{36}$/);
    assert.equal(input.Item.request_id, 'r1');
  });
  it('rechaza tipos de evento desconocidos', async () => {
    const eventos = crearRepositorioEventos({ dynamo: dynamoFalso(), tabla: 't' });
    await assert.rejects(eventos.registrar({ orgId: ORG, incidenciaId: INC, tipo: 'BORRADA' }));
  });
  it('consulta el historial solo con la clave de la organización indicada, en orden cronológico', async () => {
    const dynamo = dynamoFalso({ Items: [{ PK: 'x', SK: 'y', tipo: 'CREADA', actor: 'a', rol: 'capturista', creado_en: '2026-01-01T00:00:00Z' }] });
    const eventos = crearRepositorioEventos({ dynamo, tabla: 't' });
    const historial = await eventos.historial({ orgId: ORG, incidenciaId: INC });
    const { input } = dynamo.enviados[0];
    assert.equal(input.KeyConditionExpression, 'PK = :pk');
    assert.equal(input.ExpressionAttributeValues[':pk'], `ORG#${ORG}#INC#${INC}`);
    assert.equal(input.ScanIndexForward, true);
    assert.equal(historial[0].tipo, 'CREADA');
    assert.equal('PK' in historial[0], false, 'no expone las claves internas');
  });
});
