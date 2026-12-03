/**
 * أدوات مشتركة لفواحص dist: المشي على كل HTML (الجذر وblog/ وservices/)، وتحويل الملف إلى مسار
 * (build.format "file": /x.html → /x)، واستخراج <main>. كل فاحص يطبع عدّاده ويفشل إن فحص صفراً.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG } from './_config.mjs';

export const DIST = process.env.DIST || CONFIG.dist;
/** ملفات تحقّق الملكية ليست صفحات. */
const VERIFY_FILE = /^(google[0-9a-f]{10,}|BingSiteAuth)\.(html|xml)$/i;

export function pages() {
  if (!existsSync(DIST)) { console.error(`✗ لا مجلد ${DIST} — شغّل npm run build أولاً`); process.exit(1); }
  const out = [];
  (function walk(d) {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e.endsWith('.html') && !VERIFY_FILE.test(e)) out.push(p);
    }
  })(DIST);
  return out.map((file) => {
    const rel = file.replace(/\\/g, '/').slice(DIST.length);
    // build.format "file" (/x.html → /x) أو مجلدات (/x/index.html → /x، أو /x/ مع trailingSlash)
    const url = rel === '/index.html' ? '/' : /\/index\.html$/.test(rel) ? rel.replace(/\/index\.html$/, CONFIG.trailingSlash ? '/' : '') : rel.replace(/\.html$/, '');
    const html = readFileSync(file, 'utf8');
    if (/^\uFEFF?\s*<(\?xml|rss)/.test(html)) return null;
    return { file, url, html, noindex: /name="robots"[^>]*content="[^"]*noindex/.test(html) };
  }).filter(Boolean);
}
/** كلمة كل مقال من مصدره (content.keywordSources: بادئة رابط ← ملفات TS فيها slug ثم حقل الكلمة content.keywordField، افتراضياً primaryKeyword أو keyword). */
const KW_RE = () => new RegExp(String.raw`slug:\s*"([^"]+)"[\s\S]{0,1500}?(?:` + (CONFIG.content?.keywordField ?? 'primaryKeyword|keyword') + String.raw`):\s*"([^"]+)"`, 'g');
// ملفات .md/.mdx أو مجلد منها (24 نوفمبر 2026، tafseeljo: الكلمة في frontmatter فكان check-h1-keyword يفحص صفراً):
// الـslug من حقل slug في frontmatter وإلا من اسم الملف، والكلمة من أول حقل في keywordField (primaryKeyword ثم keyword).
const MD = /\.mdx?$/;
const fmKeyword = (src, file) => {
  const fm = src.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/)?.[1]; if (!fm) return null;
  const field = (k) => fm.match(new RegExp(`^${k}:[ \\t]*["']?(.*?)["']?[ \\t]*$`, 'm'))?.[1]?.trim() || null;
  const kw = (CONFIG.content?.keywordField ?? 'primaryKeyword|keyword').split('|').map(field).find(Boolean);
  return kw ? [field('slug') ?? file.replace(/\\/g, '/').split('/').pop().replace(MD, ''), kw] : null;
};
export function keywordMap() {
  const map = new Map(), end = CONFIG.trailingSlash ? '/' : ''; // روابط بشرطة أخيرة تطابق مسارات pages()
  for (const [prefix, files] of Object.entries(CONFIG.content?.keywordSources ?? {})) for (const f of files) {
    if (!existsSync(f)) { console.error(`✗ keywordSources: لا ملف ${f}`); process.exit(1); }
    if (statSync(f).isDirectory() || MD.test(f)) {
      for (const file of statSync(f).isDirectory() ? readdirSync(f).filter((e) => MD.test(e)).map((e) => join(f, e)) : [f]) {
        const r = fmKeyword(readFileSync(file, 'utf8'), file); if (r) map.set(`${prefix}${r[0]}${end}`, r[1]);
      }
      continue;
    }
    if (/\.csv$/i.test(f)) { for (const [p, k] of csvKeywords(readFileSync(f, 'utf8'))) { let u = p.startsWith('/') ? p : `${prefix}${p}`; if (end && !u.endsWith('/')) u += '/'; if (!map.has(u)) map.set(u, k); } continue; }
    for (const m of readFileSync(f, 'utf8').matchAll(KW_RE())) map.set(`${prefix}${m[1]}${end}`, m[2]);
  }
  return map;
}
/**
 * خريطة كلمات CSV (رصد، 24 نوفمبر 2026: docs/keyword-map.csv بأعمدة keyword,volume,status,page,path,role,note):
 * عمودا path وkeyword إلزاميان؛ إن وُجد عمود role تُؤخذ الصفوف التي دورها «رئيسية/primary/main» وحدها،
 * وإلا أول كلمة لكل path. الصفوف بلا path تُتجاهل. يُرجع [[path, keyword], …].
 */
