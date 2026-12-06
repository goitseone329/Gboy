#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: sudo bash setup-vps.sh <your-domain.com>"
  exit 1
fi

DOMAIN="$1"
UUID="$(cat /proc/sys/kernel/random/uuid)"

echo "==> Installing Nginx, Certbot, and curl..."
apt-get update -y
apt-get install -y nginx certbot python3-certbot-nginx curl unzip

echo "==> Installing Xray-core..."
bash -c "$(curl -L https://github.com/XTLS/Xray-install/raw/main/install-release.sh)" @ install

echo "==> Enabling TCP BBR..."
if ! grep -q "net.ipv4.tcp_congestion_control=bbr" /etc/sysctl.conf; then
  cat <<EOF >> /etc/sysctl.conf
net.core.default_qdisc=fq
net.ipv4.tcp_congestion_control=bbr
EOF
  sysctl -p
fi

echo "==> Writing Xray config..."
sed "s/REPLACE_WITH_GENERATED_UUID/${UUID}/g" xray-config.json > /usr/local/etc/xray/config.json
systemctl enable --now xray

echo "==> Requesting TLS certificate for ${DOMAIN}..."
certbot --nginx -d "${DOMAIN}" --non-interactive --agree-tos --register-unsafely-without-email

echo "==> Writing Nginx WebSocket site..."
sed "s/YOUR_DOMAIN_COM/${DOMAIN}/g" nginx-ws.conf > /etc/nginx/sites-available/netcustom
ln -sf /etc/nginx/sites-available/netcustom /etc/nginx/sites-enabled/netcustom
nginx -t && systemctl reload nginx

echo ""
echo "Setup complete!"
echo "VLESS URI:"
echo "vless://${UUID}@${DOMAIN}:443?encryption=none&security=tls&sni=${DOMAIN}&type=ws&host=${DOMAIN}&path=%2Fws#NetCustom-${DOMAIN}"
