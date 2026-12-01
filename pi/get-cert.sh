#!/bin/bash
# Echtes HTTPS-Zertifikat von Let's Encrypt über die Cloudflare-DNS-Prüfung (der Pi muss dafür nicht erreichbar sein).
#   sudo DOMAIN=goodrobot.live bash pi/get-cert.sh
# Braucht /etc/rover/cloudflare.ini (chmod 600) mit:  dns_cloudflare_api_token = <Token mit „Edit zone DNS“>
# Erneuert sich danach von selbst (certbot.timer), sobald der Pi ab und zu Internet hat.
set -e
DOMAIN="${DOMAIN:-goodrobot.live}"
apt-get install -y -qq certbot python3-certbot-dns-cloudflare
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/letsencrypt/renewal-hooks/deploy/rover.sh <<HOOK
#!/bin/sh
install -m 644 /etc/letsencrypt/live/$DOMAIN/fullchain.pem /etc/rover/cert.pem
install -m 600 /etc/letsencrypt/live/$DOMAIN/privkey.pem /etc/rover/key.pem
systemctl restart rover
HOOK
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/rover.sh
certbot certonly --non-interactive --agree-tos --register-unsafely-without-email \
  --dns-cloudflare --dns-cloudflare-credentials /etc/rover/cloudflare.ini --dns-cloudflare-propagation-seconds 30 \
  -d "$DOMAIN"
systemctl enable --now certbot.timer