export function csvKeywords(src) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) { const c = src[i];
    if (q) { if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() ?? []).map((h) => h.replace(/^﻿/, '').trim().toLowerCase());
  const ip = head.indexOf('path'), ik = head.indexOf('keyword'), ir = head.indexOf('role'); if (ip < 0 || ik < 0) return [];
  const out = new Map();
  for (const r of rows) { const p = (r[ip] ?? '').trim(), k = (r[ik] ?? '').trim(); if (!p || !k) continue;
    if (ir >= 0 && !/^(رئيسية|رئيسي|primary|main)$/i.test((r[ir] ?? '').trim())) continue; if (!out.has(p)) out.set(p, k); }
  return [...out];
}
export const main = (html) => html.match(/<main[\s\S]*?<\/main>/)?.[0] ?? '';
export const text = (h) => h.replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(d)).replace(/\s+/g, ' ').trim();
/** صفحة محتوى = مقال أو دليل إجراء (لا فهارس ولا صفحات ثقة). */
const CONTENT = new RegExp(CONFIG.contentPattern), EXCL = CONFIG.contentExclude ? new RegExp(CONFIG.contentExclude) : null;
export const isContent = (url) => CONTENT.test(url) && !(EXCL && EXCL.test(url));
/** لا فاحص يمرّ أخضر على صفر صفحة. */
export function requireChecked(n, what = 'صفحة') {
  if (!n) { console.error(`✗ فُحص صفر ${what} — الفاحص لم يرَ شيئاً، وهذه ليست نتيجة`); process.exit(1); }
}

/**
 * الصفحات «المعدّلة حديثاً» (آخر `days` يوماً)، ويُطبَّق عليها التشابه بحزم:
 *   • صفحات ملفات الدفعات في content-plan/patches (مفاتيح الدفعة و_pages) بتاريخ ملف حديث، مطابقةً بآخر جزء من الرابط؛
 *   • وكل صفحة في البناء تاريخ نشرها أو تعديلها (JSON-LD datePublished/dateModified أو meta article:*_time) حديث.
 * يُرجع Set من روابط البناء (url).
 */
export function recentPages(all = pages(), days = 28, now = Date.now()) {
  const fresh = (d) => { const t = Date.parse(String(d).slice(0, 10)); return t && (now - t) / 864e5 < days && t <= now + 864e5; };
  const keys = new Set(); const dir = 'content-plan/patches';
  if (existsSync(dir)) for (const f of readdirSync(dir)) {
    if (!/^\d{4}-\d{2}-\d{2}.*\.json$/.test(f) || !fresh(f)) continue;
    let j; try { j = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
    for (const k of [...(j._pages ?? []), ...Object.keys(j).filter((k) => !k.startsWith('_'))]) keys.add(String(k).replace(/\/$/, '').split('/').pop());
  }
  const out = new Set();
  for (const p of all) {
    const last = p.url.replace(/\/$/, '').split('/').pop();
    const dates = [...p.html.matchAll(/"date(?:Published|Modified)"\s*:\s*"([^"]+)"/g), ...p.html.matchAll(/property="article:(?:published|modified)_time"\s+content="([^"]+)"/g)].map((m) => m[1]);
    if ((last && keys.has(last)) || dates.some(fresh)) out.add(p.url);
  }
  return out;
}

/**
 * نص القالب: كل ما هو مكتوب في ملفات المكوّنات والقوالب (componentDirs في الإعداد)، مطبَّعاً بدالة الفاحص نفسه.
 * شروط التشابه على متن الصفحة (المحتوى) لا القالب (قرار علاء 23 نوفمبر 2026): جملة موجودة هنا لا تُحسب تكراراً.
 */
export function templateCorpus(norm) {
  const dirs = CONFIG.componentDirs ?? ['components', 'layouts', 'src/components', 'src/layouts', 'app/components'];
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { if (!/^(node_modules|\.git)$/.test(e.name)) walk(p); } else if (/\.(astro|tsx|jsx|vue|svelte|html|njk|liquid|hbs)$/.test(e.name)) out.push(norm(readFileSync(p, 'utf8').replace(/<[^>]+>/g, ' '))); } };
  for (const d of dirs) if (existsSync(d)) walk(d);
  return out.join(' \n ');
}
