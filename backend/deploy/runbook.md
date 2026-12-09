# Oracle backend VM: DataVault deployment

## Access and preflight

Use only the existing Oracle **backend** instance, not the AI instance. Deploy from a reviewed DataVault Git revision. Verify the host fingerprint through an independent route (e.g. the existing trusted SSH connection). Don't copy an existing private key into a chat, repo, or deployment bundle. Use a temporary scoped deploy identity or have the owner run the reviewed script through their existing session. Revoke a shared private key once a replacement works. Do not add unrelated credentials to this app.

Confirm a DataVault-only hostname, unused 127.0.0.1:8090, Python 3.11+, Caddy's existing config/import layout, and free disk/RAM. The installer refuses to overwrite existing DataVault directories, units or accounts. Keep HTTPS in Caddy and do not open the API port publicly. Check the OCI firewall separately; no firewall changes are made by the script. No paid storage or services are created.

## First install

Run `sudo bash backend/deploy/provision.sh --provision-local` from an authorized shell after reviewing the script and pinned revision. This allocates a new, non-sparse 1,000,000,000-byte filesystem image, not a new OCI volume; the image is the only persistent filesystem for DataVault user data. Root owns the release/config, the dedicated service owns its data, and services refuse to start without the mounted filesystem. The encryption key is stored separately in `/etc/datavault`. Program code, dependencies, OS/service logs, and the encryption key are outside the user-data quota. Request spooling and verified download staging use a capped service tmpfs rather than persistent storage; host swap needs its own encryption policy.

Check `findmnt --mountpoint /var/lib/datavault`, `stat -c %s /opt/datavault-volume/data.ext4`, and `df -B1 /var/lib/datavault`. Image size must be 1000000000. Check `systemctl status datavault.service datavault-scheduler.timer` and `curl -fsS http://127.0.0.1:8090/api/v1/health/ready`. Add only the new hostname block using [the Caddy example](Caddyfile.example) and the server's existing import mechanism. Validate the combined config before reloading, then recheck existing sites. Don't replace the existing Caddyfile. Use the new Oracle HTTPS site for the first connected smoke test; leave Vercel preview running unchanged until requested activation.

To enroll the initial test accounts, set `DATAVAULT_ALLOW_SIGNUP=1` in the restricted service env, restart only DataVault, and test via the new HTTPS host using disposable, nonsensitive fixtures. Disable public registration again unless the owner has approved it. Verify two-account isolation, upload/download exact bytes, full and incremental backup, a changed file restored from a previous point, scheduler timer state, storage usage, HTTPS, and an expired/revoked session. Confirm all existing services remain healthy. Only report deployment after these checks.

## Recovery and rollback

Before updating, stop DataVault and its timer to quiesce writes, capture a consistent encrypted backup of the metadata database and blob files, and keep the encryption key backed up separately with restricted permissions. Store the backup away from this instance; verify it by restoring into an isolated test directory and checking a point before relying on it. Never store the only key backup on the same disk as the data. An independent location is not configured by this installer. No automatic data deletion or rollback script is provided.

Stage a new read-only release, build its venv at its final absolute path, and keep the current release path and config for rollback. Switch `/opt/datavault/current` only after testing; verify health after restart. For a first release failure, disable only the DataVault services and remove only its new Caddy block, validate Caddy and reload. Preserve the data volume and key. Do not unmount a live data filesystem or run provisioning again over a partial install. Inspect the existing dedicated paths and review any cleanup before acting. For future schema changes, restore the captured compatible database if needed; don't just point an older binary at unknown newer data.
