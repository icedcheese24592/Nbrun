// پنل مدیریت ربات در چت تلگرام (Cloudflare Worker، رایگان و بدون کارت).
// تلگرام پیام‌ها را مستقیم به این Worker می‌فرسته (webhook)، پس پنل فوری جواب می‌ده.
// Worker منابع و فیلترها رو با ویرایش sources.txt و filters.txt در ریپوی گیتهاب عوض می‌کنه
// و با GitHub API ربات رو اجرا (workflow_dispatch) می‌کنه. تغییرها از اجرای بعدی ربات اعمال می‌شن.
//
// متغیرها (Settings > Variables and Secrets):
//   BOT_TOKEN (secret)      توکن همین ربات تلگرام
//   WEBHOOK_SECRET (secret) یه رشته‌ی تصادفی (حروف انگلیسی، عدد، _ و -)
//   GH_TOKEN (secret)       توکن fine-grained گیتهاب با دسترسی Contents و Actions (Read and write)
//   ADMIN_ID                آیدی عددی ادمین
//   GH_REPO                 ریپوی «داده» (خصوصی)؛ فایل‌های sources.txt و ... اینجا ویرایش می‌شن. مثل owner/data-repo
//   GH_BRANCH               اختیاری، branch ریپوی داده؛ پیش‌فرض main
//   GH_WORKFLOW_REPO        ریپوی «کد» (عمومی) که workflow ربات توش هست؛ اگه خالی باشه همان GH_REPO
//   WORKFLOW_BRANCH         اختیاری، branch ریپوی کد؛ پیش‌فرض main
//   WORKFLOW_FILE           اختیاری، پیش‌فرض run-bot.yml
//   (توکن GH_TOKEN باید به هر دو ریپو دسترسی داشته باشه: Contents و Actions با Read and write)
//   TIMEZONE                اختیاری، مثل Asia/Tehran (پیش‌فرض UTC)

const ADD_PROMPT = "➕ منبع جدید را به شکل «نام = یوزرنیم» بنویس.\nمثال: Fox News = FoxNews";
const FILTER_PROMPT = "🚫 کلمه یا عبارتی که باید از متن پست‌ها حذف شود را بنویس:";
const GLOSSARY_PROMPT =
  "📖 واژه‌ی جدید را به شکل «کلمه = ترجمه» بنویس.\nمثال: عاجل = فوری\n" +
  "(اختیاری: معادل‌های غلطی که باید با ترجمه‌ی دلخواه جایگزین شوند را بعد از | بنویس؛ مثل: عاجل = فوری | تازه | خبر داغ)";

const MAIN_MENU = {
  inline_keyboard: [
    [{ text: "➕ افزودن منبع", callback_data: "add" }],
    [{ text: "📋 لیست منابع", callback_data: "list" }],
    [{ text: "🗑 حذف منبع", callback_data: "remove" }],
    [{ text: "↕️ ترتیب منابع", callback_data: "ord:0" }],
    [{ text: "🚫 فیلتر کلمات", callback_data: "filters" }],
    [{ text: "📖 واژه‌نامه", callback_data: "glossary" }],
    [{ text: "🔄 اجرای دستی", callback_data: "run" }],
    [{ text: "📊 وضعیت", callback_data: "status" }],
  ],
};
const FILTERS_MENU = {
  inline_keyboard: [
    [{ text: "➕ افزودن کلمه", callback_data: "f_add" }],
    [{ text: "📋 لیست فیلترها", callback_data: "f_list" }],
    [{ text: "🗑 حذف کلمه", callback_data: "f_remove" }],
    [{ text: "🔙 بازگشت", callback_data: "menu" }],
  ],
};
const GLOSSARY_MENU = {
  inline_keyboard: [
    [{ text: "➕ افزودن واژه", callback_data: "g_add" }],
    [{ text: "📋 لیست واژه‌نامه", callback_data: "g_list" }],
    [{ text: "🗑 حذف واژه", callback_data: "g_remove" }],
    [{ text: "🔙 بازگشت", callback_data: "menu" }],
  ],
};
const BACK = { inline_keyboard: [[{ text: "🔙 بازگشت", callback_data: "menu" }]] };

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") return new Response("panel ok");
    if (env.WEBHOOK_SECRET && request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("bad request", { status: 400 });
    }
    ctx.waitUntil(handle(update, env)); // سریع 200 می‌دیم تا تلگرام دوباره نفرسته
    return new Response("ok");
  },

  // (اختیاری) جایگزین cron-job.org: Cron Trigger رایگان کلودفلر
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dispatch(env));
  },
};

