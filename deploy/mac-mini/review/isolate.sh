#!/bin/sh
# Run as root inside the Colima VM. The review copy reaches the internet but not
# the VM, the Mac, the local network, Tailscale or the private installation.
# Other containers are not affected. Safe to run again. `remove` undoes it.
set -eu
unit=/etc/systemd/system/brand-folio-review-isolation.service
rules=/usr/local/sbin/brand-folio-review-isolation
if [ "${1:-}" = remove ]; then
  systemctl disable --now brand-folio-review-isolation.service
  rm -f "$unit" "$rules"
  systemctl daemon-reload
  exit
fi
cat > "$rules" <<'RULES'
#!/bin/sh
set -eu
net=172.31.250.0/24
chain=BRAND-FOLIO-REVIEW
for from in DOCKER-USER INPUT; do
  while iptables -D "$from" -s "$net" -j "$chain" 2>/dev/null; do :; done
done
iptables -F "$chain" 2>/dev/null && iptables -X "$chain"
[ "${1:-}" != stop ] || exit 0
iptables -N "$chain"
iptables -A "$chain" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A "$chain" -d "${net%.*}.1" -j REJECT
iptables -A "$chain" -d "$net" -j RETURN
for to in 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16; do
  iptables -A "$chain" -d "$to" -j REJECT
done
for from in DOCKER-USER INPUT; do iptables -I "$from" -s "$net" -j "$chain"; done
RULES
chmod 755 "$rules"
cat > "$unit" <<UNIT
[Unit]
Description=Keep the Brand Folio review copy away from private networks
After=docker.service
PartOf=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=$rules
ExecStop=$rules stop
[Install]
WantedBy=docker.service
UNIT
systemctl daemon-reload
systemctl enable brand-folio-review-isolation.service
systemctl restart brand-folio-review-isolation.service
