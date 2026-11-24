import {
  CreateTableCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  waitUntilTableExists,
  waitUntilTableNotExists,
} from '@aws-sdk/client-dynamodb';
import { conReintentos } from './comun.js';

// Definición de la tabla de eventos (la misma que se usará en AWS):
//   PK = ORG#<org_id>#INC#<incidencia_id>   (partición: organización + incidencia)
//   SK = <timestamp ISO>#<evento_id>        (orden cronológico dentro de la partición)
export const DEFINICION_TABLA = Object.freeze({
  AttributeDefinitions: [
    { AttributeName: 'PK', AttributeType: 'S' },
    { AttributeName: 'SK', AttributeType: 'S' },
  ],
  KeySchema: [
    { AttributeName: 'PK', KeyType: 'HASH' },
    { AttributeName: 'SK', KeyType: 'RANGE' },
  ],
  BillingMode: 'PAY_PER_REQUEST',
});

async function existe(cliente, tabla) {
  try {
    await conReintentos(() => cliente.send(new DescribeTableCommand({ TableName: tabla })));
    return true;
  } catch (err) {
    if (err.name === 'ResourceNotFoundException') return false;
    throw err;
  }
}

export async function crearTablaEventos(cliente, tabla) {
  if (await existe(cliente, tabla)) return false;
  await cliente.send(new CreateTableCommand({ TableName: tabla, ...DEFINICION_TABLA }));
  await waitUntilTableExists({ client: cliente, maxWaitTime: 30 }, { TableName: tabla });
  return true;
}

export async function borrarTablaEventos(cliente, tabla) {
  if (!(await existe(cliente, tabla))) return false;
  await cliente.send(new DeleteTableCommand({ TableName: tabla }));
  await waitUntilTableNotExists({ client: cliente, maxWaitTime: 30 }, { TableName: tabla });
  return true;
}