// ---------------------------------------------------------------- Telegram
async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok && !String(data.description || "").includes("message is not modified")) {
    console.log("telegram error", method, JSON.stringify(data));
  }
  return data;
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const send = (env, chat, text, markup) =>
  tg(env, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", reply_markup: markup, disable_web_page_preview: true });
const edit = (env, q, text, markup) =>
  tg(env, "editMessageText", {
    chat_id: q.message.chat.id, message_id: q.message.message_id, text, parse_mode: "HTML",
    reply_markup: markup, disable_web_page_preview: true,
  });
const isAdmin = (env, from) => from && String(from.id) === String(env.ADMIN_ID);

// ---------------------------------------------------------------- GitHub
function gh(env, path, opts = {}, repo = env.GH_REPO) {
  return fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "news-bot-panel",
      "Content-Type": "application/json",
    },
  });
}
const branch = (env) => env.GH_BRANCH || "main";
const workflowRepo = (env) => env.GH_WORKFLOW_REPO || env.GH_REPO;
const workflowBranch = (env) => env.WORKFLOW_BRANCH || "main";
const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0)));
function b64encode(text) {
  let bin = "";
  new TextEncoder().encode(text).forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

async function readFile(env, name) {
  const res = await gh(env, `/contents/${name}?ref=${branch(env)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${res.status} هنگام خواندن ${name}`);
  const j = await res.json();
  return { text: b64decode(j.content || ""), sha: j.sha };
}
async function writeFile(env, name, text, sha, message) {
  const body = { message, content: b64encode(text), branch: branch(env) };
  if (sha) body.sha = sha;
  const res = await gh(env, `/contents/${name}`, { method: "PUT", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`GitHub ${res.status} هنگام نوشتن ${name}: ${(await res.text()).slice(0, 120)}`);
}

// فایل را می‌خواند؛ اگه نبود، از JSON موجود می‌سازد (وگرنه اولین تغییر، بقیه‌ی منابع را پاک می‌کرد)
async function loadList(env, kind) {
  const txtName = { sources: "sources.txt", filters: "filters.txt", glossary: "glossary.txt" }[kind];
  const file = await readFile(env, txtName);
  if (file) return { name: txtName, text: file.text, sha: file.sha };
  const hint = { sources: " هر خط: نام = یوزرنیم", filters: " هر خط یک کلمه یا عبارت", glossary: " هر خط: کلمه = ترجمه | معادل غلط (اختیاری)" }[kind];
  const lines = [`# این فایل از پنل تلگرام ساخته شد.${hint}`];
  if (kind === "glossary") return { name: txtName, text: lines.join("\n") + "\n", sha: null };
  const json = await readFile(env, kind === "sources" ? "sources.json" : "filters.json");
  if (json) {
    try {
      const data = JSON.parse(json.text);
      if (kind === "sources") for (const [n, info] of Object.entries(data)) lines.push(`${n} = ${info.username}`);
      else for (const w of data) lines.push(String(w));
    } catch {}
  }
  return { name: txtName, text: lines.join("\n") + "\n", sha: null };
}

function parseSources(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    let name, user;
    if (line.includes("=")) [name, user] = [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)];
    else name = user = line;
    name = name.trim();
    user = user.trim().replace(/^@/, "");
    if (!user || /\s/.test(user)) continue;
    out.push({ name: name || user, username: user });
  }
  return out;
}
function parseFilters(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !line.startsWith("#") && !out.includes(line)) out.push(line);
  }
  return out;
}
function parseGlossaryLine(raw) {
  const line = raw.trim();
  if (!line || line.startsWith("#") || !line.includes("=")) return null;
  const i = line.indexOf("=");
  const src = line.slice(0, i).trim();
  const parts = line.slice(i + 1).split("|").map((p) => p.trim());
  const dst = parts[0];
  if (!src || !dst) return null;
  return { src, dst, alts: parts.slice(1).filter(Boolean) };
}
function parseGlossary(text) {
  return text.split(/\r?\n/).map(parseGlossaryLine).filter(Boolean);
}
const hash = (s) => {
  let h = 5381;
  for (const ch of s) h = ((h << 5) + h + ch.codePointAt(0)) >>> 0;
  return h.toString(36);
};

