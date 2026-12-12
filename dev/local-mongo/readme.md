# Local MongoDB

The local MongoDB runs as a single-member replica set because the account service
requires transactions. The start script initializes it and waits for a primary.

## Network prerequisites

The supplied configuration binds MongoDB to host loopback only. Linux bridge
containers cannot reach that address. Before starting the services, identify the
IPv4 gateway of the Docker network used by the Compose project with
`docker network inspect <network>` (the `Gateway` under `IPAM.Config`). Keep the
loopback entries in `mongod.conf` and add only that gateway to `net.bindIp`.
Restrict TCP port 27017 with the host firewall to the intended development bridge;
do not expose MongoDB on the LAN. Ensure the network exists before starting the
services and that the containers use it.

Set a common endpoint for all Compose services, using the bridge gateway:

```bash
export LOCAL_MONGO_URL='mongodb://<bridge-gateway>:27017/?compressors=snappy&directConnection=true'
```

The direct connection is required because the replica set advertises localhost.
The default endpoint is `huly.local:27017`; it must resolve to an address that
containers can reach and that MongoDB is bound to. From a container on the same
network with `mongosh` installed, check the selected endpoint before starting the
application:

```bash
mongosh "$LOCAL_MONGO_URL" --quiet --eval 'db.adminCommand({ ping: 1 })'
```

## Back up and upgrade existing data

Stop application writers before taking a backup. Install MongoDB Database Tools
on the host, choose the URI of the existing standalone or Docker-hosted MongoDB
instance, and write the archive to a safe location outside its data directory:

```bash
mongodump --uri="$SOURCE_MONGO_URL" --archive="$HOME/mongo-before-replica.archive" --gzip
```

Verify the archive by restoring it to a separate disposable MongoDB instance
before proceeding. To restore it to the local replica set when required, stop
application services, start the replica set as below and run:

```bash
mongorestore --uri='mongodb://127.0.0.1:27017/?directConnection=true' \
  --archive="$HOME/mongo-before-replica.archive" --gzip --drop
```

`--drop` replaces the collections in the restore target. Confirm the target and
backup before running it. Keep the original data and backup until validation is
complete. After switching the MongoDB process to a replica set, the account
service starts its existing account migration automatically using `DB_URL` as
the old account source unless `OLD_ACCOUNTS_URL` is set. Back up that source as
well if it differs; check the account service logs and verify account operations
after the migration before removing the backup.

## Start and stop

From this directory, after completing the network and backup steps:

```bash
./start.sh
```

From the repository root, start the application using the same exported
`LOCAL_MONGO_URL`:

```bash
rush docker:local
```

Stop the application before stopping MongoDB with `./stop.sh` from this directory.
