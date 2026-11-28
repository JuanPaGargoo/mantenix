# Mantenix

SaaS multiorganización para registrar y dar seguimiento a incidencias de mantenimiento en condominios. Dos organizaciones usan la misma URL y cada una solo ve sus datos.

- **PostgreSQL 17:** organizaciones, usuarios, membresías, áreas, incidencias y sesiones.
- **DynamoDB:** historial de eventos de cada incidencia, consultado siempre dentro de su organización.
- **API:** Node.js 24 o superior con Express 5. Frontend estático sin dependencias en `web/`.

## Arranque local

Requisitos: Node.js 24 o superior y Docker (Docker Desktop en Windows).

```bash
npm install
npm run env:local     # crea .env con contraseñas aleatorias (no se sube al repo)
npm run db:up         # PostgreSQL 17 y DynamoDB Local, solo en 127.0.0.1
npm run setup         # roles, migraciones, tabla de eventos y datos semilla
npm run dev           # API y frontend en http://localhost:3000
```

Usuarios de prueba (contraseña: `SEED_PASSWORD` en `.env`):

| Organización | Clave | Admin | Capturista | Lector |
| --- | --- | --- | --- | --- |
| Residencial Los Pinos | `org_a` | `admin.a@mantenix.test` | `captura.a@mantenix.test` | `lector.a@mantenix.test` |
| Torres del Valle | `org_b` | `admin.b@mantenix.test` | `captura.b@mantenix.test` | `lector.b@mantenix.test` |

`npm run seed -- --reiniciar` recarga los datos de prueba. Solo funciona contra los contenedores locales.

## Pruebas

```bash
npm test                  # unitarias, sin base de datos
npm run test:integracion  # P01-P04 y P07 contra los contenedores, en la base de pruebas
npm run demo:p07          # evidencia DAC y mínimo privilegio, paso a paso
```

Las pruebas de integración no tocan los datos de desarrollo. [.env.test](.env.test) se carga después de `.env` y cambia solo dos valores, sin contraseñas:

| | Desarrollo | Pruebas |
| --- | --- | --- |
| Base de PostgreSQL | `mantenix` | `mantenix_test` |
| Tabla de DynamoDB | `mantenix-eventos` | `mantenix-eventos-test` |

`test:integracion` corre primero `test:preparar`. Ese paso crea `mantenix_test` si no existe y le aplica el mismo bootstrap y las mismas migraciones, así que tiene el mismo esquema y los mismos privilegios. Después, cada corrida recarga los datos semilla solo en la base y la tabla de pruebas.

Dos candados protegen los datos de desarrollo:
- `exigirEntornoLocal` impide que las pruebas corran contra AWS.
- `exigirBaseDePruebas` las detiene si la base no termina en `_test` o la tabla no termina en `-test`. Esto cubre el caso de que falte `.env.test` o de que una variable de la terminal lo pise. Las variables de la terminal ganan sobre los archivos `.env`.

## Base de datos

Tres pasos, cada uno con su propia cuenta:

| Paso | Cuenta | Qué hace |
| --- | --- | --- |
| `db:bootstrap` | maestra (`postgres` o la de RDS) | Crea los roles, quita a `PUBLIC` el acceso a la base y concede `CONNECT` |
| `db:migrate` | `mantenix_migrator` | Aplica `db/migraciones/*.sql` en orden; queda como dueña de los esquemas |
| API | `mantenix_app` | Opera los datos con los privilegios mínimos |

Privilegios de `mantenix_app` (sin `CREATE` ni `DELETE`):

| Tabla | Privilegios |
| --- | --- |
| `organizaciones`, `areas` | `SELECT` |
| `usuarios` | `SELECT`, `INSERT` |
| `membresias` | `SELECT`, `INSERT`, `UPDATE (rol, activa)` |
| `incidencias` | `SELECT`, `INSERT`, `UPDATE (estado, prioridad, responsable, activa, actualizada_en)` |
| `sesiones` | `SELECT`, `INSERT`, `UPDATE (revocada_en)` |

El `UPDATE` por columna impide cambiar el `org_id` de una incidencia o membresía, aunque el código tuviera un error. `auditor_demo` solo existe para la demostración DAC sobre `demo.prueba_dac`.

Las migraciones no se editan una vez aplicadas: el script compara su checksum y se detiene si cambió.

## DynamoDB: tabla `mantenix-eventos`

Consulta que resuelve: «dame el historial cronológico de la incidencia X de mi organización».