async function dispatch(env) {
  const res = await gh(
    env,
    `/actions/workflows/${env.WORKFLOW_FILE || "run-bot.yml"}/dispatches`,
    { method: "POST", body: JSON.stringify({ ref: workflowBranch(env) }) },
    workflowRepo(env),
  );
  return res.status === 204 ? null : `GitHub ${res.status}: ${(await res.text()).slice(0, 150)}`;
}

// ---------------------------------------------------------------- handlers
async function handle(u, env) {
  const chat = u.message?.chat.id ?? u.callback_query?.message?.chat.id;
  try {
    if (u.callback_query) return await onCallback(u.callback_query, env);
    if (u.message) return await onMessage(u.message, env);
  } catch (e) {
    console.log("handler error", e && e.stack ? e.stack : e);
    const from = u.message?.from ?? u.callback_query?.from;
    if (chat && isAdmin(env, from)) await send(env, chat, `❌ خطا: ${esc(e.message || e)}`, MAIN_MENU);
  }
}

async function onMessage(m, env) {
  const text = (m.text || "").trim();
  if (!isAdmin(env, m.from)) {
    if (text.startsWith("/start")) await send(env, m.chat.id, "شما دسترسی ندارید.");
    return;
  }
  const prompt = m.reply_to_message?.text || "";
  if (prompt.startsWith("➕ منبع جدید") && text && !text.startsWith("/")) return addSource(env, m.chat.id, text);
  if (prompt.startsWith("🚫 کلمه یا عبارتی") && text && !text.startsWith("/")) return addFilter(env, m.chat.id, text);
  if (prompt.startsWith("📖 واژه‌ی جدید") && text && !text.startsWith("/")) return addGlossary(env, m.chat.id, text);
  await send(env, m.chat.id, "🎛 پنل مدیریت منابع", MAIN_MENU);
}

async function addSource(env, chat, text) {
  let name, user;
  if (text.includes("=")) [name, user] = [text.slice(0, text.indexOf("=")), text.slice(text.indexOf("=") + 1)];
  else name = user = text;
  name = name.trim().replace(/\s+/g, " ");
  user = user.trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(user)) {
    return send(env, chat, "❌ یوزرنیم نامعتبره (فقط حروف انگلیسی، عدد و _ تا ۱۵ حرف). دوباره امتحان کن.", MAIN_MENU);
  }
  name = name || user;
  const list = await loadList(env, "sources");
  const existing = parseSources(list.text);
  if (existing.some((s) => s.username.toLowerCase() === user.toLowerCase())) {
    return send(env, chat, `ℹ️ @${esc(user)} از قبل در لیسته.`, MAIN_MENU);
  }
  const base = list.text.endsWith("\n") ? list.text : list.text + "\n";
  await writeFile(env, list.name, `${base}${name} = ${user}\n`, list.sha, `panel: add source ${user}`);
  await send(env, chat, `✅ منبع «${esc(name)}» (@${esc(user)}) اضافه شد.\nاز اجرای بعدی ربات اعمال می‌شه (یا «🔄 اجرای دستی» بزن).`, MAIN_MENU);
}

async function addFilter(env, chat, word) {
  word = word.trim();
  if (word.includes("\n") || word.startsWith("#")) return send(env, chat, "❌ کلمه نامعتبره.", FILTERS_MENU);
  const list = await loadList(env, "filters");
  if (parseFilters(list.text).includes(word)) return send(env, chat, "ℹ️ این کلمه از قبل اضافه شده.", FILTERS_MENU);
  const base = list.text.endsWith("\n") ? list.text : list.text + "\n";
  await writeFile(env, list.name, `${base}${word}\n`, list.sha, "panel: add filter");
  await send(env, chat, `✅ کلمه «${esc(word)}» به فیلترها اضافه شد.`, FILTERS_MENU);
}

async function addGlossary(env, chat, text) {
  const entry = parseGlossaryLine(text.replace(/\n+/g, " "));
  if (!entry) {
    return send(env, chat, "❌ فرمت نامعتبره. به شکل «کلمه = ترجمه» بنویس؛ مثل: عاجل = فوری", GLOSSARY_MENU);
  }
  const list = await loadList(env, "glossary");
  const newLine = `${entry.src} = ${[entry.dst, ...entry.alts].join(" | ")}`;
  let replaced = false;
  const lines = list.text.split(/\r?\n/).map((l) => {
    const p = parseGlossaryLine(l);
    if (p && p.src.toLowerCase() === entry.src.toLowerCase()) {
      replaced = true;
      return newLine;
    }
    return l;
  });
  const body = replaced ? lines.join("\n") : (list.text.endsWith("\n") ? list.text : list.text + "\n") + newLine + "\n";
  await writeFile(env, list.name, body.replace(/\n*$/, "\n"), list.sha, "panel: glossary");
  const extra = entry.alts.length ? `\nجایگزین‌شونده‌ها: ${esc(entry.alts.join("، "))}` : "";
  await send(env, chat, `✅ ${replaced ? "به‌روزرسانی شد" : "اضافه شد"}: «${esc(entry.src)}» ← «${esc(entry.dst)}»${extra}\nاز اجرای بعدی ربات اعمال می‌شه.`, GLOSSARY_MENU);
}

