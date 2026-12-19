#!/usr/bin/env bash
# وضعیت ربات (sources.json) را در ریپوی «داده» (پوشه‌ی DATA_DIR) commit می‌کند؛ اگه همزمان تغییری در ریپو بوده، ادغام می‌کند.
set -u
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "${DATA_DIR:-.}" || { echo "data dir not found"; exit 1; }
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
git config user.name "news-bot"
git config user.email "news-bot@users.noreply.github.com"
for f in sources.json filters.json; do [ -f "$f" ] && git add "$f"; done
if git diff --cached --quiet; then
  echo "no state changes"
  exit 0
fi
git commit -q -m "Update state"
for attempt in 1 2 3; do
  git fetch -q origin "$BRANCH"
  if git rebase "origin/$BRANCH" >/dev/null 2>&1; then
    if git push -q origin "HEAD:$BRANCH"; then echo "state saved"; exit 0; fi
  else
    git rebase --abort 2>/dev/null || true
    DATA_BRANCH="$BRANCH" python3 "$SCRIPT_DIR/merge_state.py"
    for f in sources.json filters.json; do [ -f "$f" ] && git add "$f"; done
    git commit -q -m "Update state (merged)" || true
    if git push -q origin "HEAD:$BRANCH"; then echo "state saved (merged)"; exit 0; fi
  fi
  sleep 3
done
echo "state save FAILED"
exit 1
