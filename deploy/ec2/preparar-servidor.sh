#!/bin/bash
# Prepara la EC2 de Mantenix (Amazon Linux 2023). Idempotente: se puede volver a correr.
# Corre como root desde un paquete descomprimido:
#   bash deploy/ec2/preparar-servidor.sh <dominio del origen> <endpoint de RDS>
# En AWS se ejecuta con Systems Manager Run Command; la EC2 no tiene SSH ni puerto 22.
set -euo pipefail
DOMINIO="${1:?Falta el dominio del origen, por ejemplo origen-api.juanpagargoo.dev}"
PGHOST="${2:?Falta el endpoint de RDS}"
AQUI="$(cd "$(dirname "$0")" && pwd)"

echo "[1/7] Paquetes"
dnf install -y -q nginx nodejs24 nodejs24-npm postgresql17 python3.12 amazon-cloudwatch-agent logrotate
NODE="$(command -v node-24 || command -v node)"
"$NODE" --version

echo "[2/7] Usuario de ejecución sin privilegios: mantenix (sin shell, sin sudo, sin home)"
id mantenix >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /sbin/nologin mantenix
install -d -o root -g root -m 755 /opt/mantenix /opt/mantenix/releases /opt/mantenix/bin /var/www/letsencrypt
install -d -o root -g mantenix -m 750 /etc/mantenix
install -d -o mantenix -g mantenix -m 750 /var/log/mantenix

echo "[3/7] Configuración sin secretos y CA de RDS"
sed -e "s|__PGHOST__|$PGHOST|" -e "s|__NODE__|$NODE|" "$AQUI/mantenix.env.plantilla" > /etc/mantenix/mantenix.env
chown root:mantenix /etc/mantenix/mantenix.env && chmod 640 /etc/mantenix/mantenix.env
curl -fsS -o /etc/mantenix/rds-ca.pem https://truststore.pki.rds.amazonaws.com/us-east-2/us-east-2-bundle.pem
chmod 644 /etc/mantenix/rds-ca.pem
install -o root -g root -m 755 "$AQUI/leer-secretos.sh" "$AQUI/admin.sh" "$AQUI/desplegar.sh" /opt/mantenix/bin/

echo "[4/7] Servicio systemd"
sed "s|__NODE__|$NODE|" "$AQUI/mantenix.service" > /etc/systemd/system/mantenix.service
install -o root -g root -m 644 "$AQUI/logrotate-mantenix" /etc/logrotate.d/mantenix
systemctl daemon-reload
systemctl enable mantenix >/dev/null

echo "[5/7] Nginx"
# La cabecera secreta que solo CloudFront envía se guarda en un archivo legible solo por root.
SECRETO="$(aws secretsmanager get-secret-value --region us-east-2 --secret-id mantenix/app --query SecretString --output text \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["ORIGEN_SECRETO"])')"
umask 077
printf 'map $http_x_origen_secreto $origen_valido {\n    default 0;\n    "%s" 1;\n}\n' "$SECRETO" > /etc/nginx/conf.d/00-mantenix-origen.conf
umask 022
if [ -f "/etc/letsencrypt/live/$DOMINIO/fullchain.pem" ]; then PLANTILLA=mantenix.conf; else PLANTILLA=mantenix-http.conf; fi
sed "s|__DOMINIO__|$DOMINIO|g" "$AQUI/nginx/$PLANTILLA" > /etc/nginx/conf.d/mantenix.conf
nginx -t -q
systemctl enable --now nginx >/dev/null
systemctl reload nginx

echo "[6/7] Certbot (Python 3.12 en un entorno virtual)"
if ! /opt/certbot/bin/certbot --version 2>&1 | grep -qx 'certbot 5.10.0'; then
  python3.12 -m venv /opt/certbot
  /opt/certbot/bin/pip install -q --disable-pip-version-check 'certbot==5.10.0'
fi

echo "[7/7] Agente de CloudWatch (registros de la app y de Nginx)"
install -o root -g root -m 644 "$AQUI/cloudwatch-agent.json" /opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json
/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s \
  -c file:/opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json >/dev/null
systemctl is-active amazon-cloudwatch-agent

echo "Servidor listo (Nginx con plantilla $PLANTILLA)."
