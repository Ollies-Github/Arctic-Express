#!/bin/zsh
set -eu
cd -- "${0:A:h}"
url=http://127.0.0.1:8731/
if curl -fsS --max-time 2 "${url}volume.json" 2>/dev/null | /usr/bin/grep -q '"sub-03286"'; then
  open "$url"
  exit
fi
python3 server.py &
atlas_pid=$!
trap 'kill "$atlas_pid" 2>/dev/null || true' EXIT
for attempt in {1..30}; do
  kill -0 "$atlas_pid" 2>/dev/null || exit 1
  if curl -fsS --max-time 1 "${url}volume.json" >/dev/null 2>&1; then
    open "$url"
    wait "$atlas_pid"
    exit
  fi
  sleep 0.2
done
print -u2 'Dataset Atlas did not start on port 8731.'
exit 1
