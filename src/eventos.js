import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { esUuid } from './validacion.js';

export const TIPOS_EVENTO = ['CREADA', 'ESTADO_CAMBIADO', 'ASIGNADA', 'PRIORIDAD_CAMBIADA', 'CANCELADA'];

// Cliente base: lo usan los scripts que crean o borran la tabla local.
export function crearClienteDynamoBase(config) {
  const opciones = { region: config.aws.region };
  if (config.aws.dynamoEndpoint) {
    // DynamoDB Local: credenciales ficticias explícitas. Así el SDK nunca toma las de tu
    // perfil de AWS mientras desarrollas.
    opciones.endpoint = config.aws.dynamoEndpoint;
    opciones.credentials = { accessKeyId: 'local', secretAccessKey: 'local' };
  }
  return new DynamoDBClient(opciones);
}

// Cliente de documentos: trabaja con objetos de JavaScript en lugar de AttributeValues.
export function crearClienteDynamo(config) {
  return DynamoDBDocumentClient.from(crearClienteDynamoBase(config), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

// La clave de partición incorpora la organización. El servidor la arma con el org_id de la
// sesión, nunca con datos del cliente; los UUID se validan para que nadie inyecte un "#".
export function claveParticion(orgId, incidenciaId) {
  if (!esUuid(orgId) || !esUuid(incidenciaId)) throw new Error('Identificador inválido para la clave de DynamoDB');
  return `ORG#${orgId}#INC#${incidenciaId}`;
}

// La aplicación solo necesita dos acciones sobre la tabla: PutItem y Query.
// La política IAM del rol de la EC2 concederá exactamente esas dos.
export function crearRepositorioEventos({ dynamo, tabla }) {
  return {
    async registrar({ orgId, incidenciaId, tipo, actor, rol, antes = null, despues = null, requestId, fecha = new Date() }) {
      if (!TIPOS_EVENTO.includes(tipo)) throw new Error(`Tipo de evento desconocido: ${tipo}`);
      const marca = fecha.toISOString();
      const item = {
        PK: claveParticion(orgId, incidenciaId),
        SK: `${marca}#${randomUUID()}`,
        tipo,
        actor,
        rol,
        antes,
        despues,
        request_id: requestId,
        creado_en: marca,
      };
      await dynamo.send(
        new PutCommand({
          TableName: tabla,
          Item: item,
          // Nunca sobrescribe un evento existente: el historial solo crece.
          ConditionExpression: 'attribute_not_exists(PK)',
        }),
      );
      return item;
    },

    async historial({ orgId, incidenciaId, limite = 100 }) {
      const { Items = [] } = await dynamo.send(
        new QueryCommand({
          TableName: tabla,
          KeyConditionExpression: 'PK = :pk',
          ExpressionAttributeValues: { ':pk': claveParticion(orgId, incidenciaId) },
          ScanIndexForward: true,
          Limit: limite,
        }),
      );
      return Items.map(({ tipo, actor, rol, antes, despues, request_id, creado_en }) => ({
        tipo,
        actor,
        rol,
        antes,
        despues,
        request_id,
        creado_en,
      }));
    },
  };
}
