#!/bin/sh
# Launcher the Paperclip "process" adapter calls. The agent's work runs in a
# fresh, locked-down container: no network, read-only root, no capabilities,
# memory and pid limits, and no environment from the Paperclip server except
# an explicit allowlist. When Paperclip cancels the run (budget stop, emergency
# stop, timeout) this script gets SIGTERM and stops the container with a
# 10-second grace period, then it is killed.
NAME="agent-run-$PAPERCLIP_RUN_ID"
stop_container() {
  echo "launcher: stop requested, giving the sandbox 10s to save state"
  docker stop -t 10 "$NAME" >/dev/null 2>&1
  exit 143
}
trap stop_container TERM INT HUP
docker run -d --rm --name "$NAME" --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 256m --pids-limit 64 \
  -e RUN_ID="$PAPERCLIP_RUN_ID" -e SLEEP_SECS="${SLEEP_SECS:-20}" alpine:3.22 \
  sh -c 'trap "echo sandbox: saving state; exit 0" TERM; echo "sandbox: run $RUN_ID starting"; echo "sandbox env names: $(env | cut -d= -f1 | sort | tr "\n" " ")"; i=0; while [ $i -lt $SLEEP_SECS ]; do i=$((i+1)); sleep 1; done; echo "sandbox: done"' >/dev/null || exit 1
docker logs -f "$NAME" &
LOGS=$!
# Wait in a loop so the TERM trap can run promptly.
while docker inspect "$NAME" >/dev/null 2>&1; do sleep 1; done
wait $LOGS 2>/dev/null
exit 0
