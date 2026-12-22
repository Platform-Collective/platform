# Local MongoDB

The local MongoDB runs as a single-member replica set because the account service
requires transactions. The start script initializes it and waits for a primary.

## Network prerequisites

The supplied configuration binds MongoDB to host loopback only. Linux bridge
containers cannot reach that address. The application uses the Compose project
name `dev`, so its default network is `dev_default`. If Compose has not already
created that network, run `docker compose -p dev up --no-start` from
`dev/local-mongo` to prepare it without starting the services. Read the IPv4
gateway of the Compose-managed network:

```bash
MONGO_BRIDGE_GATEWAY="$(docker network inspect dev_default --format '{{(index .IPAM.Config 0).Gateway}}')"
```

Keep the loopback entries in `mongod.conf` and add only the resulting gateway to
`net.bindIp`:

```yaml
net:
  bindIp: 127.0.0.1, ::1, <bridge-gateway>
```

Restrict TCP port 27017 with the host firewall to `dev_default`; do not expose
MongoDB on the LAN. Set one common endpoint for all Compose services and keep it
exported when starting the application:

```bash
export LOCAL_MONGO_URL="mongodb://${MONGO_BRIDGE_GATEWAY}:27017/?compressors=snappy&directConnection=true"
```

The direct connection is required because the replica set advertises localhost.
The default endpoint is `huly.local:27017`; use it only if that name resolves to
an address on `dev_default` that containers can reach and MongoDB is bound to.

## Back up and upgrade existing data

Stop application writers before taking a backup. Install MongoDB Database Tools
on the host and set `SOURCE_MONGO_URL` to the reachable URI of the existing
standalone MongoDB. For a Docker-hosted source, use its published host port or
run the database tools in a container on the source network. Write the archive
outside the source data directory:

```bash
export SOURCE_MONGO_URL='mongodb://127.0.0.1:27017/?directConnection=true'
mongodump --uri="$SOURCE_MONGO_URL" --archive="$HOME/mongo-before-replica.archive" --gzip
```

Keep the original data and backup until validation is complete. For an in-place
upgrade of the host installation, stop the standalone `mongod` after the backup
and restart the same `~/.mongo/data` directory with `./start.sh` as described
below. Enabling the replica set preserves its existing databases; do not restore
over them.

For a separate Docker-hosted source, restore the archive into the new local
replica set after starting it and before starting the application:

```bash
mongorestore --uri='mongodb://127.0.0.1:27017/?directConnection=true' \
  --archive="$HOME/mongo-before-replica.archive" --gzip --drop
```

`--drop` replaces collections in the restore target. Confirm that the target is
the intended local replica set before running it. To validate the backup without
touching the upgrade target, restore it to a separate disposable MongoDB instance
with the same command and a different `--uri`.

The account service automatically runs its existing account migration at startup
when `DB_URL` is a MongoDB URI and `PROCEED_V7_MONGO=true`. Compose defaults both
`DB_URL` and `OLD_ACCOUNTS_URL` to `LOCAL_MONGO_URL`, which covers an in-place
upgrade or a backup already restored into the replica set.

If the old accounts remain in a different MongoDB, keep that source available and
export its container-reachable URI before starting the application:

```bash
export OLD_ACCOUNTS_URL='mongodb://<old-account-host>:27017/?directConnection=true'
```

For an old MongoDB container, attach it to the application network and use its
container name, for example:

```bash
docker network connect dev_default <old-mongo-container>
export OLD_ACCOUNTS_URL='mongodb://<old-mongo-container>:27017/?directConnection=true'
```

Back up a separate account source as well. After startup, run
`docker compose -p dev -f dev/local-mongo/docker-compose.yaml logs account`
from the repository root and look for `Migrations verified/done`. Verify
sign-in and an account operation before removing the old source or backups.

## Start, verify, and stop

From `dev/local-mongo`, after completing the network and backup steps:

```bash
./start.sh
```

Check the selected endpoint from a container on the same network. A successful
ping returns `ok: 1`:

```bash
docker run --rm --network dev_default mongo:7-jammy \
  mongosh "$LOCAL_MONGO_URL" --quiet --eval 'db.adminCommand({ ping: 1 })'
```

From the repository root, start the application using the same exported
`LOCAL_MONGO_URL` and, when needed, `OLD_ACCOUNTS_URL`:

```bash
rush docker:local
```

Stop the application before stopping MongoDB with `./stop.sh` from this directory.
