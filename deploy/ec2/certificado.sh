#!/bin/bash
# Obtiene (o reutiliza) el certificado de Let's Encrypt del origen y activa HTTPS en Nginx. Corre como root:
#   certificado.sh <dominio del origen>
# Requisitos: el registro A del dominio apunta a la IP elástica y el puerto 80 está abierto (solo mientras dura).
set -euo pipefail
DOMINIO="${1:?Falta el dominio del origen}"
[[ "$DOMINIO" =~ ^[a-z0-9.-]+$ ]] || { echo "Dominio inválido" >&2; exit 2; }
AQUI="$(cd "$(dirname "$0")" && pwd)"

if [ ! -f "/etc/letsencrypt/live/$DOMINIO/fullchain.pem" ]; then
  /opt/certbot/bin/certbot certonly --webroot -w /var/www/letsencrypt -d "$DOMINIO" \
    --non-interactive --agree-tos --register-unsafely-without-email
fi
sed "s|__DOMINIO__|$DOMINIO|g" "$AQUI/nginx/mantenix.conf" > /etc/nginx/conf.d/mantenix.conf
nginx -t -q
systemctl reload nginx
openssl x509 -in "/etc/letsencrypt/live/$DOMINIO/fullchain.pem" -noout -subject -issuer -enddate