// پیام تلگرام حداکثر ۴۰۹۶ نویسه است؛ فهرست‌های بلند را کوتاه می‌کنیم
function fitLines(header, lines, limit = 3500) {
  let text = header;
  let used = 0;
  for (const l of lines) {
    if ((text + l + "\n").length > limit) break;
    text += l + "\n";
    used++;
  }
  if (used < lines.length) text += `\n… و ${lines.length - used} مورد دیگر (برای دیدن همه، فایل را در گیتهاب باز کن)`;
  return text;
}

const ORDER_PAGE = 30;

async function showOrder(env, q, page) {
  const sources = parseSources((await loadList(env, "sources")).text);
  if (!sources.length) return edit(env, q, "منبعی وجود ندارد.", MAIN_MENU);
  const pages = Math.ceil(sources.length / ORDER_PAGE);
  page = Math.min(Math.max(page, 0), pages - 1);
  const rows = [];
  for (let i = page * ORDER_PAGE; i < Math.min(sources.length, (page + 1) * ORDER_PAGE); i++) {
    const u = sources[i].username;
    rows.push([
      i === 0 ? { text: "·", callback_data: "noop" } : { text: "⬆️", callback_data: `mv:${u}:u:${page}` },
      { text: `${i + 1}. ${sources[i].name}`.slice(0, 40), callback_data: "noop" },
      i === sources.length - 1 ? { text: "·", callback_data: "noop" } : { text: "⬇️", callback_data: `mv:${u}:d:${page}` },
    ]);
  }
  if (pages > 1) {
    rows.push([
      { text: "◀️", callback_data: `ord:${Math.max(page - 1, 0)}` },
      { text: `${page + 1}/${pages}`, callback_data: "noop" },
      { text: "▶️", callback_data: `ord:${Math.min(page + 1, pages - 1)}` },
    ]);
  }
  rows.push([{ text: "🔙 بازگشت", callback_data: "menu" }]);
  return edit(env, q, "↕️ ترتیب منابع\nبا ⬆️ و ⬇️ جابه‌جا کن. بررسی و ارسال منابع از بالا به پایین انجام می‌شود؛ از اجرای بعدی ربات اعمال می‌شود.", { inline_keyboard: rows });
}

// دو منبع مجاور را جابه‌جا می‌کند (خط‌های توضیح و خالی سر جاشون می‌مونن)؛ در تعارض نوشتن یک‌بار دوباره تلاش می‌کند
async function moveSource(env, user, dir) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const list = await loadList(env, "sources");
    const lines = list.text.split(/\r?\n/);
    const idx = [];
    lines.forEach((l, i) => {
      const t = l.trim();
      if (t && !t.startsWith("#") && parseSources(t)[0]) idx.push(i);
    });
    const k = idx.findIndex((i) => parseSources(lines[i].trim())[0].username.toLowerCase() === user.toLowerCase());
    if (k < 0) return { notFound: true };
    const j = dir === "u" ? k - 1 : k + 1;
    if (j < 0 || j >= idx.length) return { index: k, moved: false };
    [lines[idx[k]], lines[idx[j]]] = [lines[idx[j]], lines[idx[k]]];
    try {
      await writeFile(env, list.name, lines.join("\n").replace(/\n*$/, "\n"), list.sha, `panel: move ${user}`);
      return { index: j, moved: true };
    } catch (e) {
      if (attempt === 1) throw e;
    }
  }
}

