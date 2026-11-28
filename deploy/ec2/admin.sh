#!/bin/bash
# Tareas de administración de la base en la EC2. Corre como root; Node corre como el usuario mantenix.
# Cada tarea recibe solo las contraseñas que necesita, leídas de Secrets Manager, y nunca se escriben en disco.
#   admin.sh bootstrap <ARN del secreto maestro de RDS>   crea los roles de PostgreSQL (cuenta maestra)
#   admin.sh migrate                                      aplica migraciones (mantenix_migrator)
#   admin.sh seed                                         carga las dos organizaciones de prueba
#   admin.sh semilla-password                             pone SEED_PASSWORD a los seis usuarios de prueba
#   admin.sh demo-p07                                     demostración DAC: GRANT y REVOKE (P07)
set -euo pipefail
shopt -s inherit_errexit  # un error dentro de $(...) detiene el script
TAREA="${1:?uso: admin.sh bootstrap <arn>|migrate|seed|semilla-password|demo-p07}"
NODE="$(command -v node-24 || command -v node)"

leer() {  # leer <secreto> VAR=campo ...  → líneas export VAR='valor' (con comillas seguras)
  local id="$1"; shift
  aws secretsmanager get-secret-value --region us-east-2 --secret-id "$id" --query SecretString --output text \
    | python3 -c 'import json,shlex,sys; d=json.load(sys.stdin); [print(f"export {v}={shlex.quote(d[c])}") for v,c in (a.split("=",1) for a in sys.argv[1:])]' "$@"
}

case "$TAREA" in
  bootstrap) MAESTRA="$(leer "${2:?Falta el ARN del secreto maestro de RDS}" DB_MASTER_USER=username DB_MASTER_PASSWORD=password)"
             CUENTAS="$(leer mantenix/app DB_MIGRATOR_PASSWORD=DB_MIGRATOR_PASSWORD DB_APP_PASSWORD=DB_APP_PASSWORD DB_AUDITOR_PASSWORD=DB_AUDITOR_PASSWORD)"
             VARS="$MAESTRA"$'\n'"$CUENTAS"
             SCRIPT=scripts/db-bootstrap.js ;;
  migrate)   VARS="$(leer mantenix/app DB_MIGRATOR_PASSWORD=DB_MIGRATOR_PASSWORD)"; SCRIPT=scripts/db-migrate.js ;;
  seed)      VARS="$(leer mantenix/app DB_MIGRATOR_PASSWORD=DB_MIGRATOR_PASSWORD SEED_PASSWORD=SEED_PASSWORD)"; SCRIPT=scripts/seed.js ;;
  semilla-password) VARS="$(leer mantenix/app DB_MIGRATOR_PASSWORD=DB_MIGRATOR_PASSWORD SEED_PASSWORD=SEED_PASSWORD)"; SCRIPT=scripts/semilla-password.js ;;
  demo-p07)  VARS="$(leer mantenix/app DB_MIGRATOR_PASSWORD=DB_MIGRATOR_PASSWORD DB_AUDITOR_PASSWORD=DB_AUDITOR_PASSWORD DB_APP_PASSWORD=DB_APP_PASSWORD)"
             SCRIPT=scripts/demo-p07.js ;;
  *) echo "Tarea desconocida: $TAREA" >&2; exit 2 ;;
esac

# Subshell: las variables existen solo durante este comando.
(
  set -a; . /etc/mantenix/mantenix.env; set +a
  eval "$VARS"
  cd /opt/mantenix/actual
  setpriv --reuid=mantenix --regid=mantenix --init-groups --no-new-privs "$NODE" "$SCRIPT"
)
