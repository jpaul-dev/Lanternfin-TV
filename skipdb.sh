#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec node home-server/skipdb.mjs "${1:---update}"