| Atributo | Valor |
| --- | --- |
| `PK` (partición) | `ORG#<org_id>#INC#<incidencia_id>` |
| `SK` (ordenamiento) | `<timestamp ISO>#<evento_id>` |
| `tipo` | `CREADA`, `ESTADO_CAMBIADO`, `ASIGNADA`, `PRIORIDAD_CAMBIADA`, `CANCELADA` |
| `actor`, `rol` | Quién hizo el cambio |
| `antes`, `despues` | Valores que cambiaron |
| `request_id` | Identificador de la petición HTTP (enlaza con los registros) |

La API arma `PK` en el servidor con el `org_id` de la sesión, después de confirmar en PostgreSQL que la incidencia es de esa organización. Solo usa `PutItem` (con `attribute_not_exists(PK)`) y `Query`.

## API

| Método y ruta | Roles | Notas |
| --- | --- | --- |
| `POST /api/auth/login` | Público | 5 intentos por minuto por IP |
| `POST /api/auth/logout` | Con sesión | Revoca la sesión en el servidor |
| `GET /api/me` | Con sesión | Usuario, organización y rol |
| `GET /api/areas` | Todos | Áreas de la organización |
| `GET /api/incidencias` | Todos | `?incluirCanceladas=true` opcional |
| `GET /api/incidencias/:id` | Todos | Otra organización: 404 |
| `POST /api/incidencias` | capturista | Escribe el evento `CREADA` |
| `PATCH /api/incidencias/:id` | capturista | `estado`, `prioridad`, `responsable`; un evento por campo |
| `DELETE /api/incidencias/:id` | capturista | Baja lógica (`activa = false`) y evento `CANCELADA` |
| `GET /api/incidencias/:id/historial` | Todos | Query a DynamoDB |
| `GET`, `POST /api/miembros`; `PATCH /api/miembros/:usuarioId` | admin | Solo su organización |
| `GET /api/health` | Público | 200 `{"status":"ok"}` sin revelar configuración |

Convención de errores:

| Código | Cuándo |
| --- | --- |
| `400` | Entrada inválida. El mensaje es genérico y nombra los campos, nunca repite los valores |
| `401` | Sin sesión |
| `403` | El rol no permite la operación. Se revisa antes de buscar el recurso, así que no revela si existe |
| `404` | El recurso no existe en tu organización, aunque exista en otra |
| `409` | Conflicto con el estado actual: transición no permitida o incidencia ya cancelada |
| `429` | Límite de solicitudes |

Todas las respuestas de error incluyen `request_id`.

Reglas del proceso:
- Las transiciones son `abierta → en_proceso → resuelta → cerrada`.
- Una incidencia `resuelta` puede volver a `en_proceso`.

## Controles de seguridad en la aplicación

- **Sesión:** token aleatorio de 32 bytes en una cookie `HttpOnly`, `Secure`, `SameSite=Strict`, con prefijo `__Host-` y vigencia de 8 h. En la base solo se guarda su hash SHA-256. Cerrar sesión o desactivar una membresía la revoca.
- **Contraseñas:** bcrypt con costo 12. Un correo inexistente tarda lo mismo que una contraseña incorrecta.
- **Autorización:** la organización y el rol salen de la membresía en cada petición. El cliente nunca envía `org_id`: si lo manda, la petición se rechaza.
- **Validación:** esquemas zod estrictos y consultas parametrizadas. Nunca se arma SQL concatenando texto.
- **Límites:** 100 peticiones cada 15 min por IP en la API y 5 por minuto en el login. Cuerpos de hasta 20 KB.
- **Registros:** pino escribe una línea por petición con `request_id`, método, ruta, estado, duración, `org_id` y `usuario_id`. Nunca registra cuerpos, cookies ni contraseñas.
- **Encabezados:** helmet (CSP, HSTS, `nosniff`, entre otros).

## Configuración

Todas las variables están documentadas en [.env.example](.env.example). En AWS cambian estas:

| Variable | Valor en AWS |
| --- | --- |
| `NODE_ENV` | `production` |
| `DB_SSL_MODE` | `verify-full`, con `DB_SSL_CA_FILE` apuntando al bundle de certificados de RDS |
| `DYNAMODB_ENDPOINT` | Vacía. El SDK usa el rol IAM de la EC2 |
| `TRUST_PROXY` | `2` (Nginx y CloudFront delante de la API) |
| `SERVE_STATIC` | `false`. Los estáticos salen de S3 por CloudFront |

## Despliegue en AWS

Región `us-east-2`; solo el certificado de CloudFront vive en `us-east-1`. Todo lleva la etiqueta `Proyecto=mantenix`.

