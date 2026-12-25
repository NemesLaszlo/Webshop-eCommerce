#!/usr/bin/env bash
# Starts a MongoDB that stays on between test runs, which makes them start faster. Everything in it is in memory.
#
#   bash scripts/test-database.sh        start it, and print the line to set
#   bash scripts/test-database.sh stop   remove it
set -euo pipefail
# Keeps Git Bash on Windows from changing /data/db.
export MSYS_NO_PATHCONV=1
name=webshop-test-mongo

if [[ "${1:-}" == stop ]]; then
  docker rm --force "$name"
  exit
fi
docker run --detach --name "$name" --publish 127.0.0.1:27018:27017 --tmpfs /data/db mongo:8 --replSet rs0 --bind_ip_all >/dev/null
tries=0
until docker exec "$name" mongosh --quiet --eval 'db.version()' >/dev/null 2>&1; do
  if ((++tries == 100)); then
    docker logs --tail 20 "$name" >&2
    echo "MongoDB did not start. Remove it with: bash scripts/test-database.sh stop" >&2
    exit 1
  fi
  sleep 0.3
done
docker exec "$name" mongosh --quiet --eval \
  "rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] }); while (!db.hello().isWritablePrimary) sleep(50)"
echo "Ready. For the tests: export TEST_MONGODB_URI='mongodb://127.0.0.1:27018/?directConnection=true'"
