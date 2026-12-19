#!/usr/bin/env bash
# قبل از ارسال هر پستی چک می‌کنه که ربات می‌تونه وضعیت (پست‌های دیده‌شده) رو در ریپوی «داده» ذخیره کنه.
# اگه نتونه، اجرا همین‌جا متوقف می‌شه؛ چون بدون ذخیره‌ی وضعیت، هر اجرا همون پست‌ها رو دوباره می‌فرسته.
set -u
cd "${DATA_DIR:-.}" || { echo "ERROR: data directory not found (is the data repo checkout step configured?)"; exit 1; }
git config user.name "news-bot"
git config user.email "news-bot@users.noreply.github.com"
BR="_bot_push_check"
if git push -q origin "HEAD:refs/heads/$BR" 2>/tmp/push_err.txt; then
  git push -q origin --delete "$BR" || true
  echo "state can be saved"
  exit 0
fi
echo "ERROR: the bot cannot push to the data repository, so it would repost the same tweets on every run."
echo "Fix: the DATA_REPO_TOKEN secret must be a fine-grained token for the DATA repo with 'Contents: Read and write'."
echo "(also make sure the data repo's default branch has no protection rule that blocks pushes)"
echo "--- git error:"
sed -E 's#(https?://)[^/@ ]*@#\1***@#g' /tmp/push_err.txt
exit 1
