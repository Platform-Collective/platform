# Overview

A docker configuration to use local installation of mongo db.

## Migrate from docker volume based mongo

```bash
./dump-docker.sh # To dump all databases
./start.sh # to start a local mongodb on ~/.mongo/data folder
./import.sh # To import all stuff into local mongo database.
```

## Usage

```bash
./start.sh # Will start a local mongo database
./stop.sh # Will stop a local mongo dabase

rush docker:local # Will up all necessary containers and point them into local mongo database
```

The local MongoDB runs as a single-member replica set because the account service
requires transactions. The start script initializes it and waits for a primary.
Compose clients use a direct connection because the replica set advertises localhost.
Existing standalone data must be backed up before converting it to a replica set.

## Host MongoDB from Linux bridge containers

The bundled `mongod.conf` binds MongoDB to host loopback. A bridge container
has its own network namespace, so its `localhost` points to the container
itself. The container cannot reach a loopback-only MongoDB on the host.

On a Linux development host with Docker Engine, create or identify the private
Docker bridge network used by the clients. Find its IPv4 gateway on the host
with `docker network inspect <network>` (the `Gateway` under `IPAM.Config`).
Keep the existing loopback entries in `net.bindIp` and add that gateway address
before starting MongoDB with `./start.sh`. Restrict access to TCP port 27017
with the host firewall so only the intended development bridge can reach it.
Avoid binding to all interfaces or exposing the port on the LAN.

Set the MongoDB host in the client connection strings to the bridge gateway
and keep `directConnection=true` so clients use that address even though the
replica set advertises localhost. From a client container on the same bridge,
run the following with `mongosh` available, replacing `<bridge-gateway>` with
the address from the inspection. A successful ping returns `ok: 1`.

```bash
mongosh 'mongodb://<bridge-gateway>:27017/?directConnection=true&serverSelectionTimeoutMS=3000' \
  --quiet --eval 'db.adminCommand({ ping: 1 })'
```
