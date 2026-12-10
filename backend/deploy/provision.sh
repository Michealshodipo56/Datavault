#!/usr/bin/env bash
# First installation only. Does not edit Caddy, host firewall or other services.
set -euo pipefail
umask 077
fail() { printf 'DataVault: %s\n' "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail 'Run as an authorized administrator.'
[[ ${1:-} == --provision-local ]] || fail 'Use --provision-local after reviewing the deployment runbook.'
repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
[[ -f $repo/backend/main.py && -f $repo/index.html ]] || fail 'Run from the DataVault checkout.'
for command in fallocate mkfs.ext4 findmnt ss systemctl curl openssl python3; do command -v "$command" >/dev/null || fail "Missing $command."; done
python3 -c 'import sys; assert sys.version_info >= (3, 11)' || fail 'Python 3.11+ is required.'
for path in /var/lib/datavault /etc/datavault /opt/datavault /opt/datavault-volume; do
  [[ ! -e $path && ! -L $path ]] || fail "$path already exists; refusing to overwrite."
done
for unit in datavault.service datavault-scheduler.service datavault-scheduler.timer var-lib-datavault.mount; do
  [[ -z $(systemctl list-unit-files --no-legend "$unit") ]] || fail "$unit already exists."
done
[[ -z $(ss -H -ltn 'sport = :8090') ]] || fail 'Port 8090 is occupied.'
for location in /opt /var/lib; do
  free="$(df -B1 --output=avail "$location" | tail -1 | tr -d ' ')"
  [[ "$free" =~ ^[0-9]+$ && "$free" -ge 2500000000 ]] || fail "Insufficient disk headroom on $location."
done
available_kib="$(awk '$1=="MemAvailable:" {print $2}' /proc/meminfo)"
[[ "$available_kib" =~ ^[0-9]+$ && "$available_kib" -ge 524288 ]] || fail 'Less than 512 MiB RAM headroom.'
if getent passwd datavault >/dev/null || getent group datavault >/dev/null; then fail 'DataVault user or group already exists.'; fi
install -d -m 0755 /opt/datavault/current /var/lib/datavault
install -d -m 0700 /opt/datavault-volume /etc/datavault
install -d -m 0755 /opt/datavault/current/backend /opt/datavault/current/frontend
install -m 0644 "$repo"/backend/{main.py,storage.py,vault.py,requirements.txt} /opt/datavault/current/backend/
for asset in app.js commands.js comparison.css comparison.js config.js index.html mark.svg motion.css motion.js pages.js service.js styles.css views.js; do
  install -m 0644 "$repo/$asset" /opt/datavault/current/frontend/
done
# The system service user must be able to traverse and execute the read-only release bundle.
(umask 022; python3 -m venv /opt/datavault/current/.venv
 /opt/datavault/current/.venv/bin/pip install --disable-pip-version-check --requirement /opt/datavault/current/backend/requirements.txt)
useradd --system --user-group --home-dir /var/lib/datavault --no-create-home --shell /usr/sbin/nologin datavault
install -d -m 0750 -o root -g datavault /etc/datavault
install -m 0600 "$repo/backend/deploy/service.env.example" /etc/datavault/service.env
openssl rand -base64 32 > /etc/datavault/storage.key
chown datavault:datavault /etc/datavault/storage.key
[[ ! -e /opt/datavault-volume/data.ext4 ]] || fail 'Image already exists.'
fallocate -l 1000000000 /opt/datavault-volume/data.ext4
mkfs.ext4 -q -F -m 0 -L datavault /opt/datavault-volume/data.ext4
for unit in var-lib-datavault.mount datavault.service datavault-scheduler.service datavault-scheduler.timer; do
  install -m 0644 "$repo/backend/deploy/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl enable --now var-lib-datavault.mount
mount_source="$(findmnt -n --mountpoint /var/lib/datavault -o SOURCE)"
[[ "$mount_source" == /dev/loop* ]] || fail 'Expected the dedicated loopback filesystem.'
chown datavault:datavault /var/lib/datavault
chmod 0700 /var/lib/datavault
systemctl start datavault.service
for attempt in {1..15}; do
  if curl --fail --silent --max-time 2 http://127.0.0.1:8090/api/v1/health/ready; then
    printf '\nDataVault is healthy on loopback. Configure its HTTPS site separately.\n'
    systemctl enable datavault.service
    systemctl enable --now datavault-scheduler.timer
    exit 0
  fi
  sleep 1
done
fail 'Service did not become ready. See journalctl -u datavault; no public proxy route was installed.'
