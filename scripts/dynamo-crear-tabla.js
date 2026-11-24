// Crea la tabla de eventos en DynamoDB Local. Solo local: en AWS la tabla se crea en el
// paso de infraestructura, con cifrado y PITR, después de aprobarlo.
import { cargarConfig } from '../src/config.js';
import { crearClienteDynamoBase } from '../src/eventos.js';
import { ejecutar, exigirEntornoLocal } from './lib/comun.js';
import { crearTablaEventos } from './lib/tabla-eventos.js';

ejecutar(async () => {
  const config = cargarConfig();
  exigirEntornoLocal(config);
  const cliente = crearClienteDynamoBase(config);
  const creada = await crearTablaEventos(cliente, config.aws.tablaEventos);
  console.log(creada ? `Tabla creada: ${config.aws.tablaEventos}` : `La tabla ${config.aws.tablaEventos} ya existía.`);
});
