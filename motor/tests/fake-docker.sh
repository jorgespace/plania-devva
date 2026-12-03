#!/bin/sh
# PLA-I3-6: a fake docker client for the motor's tests. `run` records the container under <its dir>/docker/container-<name>
# and runs the command locally; `rm -f` removes the record. Every call goes to <its dir>/docker/calls.log, so a
# test can check that no value of the environment ever reached docker's command line.
state="$(dirname "$0")/docker"
echo "$*" >> "$state/calls.log"
cmd="$1"
shift
case "$cmd" in
  run)
    name=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --name) name="$2"; shift 2 ;;
        -e|-w|-v|--label|--network) shift 2 ;;
        --rm|-i|--init) shift ;;
        *) break ;;
      esac
    done
    shift # the image
    echo "running" > "$state/container-$name"
    "$@"
    code=$?
    rm -f "$state/container-$name"
    exit "$code"
    ;;
  rm)
    last=""
    for a in "$@"; do last="$a"; done
    rm -f "$state/container-$last"
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
