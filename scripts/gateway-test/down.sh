#!/usr/bin/env bash
# Stop the local RD Gateway test rig. Pass --purge to also delete the test cert and the desktop image.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

# Docker runs on OrbStack, never Docker Desktop, when this machine has the orbstack context.
if docker context ls --format '{{.Name}}' 2>/dev/null | grep -qx orbstack; then export DOCKER_CONTEXT=orbstack; fi

if [ "${1:-}" = "--purge" ]; then
  docker compose down --remove-orphans --rmi local
  rm -rf "$DIR/certs"
else
  docker compose down --remove-orphans
fi
