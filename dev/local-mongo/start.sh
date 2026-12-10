#!/bin/bash
set -e
mkdir -p ~/.mongo/data
mongod --config ./mongod.conf --dbpath ~/.mongo/data --directoryperdb --logpath ~/.mongo/mongod.log --fork --replSet rs0
for attempt in {1..60}; do
  if mongosh --quiet --eval '
    try { rs.status() } catch (e) {
      if (e.code === 94) rs.initiate({_id: "rs0", members: [{_id: 0, host: "localhost:27017"}]})
      else throw e
    }
    quit(db.hello().isWritablePrimary ? 0 : 1)
  ' > /dev/null 2>&1; then
    exit 0
  fi
  sleep 1
done
echo 'MongoDB replica set did not become primary' >&2
exit 1