async function onCallback(q, env) {
  await tg(env, "answerCallbackQuery", { callback_query_id: q.id });
  if (!isAdmin(env, q.from)) return;
  const data = q.data || "";
  const chat = q.message.chat.id;

  if (data === "menu") return edit(env, q, "🎛 پنل مدیریت منابع", MAIN_MENU);
  if (data === "noop") return;
  if (data.startsWith("ord:")) return showOrder(env, q, Number(data.slice(4)) || 0);
  if (data.startsWith("mv:")) {
    const [, user, dir, page] = data.split(":");
    const res = await moveSource(env, user, dir);
    if (res.notFound) return edit(env, q, "این منبع دیگر در لیست نیست.", MAIN_MENU);
    return showOrder(env, q, res.moved ? Math.floor(res.index / ORDER_PAGE) : Number(page) || 0);
  }
  if (data === "filters") return edit(env, q, "🚫 مدیریت فیلتر کلمات", FILTERS_MENU);
  if (data === "glossary") return edit(env, q, "📖 واژه‌نامه‌ی شخصی (کلمه ← ترجمه‌ی دلخواه)\nفقط فایل glossary.txt اینجا مدیریت می‌شود. واژه‌های فایل‌های glossary_*.txt (مثل glossary_bulk.txt) اعمال می‌شوند ولی اینجا نشان داده نمی‌شوند.", GLOSSARY_MENU);

  if (data === "add") {
    return tg(env, "sendMessage", {
      chat_id: chat, text: ADD_PROMPT,
      reply_markup: { force_reply: true, input_field_placeholder: "Fox News = FoxNews" },
    });
  }
  if (data === "g_add") {
    return tg(env, "sendMessage", { chat_id: chat, text: GLOSSARY_PROMPT, reply_markup: { force_reply: true, input_field_placeholder: "عاجل = فوری" } });
  }
  if (data === "f_add") {
    return tg(env, "sendMessage", { chat_id: chat, text: FILTER_PROMPT, reply_markup: { force_reply: true } });
  }

  if (data === "list") {
    const sources = parseSources((await loadList(env, "sources")).text);
    const body = sources.length
      ? fitLines("📋 منابع فعلی:\n\n", sources.map((s) => `• <b>${esc(s.name)}</b> → @${esc(s.username)}`))
      : "هنوز منبعی اضافه نشده.";
    return edit(env, q, body, MAIN_MENU);
  }
  if (data === "remove") {
    const sources = parseSources((await loadList(env, "sources")).text);
    if (!sources.length) return edit(env, q, "منبعی برای حذف وجود ندارد.", MAIN_MENU);
    const rows = sources.slice(0, 90).map((s) => [{ text: `❌ ${s.name}`, callback_data: `del:${s.username}` }]);
    rows.push([{ text: "🔙 بازگشت", callback_data: "menu" }]);
    return edit(env, q, "منبع مورد نظر را برای حذف انتخاب کنید:", { inline_keyboard: rows });
  }
  if (data.startsWith("del:")) {
    const user = data.slice(4).toLowerCase();
    const list = await loadList(env, "sources");
    const kept = [];
    let removed = null;
    for (const line of list.text.split(/\r?\n/)) {
      const t = line.trim();
      const parsed = t && !t.startsWith("#") ? parseSources(t)[0] : null;
      if (parsed && parsed.username.toLowerCase() === user) removed = parsed;
      else kept.push(line);
    }
    if (!removed) return edit(env, q, "این منبع دیگر در لیست نیست.", MAIN_MENU);
    await writeFile(env, list.name, kept.join("\n").replace(/\n*$/, "\n"), list.sha, `panel: remove source ${user}`);
    return edit(env, q, `✅ منبع «${esc(removed.name)}» حذف شد.`, MAIN_MENU);
  }

  if (data === "f_list") {
    const filters = parseFilters((await loadList(env, "filters")).text);
    const body = filters.length ? fitLines("📋 کلمات فیلتر شده:\n\n", filters.map((w) => `• ${esc(w)}`)) : "هنوز هیچ کلمه‌ای فیلتر نشده.";
    return edit(env, q, body, FILTERS_MENU);
  }
  if (data === "f_remove") {
    const filters = parseFilters((await loadList(env, "filters")).text);
    if (!filters.length) return edit(env, q, "کلمه‌ای برای حذف وجود ندارد.", FILTERS_MENU);
    const rows = filters.slice(0, 90).map((w, i) => [{ text: `❌ ${w}`.slice(0, 60), callback_data: `fdel:${i}:${hash(w)}` }]);
    rows.push([{ text: "🔙 بازگشت", callback_data: "filters" }]);
    return edit(env, q, "کلمه مورد نظر را برای حذف انتخاب کنید:", { inline_keyboard: rows });
  }
  if (data.startsWith("fdel:")) {
    const [, idx, h] = data.split(":");
    const list = await loadList(env, "filters");
    const filters = parseFilters(list.text);
    const word = filters[Number(idx)];
    if (word === undefined || hash(word) !== h) return edit(env, q, "لیست عوض شده؛ دوباره امتحان کن.", FILTERS_MENU);
    const kept = list.text.split(/\r?\n/).filter((l) => l.trim() !== word);
    await writeFile(env, list.name, kept.join("\n").replace(/\n*$/, "\n"), list.sha, "panel: remove filter");
    return edit(env, q, `✅ کلمه «${esc(word)}» حذف شد.`, FILTERS_MENU);
  }

  if (data === "g_list") {
    const items = parseGlossary((await loadList(env, "glossary")).text);
    const body = items.length
      ? fitLines("📖 واژه‌نامه:\n\n", items.map((g) => `• ${esc(g.src)} ← <b>${esc(g.dst)}</b>${g.alts.length ? ` (جایگزین: ${esc(g.alts.join("، "))})` : ""}`))
      : "هنوز واژه‌ای اضافه نشده.";
    return edit(env, q, body, GLOSSARY_MENU);
  }
  if (data === "g_remove") {
    const items = parseGlossary((await loadList(env, "glossary")).text);
    if (!items.length) return edit(env, q, "واژه‌ای برای حذف وجود ندارد.", GLOSSARY_MENU);
    const rows = items.slice(0, 90).map((g, i) => [{ text: `❌ ${g.src} ← ${g.dst}`.slice(0, 60), callback_data: `gdel:${i}:${hash(g.src.toLowerCase())}` }]);
    rows.push([{ text: "🔙 بازگشت", callback_data: "glossary" }]);
    return edit(env, q, "واژه‌ی مورد نظر را برای حذف انتخاب کنید:", { inline_keyboard: rows });
  }
  if (data.startsWith("gdel:")) {
    const [, idx, h] = data.split(":");
    const list = await loadList(env, "glossary");
    const item = parseGlossary(list.text)[Number(idx)];
    if (!item || hash(item.src.toLowerCase()) !== h) return edit(env, q, "لیست عوض شده؛ دوباره امتحان کن.", GLOSSARY_MENU);
    const kept = list.text.split(/\r?\n/).filter((l) => {
      const p = parseGlossaryLine(l);
      return !(p && p.src.toLowerCase() === item.src.toLowerCase());
    });
    await writeFile(env, list.name, kept.join("\n").replace(/\n*$/, "\n"), list.sha, "panel: glossary remove");
    return edit(env, q, `✅ «${esc(item.src)}» از واژه‌نامه حذف شد.`, GLOSSARY_MENU);
  }

  if (data === "run") {
    const err = await dispatch(env);
    return edit(env, q, err ? `❌ اجرا شروع نشد: ${esc(err)}` : "✅ اجرا شروع شد. نتیجه توی تب Actions گیتهاب و پست‌های کانال دیده می‌شه (چند دقیقه طول می‌کشه).", MAIN_MENU);
  }
  if (data === "status") return edit(env, q, await statusText(env), MAIN_MENU);
}

