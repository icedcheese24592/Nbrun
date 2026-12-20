# پنل مدیریت ربات در چت تلگرام (Cloudflare Worker)

پنل قبلی (دکمه‌ها و منوها) را با یک Worker رایگان Cloudflare برمی‌گرداند. تلگرام پیام‌ها را مستقیم به Worker می‌فرستد، پس پنل **فوری** جواب می‌دهد. Worker منابع و فیلترها را با ویرایش `sources.txt` و `filters.txt` در ریپوی گیتهاب عوض می‌کند و ربات (GitHub Actions) از اجرای بعدی همان‌ها را اعمال می‌کند. دکمه‌ی «اجرای دستی» هم workflow را با GitHub API فعال می‌کند.

امکانات: افزودن/حذف/لیست منبع، تغییر ترتیب منابع (دکمه‌های ⬆️ و ⬇️)، افزودن/حذف/لیست فیلتر، افزودن/ویرایش/حذف/لیست واژه‌نامه (`glossary.txt`)، اجرای دستی، وضعیت (تعداد منابع و فیلترها و چند اجرای آخر با زمان و مدت).

## ۱. توکن گیتهاب
Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token:
- Repository access: **هر دو ریپو** (ریپوی داده‌ی خصوصی و ریپوی کد عمومی)
- Repository permissions: **Contents = Read and write** و **Actions = Read and write**
(می‌توانی توکن cron-job.org را ویرایش و Contents را هم به آن اضافه کنی، یا توکن جدید بسازی.)

## ۲. ساخت Worker
۱. dash.cloudflare.com > **Workers & Pages** > **Create** > **Create Worker** (یا Hello World) > یک اسم بده (مثلاً `news-bot-panel`) > **Deploy**.
۲. **Edit code** را بزن، کد پیش‌فرض را پاک کن و کل محتوای فایل `worker.js` را paste کن > **Deploy**.
۳. **Settings > Variables and Secrets** و اضافه کن:
   - Secret: `BOT_TOKEN` (توکن همین ربات)، `GH_TOKEN` (توکن مرحله‌ی ۱)، `WEBHOOK_SECRET` (یک رشته‌ی دلخواه فقط از حروف انگلیسی، عدد، `_` و `-`)
   - Variable: `ADMIN_ID` (آیدی عددی تو)، `GH_REPO` (ریپوی **داده‌ی خصوصی**، مثل `username/news-bot-data`)، `GH_WORKFLOW_REPO` (ریپوی **کد عمومی** که workflow ربات توشه، مثل `username/news-bot-code`)
   - اختیاری: `GH_BRANCH` (branch ریپوی داده؛ پیش‌فرض `main`)، `WORKFLOW_BRANCH` (branch ریپوی کد؛ پیش‌فرض `main`)، `WORKFLOW_FILE` (پیش‌فرض `run-bot.yml`)، `TIMEZONE` (مثل `Asia/Tehran`، پیش‌فرض UTC)
۴. دوباره **Deploy** کن و آدرس Worker را یادداشت کن (مثل `https://news-bot-panel.<sub>.workers.dev`).

## ۳. وصل کردن تلگرام به Worker
این آدرس را در مرورگر باز کن (سه مقدار را عوض کن):

`https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=<آدرس-Worker>&secret_token=<WEBHOOK_SECRET>&allowed_updates=["message","callback_query"]`

جواب باید `{"ok":true,...}` باشد. بعد به ربات `/start` بفرست؛ منوی پنل می‌آید.

## ۴. (اختیاری) جایگزین cron-job.org
در Worker: **Settings > Triggers > Cron Triggers > Add** و `*/10 * * * *` را بگذار. Worker هر ۱۰ دقیقه workflow را فعال می‌کند و دیگر به cron-job.org نیازی نیست.

## ترتیب منابع
دکمه‌ی «↕️ ترتیب منابع» فهرست را با ⬆️ و ⬇️ برای هر منبع نشان می‌دهد. ترتیب همان ترتیب خط‌های `sources.txt` است (خط‌های توضیح و خالی سر جایشان می‌مانند) و ربات منابع را از بالا به پایین بررسی و پست‌هایشان را به همین ترتیب ارسال می‌کند. هر کلیک یک commit کوچک روی `sources.txt` می‌سازد.

## نکته‌ها
- تغییرها (افزودن منبع و...) از **اجرای بعدی** ربات اعمال می‌شوند؛ برای فوری، «🔄 اجرای دستی» را بزن.
- اگر `sources.txt` یا `filters.txt` وجود نداشته باشند، Worker اولین بار آن‌ها را از `sources.json` و `filters.json` می‌سازد؛ پس منابع قبلی پاک نمی‌شوند. خط‌های توضیح (`#`) در فایل‌ها حفظ می‌شوند.
- با تنظیم webhook، ربات‌ای که با همین توکن به‌صورت polling روی جای دیگری (مثل Render) اجرا شود خطای `Conflict` می‌گیرد؛ آن سرویس را حذف یا متوقف کن.
- فقط `ADMIN_ID` به پنل دسترسی دارد و درخواست‌ها با `WEBHOOK_SECRET` تأیید می‌شوند.
- Worker رایگان تا ۱۰۰ هزار درخواست در روز می‌پذیرد که برای این کار بسیار بیشتر از لازم است.
