"""اجرای یک‌باره‌ی ربات (برای GitHub Actions): فهرست‌ها رو همگام می‌کنه، فیدها رو چک می‌کنه،
ترجمه و ارسال می‌کنه، خلاصه‌ی اجرا رو می‌نویسه و خارج می‌شه."""
import asyncio
import hashlib
import json
import os
import re
import sys

from telegram import Bot

import config
import feed
import lists_sync
import poster
import textutils


# ---------------------------------------------------------------- لاگ کم‌حرف
# وقتی ریپوی کد عمومیه، لاگ‌های Actions برای همه قابل دیدنه. با QUIET_LOGS=1 نام و یوزرنیم منابع (و هر @یوزرنیم دیگه)
# از همه‌ی خروجی‌ها (لاگ، خطاها و Summary) حذف می‌شه و به یه برچسب کوتاه مثل src-3fa2 تبدیل می‌شه.
QUIET = os.getenv("QUIET_LOGS", "").strip().lower() in ("1", "true", "yes", "on")
_scrub_re = None
_scrub_map = {}


def _tag(username: str) -> str:
    return "src-" + hashlib.sha1(username.lower().encode("utf-8")).hexdigest()[:4]


def _collect_terms() -> dict:
    """نام‌ها و یوزرنیم‌های منابع را از sources.txt و sources.json (پیش از همگام‌سازی) جمع می‌کند."""
    terms = {}
    txt = config.DATA_DIR / "sources.txt"
    if txt.exists():
        for raw in txt.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            name, _, user = line.partition("=") if "=" in line else (line, "", line)
            user = user.strip().lstrip("@")
            if user:
                for term in (name.strip(), user):
                    terms[term.lower()] = _tag(user)
    js = config.DATA_DIR / "sources.json"
    if js.exists():
        try:
            for name, info in json.loads(js.read_text(encoding="utf-8")).items():
                user = str(info.get("username", "")).lstrip("@")
                if user:
                    for term in (name, user):
                        terms[term.lower()] = _tag(user)
        except (ValueError, AttributeError):
            pass
    return {t: tag for t, tag in terms.items() if len(t) >= 2}


def scrub(text: str) -> str:
    if not QUIET or not text:
        return text
    if _scrub_re is not None:
        text = _scrub_re.sub(lambda m: _scrub_map.get(m.group(0).lower(), "src"), text)
    text = re.sub(r"(\bq=)[^&\s'\"]+", r"\1***", text)        # متن توییت داخل آدرس خطاها (پارامتر q)
    text = re.sub(r"(/auto/fa/)[^\s'\"]+", r"\1***", text)       # متن توییت داخل مسیر آدرس Lingva
    text = re.sub(r"(?:%[0-9A-Fa-f]{2}[^\s'\"%&]{0,20}){3,}", "***", text)   # هر رشته‌ی طولانیِ درصدی‌شده (متن توییت)
    text = re.sub(r"@(?!src-)[A-Za-z0-9_]{2,}", "@***", text)     # هر @یوزرنیم دیگه (برچسب‌های src- حفظ می‌شن)
    return text


class _ScrubStream:
    def __init__(self, stream):
        self._stream = stream

    def write(self, data):
        return self._stream.write(scrub(data))

    def flush(self):
        return self._stream.flush()

    def __getattr__(self, name):
        return getattr(self._stream, name)


def install_scrubber():
    global _scrub_re, _scrub_map
    _scrub_map = _collect_terms()
    if _scrub_map:
        terms = sorted(_scrub_map, key=len, reverse=True)
        _scrub_re = re.compile(r"(?<![\w])(?:" + "|".join(re.escape(t) for t in terms) + r")(?![\w])", re.I)
    sys.stdout = _ScrubStream(sys.stdout)
    sys.stderr = _ScrubStream(sys.stderr)


def write_summary(posted: int, sync_notes: list):
    """خلاصه‌ی اجرا برای صفحه‌ی Actions (با گوشی راحت خونده می‌شه)."""
    path = os.getenv("GITHUB_STEP_SUMMARY")
    if not path:
        return
    out = ["## نتیجه‌ی اجرا", f"- پست ارسال‌شده: **{posted}**"]
    out += [f"- {n}" for n in sync_notes]
    errors = poster.STATS["errors"]
    if errors:
        out += ["", f"### ⚠️ منابع دارای خطا ({len(errors)})"]
        out += [f"- **{name}**: {err[:200]}" for name, err in list(errors.items())[:30]]
    skipped = poster.STATS["skipped"]
    if skipped:
        out += ["", "### ℹ️ پست‌های ردشده"]
        out += [f"- **{name}**: {note[:150]}" for name, note in list(skipped.items())[:30]]
    out += ["", "### 🌐 مترجم‌ها"] + textutils.translator_status()
    backoff = feed.feed_backoff_status()
    if backoff:
        out += ["", "### ⏸ rsshub"] + backoff
    try:
        with open(path, "a", encoding="utf-8") as f:
            f.write(scrub("\n".join(out)) + "\n")
    except OSError as e:
        print(f"خلاصه نوشته نشد: {e}")


async def main() -> int:
    missing = [n for n, v in (("BOT_TOKEN", config.BOT_TOKEN), ("CHANNEL_ID", config.CHANNEL_ID)) if not v]
    if not config.RSS_INSTANCES:
        missing.append("RSSHUB_URL")
    if missing:
        print("❌ این تنظیمات خالی هستن: " + ", ".join(missing))
        return 1

    if QUIET:
        install_scrubber()

    sync_notes = lists_sync.sync_all()
    for note in sync_notes:
        print(note)

    print(f"instanceها: {config.RSS_INSTANCES} | route: {config.FEED_ROUTE} | مترجم‌ها: {config.TRANSLATE_PROVIDERS}")
    async with Bot(config.BOT_TOKEN) as bot:
        posted = await poster.check_and_post(bot)

    print(f"\n✅ اجرا تمام شد. پست ارسال‌شده: {posted}")
    for name, err in poster.STATS["errors"].items():
        print(f"⚠️ {name}: {err[:200]}")
    for name, note in poster.STATS["skipped"].items():
        print(f"ℹ️ {name}: {note[:150]}")
    write_summary(posted, sync_notes)
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
