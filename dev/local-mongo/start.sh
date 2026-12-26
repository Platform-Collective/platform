#!/bin/bash
set -e
command -v mongosh > /dev/null || { echo 'mongosh is required' >&2; exit 1; }
mkdir -p ~/.mongo/data
if ! mongosh 'mongodb://127.0.0.1:27017/?directConnection=true&serverSelectionTimeoutMS=2000' --quiet --eval '
  quit(db.adminCommand({ ping: 1 }).ok ? 0 : 1)
' > /dev/null 2>&1; then
  mongod --config ./mongod.conf --dbpath ~/.mongo/data --directoryperdb --logpath ~/.mongo/mongod.log --fork --replSet rs0
fi
for _ in {1..60}; do
  if output=$(mongosh 'mongodb://127.0.0.1:27017/?directConnection=true&serverSelectionTimeoutMS=2000' --quiet --eval '
    try { rs.status() } catch (e) {
      if (e.code === 94) rs.initiate({_id: "rs0", members: [{_id: 0, host: "localhost:27017"}]})
      else throw e
    }
    quit(db.hello().isWritablePrimary ? 0 : 1)
  ' 2>&1); then
    exit 0
  fi
  sleep 1
done
echo "MongoDB replica set did not become primary: ${output}" >&2
exit 1
