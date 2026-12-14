#!/bin/sh
# Pilot only. Runs the pinned Paperclip release in a throwaway node:24 container
# as an unprivileged user, against our Postgres, with telemetry off.
#   npm install --ignore-scripts paperclipai@2026.1207.0   (in $PC_DIR)
#   paperclipai onboard --yes --bind lan -d $PC_DIR/data, then apply hardened-config.json changes
# The docker socket mount is for the pilot's sandbox launcher only. In real use a
# narrow sandbox service replaces it (the socket is root-equivalent).
PC_DIR=${PC_DIR:-/tmp/pc}
docker rm -f pcsrv >/dev/null 2>&1
docker run -d --name pcsrv --user 1000:1000 --network host \
  -v "$PC_DIR":/pc -v "$PC_DIR/home":/home/node -e HOME=/home/node -w /pc \
  -e PAPERCLIP_TELEMETRY_DISABLED=1 -e DO_NOT_TRACK=1 -e PAPERCLIP_DISABLE_PLUGIN_AUTOBUILD=1 \
  -v /usr/bin/docker:/usr/bin/docker:ro -v /var/run/docker.sock:/var/run/docker.sock \
  node:24-bookworm node node_modules/paperclipai/dist/index.js run -d /pc/data --no-repair >/dev/null
for i in $(seq 1 60); do curl -sf 127.0.0.1:3100/api/health >/dev/null && echo up && exit 0; sleep 2; done
echo "Paperclip did not come up"; docker logs pcsrv 2>&1 | tail -20; exit 1
