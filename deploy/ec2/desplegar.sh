#!/bin/bash
# Instala una versión de Mantenix y reinicia el servicio. Corre como root:
#   desplegar.sh <paquete .tar.gz> <identificador de versión>
# El código queda como root (solo lectura para mantenix); las versiones viejas se conservan para volver atrás.
set -euo pipefail
PAQUETE="${1:?Falta el paquete}"
VERSION="${2:?Falta el identificador de versión}"
[[ "$VERSION" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Identificador de versión inválido" >&2; exit 2; }
NPM="$(command -v npm-24 || command -v npm)"
DESTINO="/opt/mantenix/releases/$VERSION"

rm -rf "$DESTINO"
install -d -o root -g root -m 755 "$DESTINO"
tar -xzf "$PAQUETE" -C "$DESTINO" --no-same-owner
cd "$DESTINO"
HOME=/root "$NPM" ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
chown -R root:root "$DESTINO"
chmod -R u=rwX,go=rX "$DESTINO"
ln -sfn "$DESTINO" /opt/mantenix/actual

systemctl restart mantenix
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3000/api/health; then echo; echo "Versión activa: $VERSION"; break; fi
  sleep 1
done
systemctl is-active mantenix

# Conserva las 3 versiones más recientes.
ls -1dt /opt/mantenix/releases/*/ | tail -n +4 | xargs -r rm -rf
