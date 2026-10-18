#!/bin/sh
exec node "$(dirname "$0")/../packages/vodca/src/cli/main.ts" "$@"
