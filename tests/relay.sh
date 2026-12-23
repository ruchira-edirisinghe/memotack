#!/bin/sh
# Starts two empty copies of the server in Cloudflare's local runtime, runs the tests, and checks that nothing readable was stored.
cd "$(dirname "$0")/../relay" || exit 1
W=node_modules/wrangler/bin/wrangler.js; D=$(mktemp -d)
for n in 1 2; do CI=1 WRANGLER_SEND_METRICS=false node $W dev --port 879$n --inspector-port 929$n --persist-to "$D/$n" >"$D/$n.log" 2>&1 & eval P$n=$!; done
trap 'kill $P1 $P2 2>/dev/null' EXIT
for n in 1 2; do i=0; until curl -sf -o /dev/null http://127.0.0.1:879$n/; do i=$((i+1)); [ $i -gt 120 ] && { cat "$D/$n.log"; exit 1; }; sleep .5; done; done
cd .. && RELAY_URL=http://127.0.0.1:8791 RELAY_URL2=http://127.0.0.1:8792 cargo test -j 3 -p memotack-core --test relay -- --nocapture; R=$?
grep -iE "error|exception" "$D"/?.log | head
echo "readable text in server storage: $(cat $(find "$D/1" -type f) | grep -acE 'Secret words|after removal|Phone A|live 1')"
exit $R
