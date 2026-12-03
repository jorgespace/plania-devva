#!/bin/sh
# PLA-I3-6: a fake claude for the motor's tests. It prints stream-json the way `claude -p --output-format stream-json`
# does; it never calls a model. FAKE_MODE picks the behaviour:
#   steady          FAKE_TURNS turns, then a result, exit 0
#   spawn-child     leaves a grandchild (sleep) and writes turns until stopped
#   ignore-signals  ignores SIGINT and SIGTERM, leaves a grandchild: only a kill of the tree ends it
#   echo-stdin      one turn per stdin line; result and exit 0 when stdin closes
mode="${FAKE_MODE:-steady}"
turns="${FAKE_TURNS:-3}"
delay="${FAKE_DELAY:-0.1}"

emit_turn() {
  line=$(printf '{"type":"assistant","message":{"id":"msg_%s","role":"assistant","content":[{"type":"text","text":"turn %s"},{"type":"tool_use","id":"tool_%s","name":"Bash","input":{"command":"echo hi"}}],"usage":{"input_tokens":100,"output_tokens":50,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}}' "$1" "$1" "$1")
  # stream-json repeats a message across events: the motor must count it once.
  printf '%s\n%s\n' "$line" "$line"
  printf '{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tool_%s","content":"hi"}]}}\n' "$1"
}

printf '{"type":"system","subtype":"init","session_id":"fake-session"}\n'
case "$mode" in
  steady)
    i=1
    while [ "$i" -le "$turns" ]; do
      emit_turn "$i"
      sleep "$delay"
      i=$((i + 1))
    done
    echo "a line on stderr" >&2
    printf '{"type":"result","subtype":"success","num_turns":%s,"is_error":false}\n' "$turns"
    exit 0
    ;;
  spawn-child)
    sleep 1000 &
    echo $! > "$FAKE_PID_FILE"
    i=1
    while :; do
      emit_turn "$i"
      sleep "$delay"
      i=$((i + 1))
    done
    ;;
  ignore-signals)
    trap '' INT TERM
    sleep 1000 &
    echo $! > "$FAKE_PID_FILE"
    while :; do sleep "$delay"; done
    ;;
  echo-stdin)
    i=1
    while IFS= read -r _line; do
      emit_turn "$i"
      i=$((i + 1))
    done
    printf '{"type":"result","subtype":"success","num_turns":%s,"is_error":false}\n' "$((i - 1))"
    exit 0
    ;;
esac
