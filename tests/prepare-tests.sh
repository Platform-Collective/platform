#!/usr/bin/env bash

docker compose -p sanity kill
docker compose -p sanity down --volumes
docker compose -f docker-compose.yaml -p sanity up elastic mongodb cockroach postgres redpanda -d --force-recreate --renew-anon-volumes
docker_exit=$?
if [ ${docker_exit} -eq 0 ]; then
    echo "Container started successfully"
else
    echo "Container started with errors"
    exit ${docker_exit}
fi

# Rush tests connect from the host and need the replica set to have a primary.
if ! docker compose -f docker-compose.yaml -p sanity up --wait --wait-timeout 120 --no-deps mongodb; then
    echo "MongoDB did not reach primary readiness" >&2
    exit 1
fi

./wait-elastic.sh 9201
