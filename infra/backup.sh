#!/bin/sh
# NFR-14: daily database backup. Runs forever: a dump right away, then one every 24 hours.
# A failed dump is retried after 5 minutes.
# Restore one with: pg_restore --clean --if-exists -d garuka /backups/garuka-YYYY-MM-DD.dump
set -eu
while true; do
  file="/backups/garuka-$(date +%Y-%m-%d).dump"
  if pg_dump -Fc -f "$file.tmp"; then
    mv "$file.tmp" "$file"
    echo "Backup written: $file"
    find /backups -name 'garuka-*.dump' -mtime "+${BACKUP_KEEP_DAYS}" -delete
    sleep 86400
  else
    rm -f "$file.tmp"
    echo "Backup FAILED at $(date), retrying in 5 minutes" >&2
    sleep 300
  fi
done
