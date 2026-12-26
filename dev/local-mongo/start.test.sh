#!/bin/bash
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
test_dir=$(mktemp -d)
trap 'rm -rf "$test_dir"' EXIT

mkdir -p "$test_dir/bin" "$test_dir/home"
export HOME="$test_dir/home"
export PATH="$test_dir/bin:$PATH"
export MONGOD_LOG="$test_dir/mongod.log"
export MONGOSH_LOG="$test_dir/mongosh.log"

cat > "$test_dir/bin/mongod" <<'EOF'
#!/bin/bash
printf 'started\n' >> "$MONGOD_LOG"
if [[ "${MONGOD_EXIT:-0}" -ne 0 ]]; then
  echo 'simulated mongod start failure' >&2
fi
exit "${MONGOD_EXIT:-0}"
EOF

cat > "$test_dir/bin/mongosh" <<'EOF'
#!/bin/bash
if [[ "$*" == *'db.adminCommand({ ping: 1 })'* ]]; then
  [[ "${MONGO_READY:-0}" == '1' ]]
  exit
fi
if [[ "$*" == *'rs.status()'* ]]; then
  printf 'replica-set-checked\n' >> "$MONGOSH_LOG"
  exit 0
fi
echo 'unexpected mongosh invocation' >&2
exit 1
EOF
chmod +x "$test_dir/bin/mongod" "$test_dir/bin/mongosh"

run_start() {
  (cd "$script_dir" && ./start.sh)
}

export MONGO_READY=0
export MONGOD_EXIT=0
run_start

export MONGO_READY=1
export MONGOD_EXIT=1
run_start

if [[ $(grep -c '^started$' "$MONGOD_LOG") -ne 1 ]]; then
  echo 'second invocation attempted to start mongod again' >&2
  exit 1
fi
if [[ $(grep -c '^replica-set-checked$' "$MONGOSH_LOG") -ne 2 ]]; then
  echo 'second invocation did not check the replica set' >&2
  exit 1
fi

: > "$MONGOD_LOG"
: > "$MONGOSH_LOG"
export MONGO_READY=0
export MONGOD_EXIT=23
set +e
output=$(run_start 2>&1)
status=$?
set -e
if [[ $status -ne 23 || "$output" != *'simulated mongod start failure'* ]]; then
  echo 'mongod start failure was not preserved' >&2
  printf '%s\n' "$output" >&2
  exit 1
fi

printf 'start.sh tests passed\n'