```text
usuario ──HTTPS──▶ CloudFront (app.juanpagargoo.dev, certificado de ACM)
                     ├─ /*      ──OAC──▶ S3 mantenix-static-<cuenta> (privado, SSE-S3)
                     └─ /api/*  ──HTTPS + cabecera secreta──▶ EC2 (origen-api.juanpagargoo.dev)
                                         Nginx (Let's Encrypt) ──▶ Node 127.0.0.1:3000 (usuario mantenix)
                                           ├─ TLS verify-full ──▶ RDS PostgreSQL 17 (subred privada)
                                           └─ rol IAM ──▶ DynamoDB mantenix-eventos (PutItem y Query)
```

| Componente | Configuración |
| --- | --- |
| VPC `10.20.0.0/16` | Subred pública (EC2) y dos privadas sin ruta a internet (RDS) |
| Grupo `mantenix-ec2` | Entrada 443 solo desde la lista de prefijos `com.amazonaws.global.cloudfront.origin-facing`. Sin puerto 22: la EC2 se administra con Session Manager y Run Command |
| Grupo `mantenix-rds` | Entrada 5432 solo desde el grupo `mantenix-ec2` |
| EC2 t3.micro (Amazon Linux 2023) | IMDSv2 obligatorio, disco gp3 cifrado, créditos de CPU en modo estándar, IP elástica |
| Rol `mantenix-ec2-role` | `dynamodb:PutItem` y `dynamodb:Query` sobre la tabla, `GetSecretValue` sobre `mantenix/app`, escritura en `/mantenix/*` de CloudWatch Logs y `AmazonSSMManagedInstanceCore` |
| RDS `mantenix-db` | PostgreSQL 17, db.t4g.micro, cifrada, sin acceso público, `rds.force_ssl = 1`, respaldos de 1 día. RDS genera y guarda la contraseña maestra en Secrets Manager |
| Secreto `mantenix/app` | Contraseñas de `mantenix_migrator`, `mantenix_app`, `auditor_demo`, de los usuarios de prueba y la cabecera secreta del origen |
| DynamoDB `mantenix-eventos` | Bajo demanda, cifrada con KMS, PITR activo |
| CloudFront | Por defecto → S3 con OAC (`CachingOptimized` y cabeceras de seguridad); `/api/*` → origen HTTPS sin caché (`CachingDisabled`, `AllViewerExceptHostHeader`) |
| CloudWatch Logs | `/mantenix/app` (líneas de pino con `request_id`) y `/mantenix/nginx` (acceso en JSON con el mismo `request_id` y el `cf_id` de CloudFront) |

### Servidor (carpeta `deploy/ec2`)

Los scripts corren como root con Run Command; ninguno guarda contraseñas en disco.

| Archivo | Qué hace |
| --- | --- |
| `preparar-servidor.sh <dominio> <endpoint RDS>` | Instala Nginx, Node 24, cliente de PostgreSQL 17, certbot y el agente de CloudWatch; crea el usuario `mantenix` (sin shell ni sudo); escribe `/etc/mantenix/mantenix.env` (sin secretos) y la CA de RDS |
| `mantenix.service` | Corre la API como `mantenix` con el sistema de archivos en solo lectura. `leer-secretos.sh` deja la contraseña de ejecución en `/run` (memoria) al arrancar |
| `desplegar.sh <paquete> <versión>` | Instala la versión en `/opt/mantenix/releases/<versión>` (propiedad de root), cambia el enlace `actual` y reinicia |
| `certificado.sh <dominio>` | Obtiene el certificado de Let's Encrypt y activa HTTPS. El puerto 80 se abre solo mientras dura y se cierra después |
| `admin.sh bootstrap <arn>` \| `migrate` \| `seed` \| `semilla-password` \| `demo-p07` | Tareas de base de datos: cada una recibe de Secrets Manager solo la contraseña que necesita |

Primer despliegue:

1. Empaquetar el repositorio sin `.env`, `node_modules` ni pruebas, subirlo al bucket privado `mantenix-despliegue-<cuenta>` y descargarlo en la EC2 con una URL firmada de 15 minutos (el rol de la EC2 no tiene permisos de S3).
2. `preparar-servidor.sh` y `desplegar.sh`.
3. Dar al rol un permiso temporal sobre el secreto maestro de RDS, correr `admin.sh bootstrap <arn>`, `migrate` y `seed`, y retirar el permiso.
4. Registros DNS: `origen-api` (A → IP elástica), validación de ACM (CNAME) y `app` (CNAME → CloudFront).
5. Abrir el 80, `certificado.sh origen-api.juanpagargoo.dev`, cerrar el 80.
6. Subir `web/` al bucket de estáticos e invalidar `/*` en CloudFront si cambió.
