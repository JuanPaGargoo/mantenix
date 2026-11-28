#!/bin/bash
# ExecStartPre de mantenix.service (corre como root). Deja en /run (memoria, solo root) la contraseña
# de la cuenta de ejecución. La API nunca recibe las contraseñas del migrador, del auditor ni la maestra.
set -euo pipefail
umask 077
install -d -o root -g root -m 700 /run/mantenix-secretos
aws secretsmanager get-secret-value --region us-east-2 --secret-id mantenix/app --query SecretString --output text \
  | python3 -c 'import json,sys; print("DB_APP_PASSWORD=" + json.load(sys.stdin)["DB_APP_PASSWORD"])' \
  > /run/mantenix-secretos/app.env
