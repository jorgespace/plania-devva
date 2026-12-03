#!/bin/sh
# PLA-I3-6: a fake docker client for the motor's tests. `run` records the container under <its dir>/docker/container-<name>
# and runs the command locally; `rm -f` removes the record. Every call goes to <its dir>/docker/calls.log, so a
# test can check that no value of the environment ever reached docker's command line.
# PLA-I3-7: the record holds the command's pid, so `stop <name>` can do what docker stop does: TERM to the container's
# main process. Like the real client, `run` then exits with 128 + the signal (143).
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
    # In the background (so its pid is known), with this process's stdin kept: an async command would get /dev/null.
    exec 3<&0
    "$@" <&3 3<&- &
    child=$!
    exec 3<&-
    echo "$child" > "$state/container-$name"
    wait "$child"
    code=$?
    rm -f "$state/container-$name"
    exit "$code"
    ;;
  stop)
    last=""
    for a in "$@"; do last="$a"; done
    [ -f "$state/container-$last" ] && kill -TERM "$(cat "$state/container-$last")"
    exit 0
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