async function statusText(env) {
  const tz = env.TIMEZONE || "UTC";
  const fmt = (iso) =>
    new Intl.DateTimeFormat("fa-IR-u-nu-latn", { timeZone: tz, dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
  const sources = parseSources((await loadList(env, "sources")).text);
  const filters = parseFilters((await loadList(env, "filters")).text);
  let text = `📊 وضعیت\n\nتعداد منابع: ${sources.length}\nتعداد فیلترها: ${filters.length}\n\nآخرین اجراها:\n`;
  const res = await gh(env, `/actions/workflows/${env.WORKFLOW_FILE || "run-bot.yml"}/runs?per_page=4`, {}, workflowRepo(env));
  if (!res.ok) return text + `(خواندن اجراها ممکن نشد: GitHub ${res.status})`;
  const runs = (await res.json()).workflow_runs || [];
  if (!runs.length) return text + "هنوز اجرایی ثبت نشده.";
  for (const r of runs) {
    const icon = r.status !== "completed" ? "⏳" : r.conclusion === "success" ? "✅" : "❌";
    let dur = "";
    if (r.status === "completed" && r.run_started_at) {
      const s = Math.round((new Date(r.updated_at) - new Date(r.run_started_at)) / 1000);
      dur = ` (${Math.floor(s / 60)}د ${s % 60}ث)`;
    }
    text += `${icon} ${esc(fmt(r.created_at))}${dur} — ${esc(r.event)}\n`;
  }
  return text;
}
