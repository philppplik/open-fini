#!/usr/bin/env bash
# Pictures of the mock-ups, one browser at a time: CHROME_PATH=… ./shoot.sh <output folder> [name …]
# Needs a static server on the repository root:  node scripts/serve.mjs --root . --port 4391
out="$1"; shift; here=$(cd "$(dirname "$0")" && pwd)
names=("$@"); [ ${#names[@]} = 0 ] && names=(pixel pixel-animation layout layout-plates scene world sound convert pixel-390 pixel-list-390)
free() { powershell.exe -NoProfile -c "[int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)" | tr -d "\r"; }
for n in "${names[@]}"; do for th in dark light; do
  size=1320,840; m=$n; case $n in *-390) size=390,844; m=${n%-390};; esac
  tries=0; while [ "$(free)" -lt 3072 ]; do tries=$((tries+1)); [ $tries -gt 240 ] && { echo "less than 3 GB free, stopped at $n-$th"; exit 3; }; sleep 15; done
  "$CHROME_PATH" --no-sandbox --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=$size --virtual-time-budget=4000 --screenshot="$out/$n-$th.png" "http://localhost:4391/docs/concepts/export-mockups/index.html?m=$m&theme=$th" >/dev/null 2>&1
done; done
