/**
 * تطبيق دفعة تحسين على صفحات بعينها: ملف JSON { "<slug>": patch } (صيغة patch في _content.mjs).
 * `updated` يُضبط تلقائياً على تاريخ اليوم لكل صفحة تغيّرت فعلاً، ولا يُمسّ غيرها.
 *   node scripts/apply-patch.mjs content-plan/patches/2026-11-22-batch1.json [--dry]
 *
 * بوابات الدفعة (قرار علاء 23 نوفمبر 2026، البند 3 و5 و7 في الحزمة؛ تعمل مع --dry أيضاً):
 *   • اسم الملف يبدأ بتاريخ الدفعة YYYY-MM-DD، والدفعة = كل ملفات ذلك التاريخ مجتمعة.
 *   • ≤ MAX_BATCH صفحات (افتراضي 5) في تاريخ الدفعة كله.
 *   • قرار علاء 10 ديسمبر 2026 يتقدّم على الأرقام في البندين التاليين: الفاصل بين دفعتين 10 أيام، وقفل العنوان 10، وقفل المحتوى 10 (كانت 7 و14 و28).
 *   • ≥ 7 أيام بين تاريخ الدفعة وآخر دفعة قبلها، ولا تاريخ في المستقبل (قرار علاء 1 ديسمبر 2026: دورة أسبوعية بصفحات مختلفة؛ كان 14 بقرار 23 نوفمبر. قفل الصفحة نفسها لم يتغيّر).
 *   • قفلان مستقلان لكل صفحة (قرار علاء 3 ديسمبر 2026): عنوانها ووصفها لا يُعدَّلان ثانية قبل 14 يوماً، ومحتواها لا يُعدَّل ثانية قبل 28 يوماً
 *     (تعديل القالب يُعدّ محتوى)، ولا يمنع أحد القفلين النوع الآخر. تعديل بلا ملف دفعة (تاريخ البناء) يقفل النوعين 28 يوماً.
 *   • إقرار المراجعة في الملف: "_review": { "humanizer": true, "date": "YYYY-MM-DD" } (ولا يُعدّ صفحة).
 *   node scripts/apply-patch.mjs <patch.json> --check   → يفحص البوابات فقط (رمز 1 عند أي رفض، 0 عند القبول) بلا أي كتابة؛
 *     وهو السلوك الأوتوماتيكي في مواقع وضع dist (تُعدَّل يدوياً، فلا كتابة من الأداة) حتى يُفحص التزامها بالدفعة قبل التعديل اليدوي (24 نوفمبر 2026)
 *   node scripts/apply-patch.mjs --selftest   → 7 حالات مزروعة لبوابات الدفعة (13)
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

export const MAX_BATCH = Number(process.env.MAX_BATCH || 5), GAP_DAYS = 10, REPEAT_DAYS = 10, LIGHT_DAYS = 10; // قرار علاء 10 ديسمبر 2026: لا قفل ولا فاصل أكثر من 10 أيام في كل المواقع (كانت 7 و28 و14)
// قرار علاء 25 نوفمبر 2026: صفحة عُدّل عنوانها ووصفها في نتائج البحث فقط تُقفل 14 يوماً (أثر النقر يظهر سريعاً)، وأي تعديل محتوى (H1، نص، أسئلة) 28 يوماً
export const LIGHT_FIELDS = ['metaTitle', 'metaDescription', 'seoTitle', 'seoDescription'];
/** مفاتيح دفعة فيها حقل عنوان أو وصف بحث (وحده أو مع محتوى): تقفل العنوان. */
export const titledSlugs = (j) => Object.entries(j).filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).some((x) => LIGHT_FIELDS.includes(x))).map(([k]) => k);
/** مفاتيح دفعة كل حقولها عنوان/وصف بحث فقط. */
export const lightSlugs = (j) => Object.entries(j).filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length && Object.keys(v).every((x) => LIGHT_FIELDS.includes(x))).map(([k]) => k);
// «اليوم» بالتوقيت المحلي (عمّان) لا UTC: بين منتصف الليل والثالثة فجراً كان UTC يرفض دفعة بتاريخ اليوم المحلي
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** آخر تاريخ دفعة في مجلد الدفعات (أسماء تبدأ بـ YYYY-MM-DD)، أو null. */
export const lastBatchDate = (dir = "content-plan/patches") => (existsSync(dir) ? readdirSync(dir).map((f) => DATE(f)).filter(Boolean).sort().pop() ?? null : null);
const DATE = (f) => basename(f).match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
// صفحة بلا تاريخ في JSON-LD (محور أو صفحة ثابتة): آخر commit لملف مصدرها في src/pages (ثغرة محور /acne/ في حب الشباب، 7 ديسمبر 2026).
// shortcut: يغطي الصفحات التي لها ملف مصدر يطابق رابطها فقط؛ مسار ديناميكي ([slug]) بلا تاريخ في البناء يبقى بلا قفل، وحلّه إضافة dateModified لقالبه.
export function srcDate(url, run = (f) => execFileSync('git', ['log', '-1', '--format=%ad', '--date=short', '--', f], { encoding: 'utf8' }).trim(), exists = existsSync) {
  const p = url.replace(/^\/|\/$/g, '') || 'index';
  const f = [`src/pages/${p}/index`, `src/pages/${p}`].flatMap((b) => ['.astro', '.md', '.mdx'].map((e) => b + e)).find((x) => exists(x));
  try { return f ? run(f) || null : null; } catch { return null; }
}
/** صفحات ملف دفعة: المفاتيح العليا + _pages (وضع dist) بآخر جزء غير فارغ من الرابط («/blog/x/» كان يعطي مفتاحاً فارغاً فيسقط قفله بصمت). */
export const fileSlugs = (j) => [...Object.keys(j).filter((k) => !k.startsWith('_')), ...(j._pages ?? []).map((u) => String(u).split('/').filter(Boolean).pop() || '/')];
/** مفتاح علوي ليس كائن تعديل (مثل "pages": [...]) كان يُعدّ صفحة باسمه فتمر الدفعة بلا فحص صفحاتها (واتساب، 8 ديسمبر 2026). */
export const badKeys = (j) => Object.entries(j).filter(([k, v]) => !k.startsWith('_') && (!v || typeof v !== 'object' || Array.isArray(v))).map(([k]) => `المفتاح «${k}» ليس تعديل صفحة؛ قائمة الصفحات في وضع dist تُكتب في "_pages"`);

/** بوابات الدفعة. files: [{name, slugs:[...]}] كل ملفات مجلد الدفعات (ومنها الهدف)، target: اسم الملف. */
export function batchGate(files, target, review, today = localDay(), inPatchesDir = true, modified = new Map()) {
  const errs = []; const d = DATE(target);
  if (!inPatchesDir) errs.push('ملف الدفعة يجب أن يكون في content-plan/patches/ (وإلا لا تراه بوابة الوتيرة ولا القياس)');
  if (!d) return [...errs, `اسم الملف لا يبدأ بتاريخ الدفعة YYYY-MM-DD: ${basename(target)}`];
  // تاريخ الدفعة = اليوم: تأريخها في الماضي كان يتجاوز بوابة 28 يوماً (ثغرة 23 نوفمبر 2026)
  if (d !== today) errs.push(`تاريخ الدفعة ${d} ليس اليوم ${today}؛ سمِّ الملف بتاريخ يوم التطبيق`);
  const same = new Set(files.filter((f) => DATE(f.name) === d).flatMap((f) => f.slugs));
  if (same.size > MAX_BATCH) errs.push(`دفعة ${d} فيها ${same.size} صفحة (> ${MAX_BATCH})؛ قسّمها على دفعات بينها ${GAP_DAYS} يوماً وبصفحات مختلفة`);
  const prev = [...new Set(files.map((f) => DATE(f.name)).filter((x) => x && x < d))].sort().pop();
  if (prev) { const gap = (Date.parse(d) - Date.parse(prev)) / 864e5; if (gap < GAP_DAYS) errs.push(`آخر دفعة ${prev} قبل ${gap} يوماً فقط (< ${GAP_DAYS})؛ انتظر`); }
  // صفحة عُدّلت خلال آخر 28 يوماً لا تُمسّ قبل أن يُقاس تعديلها (علامات القوالب وصناديق الروابط تُعدّ بصفحاتها)
  // مفتاح دفعة بمسار كامل (ar/blog/x) كان لا يطابق علامة القالب ولا تاريخ البناء (كلاهما بآخر جزء x) فيسقط القفل بصمت (المطار القديم، 3 ديسمبر 2026).
  // المطابقة بآخر جزء للطرفين؛ حد الخمس يبقى على المفاتيح كما هي حتى لا تُعدّ ar/x وen/x صفحة واحدة.
  const K = (x) => { let k = String(x).split('/').filter(Boolean).pop() || '/'; try { k = decodeURIComponent(k); } catch {} return k; };
  const age = (f) => { const x = DATE(f.name); return x && x < d ? (Date.parse(d) - Date.parse(x)) / 864e5 : null; };
  // قفلان مستقلان لكل صفحة (قرار علاء 3 ديسمبر 2026، كان قفلاً واحداً بقرار 25 نوفمبر): تعديل عنوان ووصف يقفل العنوان LIGHT_DAYS،
  // وتعديل محتوى أو قالب يقفل المحتوى REPEAT_DAYS، ولا يمنع أحدهما الآخر. دفعة محتوى غيّرت العنوان أيضاً (titled) تقفل الاثنين.
  // نوع الصفحة في الدفعة الحالية: «عنوان ووصف» إن كانت في light في كل ملفات اليوم التي تذكرها، وإلا «محتوى».
  const tgt = files.filter((f) => DATE(f.name) === d), lightNow = (s) => tgt.filter((f) => f.slugs.includes(s)).every((f) => (f.light ?? []).includes(s));
  const locked = (pick, days) => new Set(files.flatMap((f) => { const a = age(f); return a == null || a >= days ? [] : pick(f).map(K); }));
  const titleLock = locked((f) => [...(f.light ?? []), ...(f.titled ?? [])], LIGHT_DAYS), bodyLock = locked((f) => f.slugs.filter((s) => !(f.light ?? []).includes(s)), REPEAT_DAYS);
  // صفحة لها سجل دفعة خلال 28 يوماً يحكمها نوع تلك الدفعة، لا تاريخ البناء
  const known = new Set(files.flatMap((f) => { const a = age(f); return a != null && a < REPEAT_DAYS ? f.slugs.map(K) : []; }));
  const again = [...same].filter((s) => (lightNow(s) ? titleLock : bodyLock).has(K(s)));
  if (again.length) errs.push(`${again.length} صفحة مقفلة للنوع نفسه من التعديل ولم تُقس بعد (قفل العنوان والوصف ${LIGHT_DAYS} يوماً وقفل المحتوى ${REPEAT_DAYS}، مستقلان): ${again.slice(0, 5).join('، ')}`);
  // تعديل بلا ملف دفعة نوعه مجهول، فيقفل النوعين معاً.
  // وتعديل سبق الحزمة (بلا ملف دفعة) يُقرأ من تاريخ الصفحة في البناء (dateModified/datePublished): ثغرة ترجمة 24 نوفمبر 2026،
  // مجلد الدفعات فارغ فمرّت صفحات عُدّلت في 5 و21 نوفمبر
  const pre = [...same].filter((s) => { const m = modified.get(K(s)); return !known.has(K(s)) && m && m < d && (Date.parse(d) - Date.parse(m)) / 864e5 < REPEAT_DAYS; });
  if (pre.length) errs.push(`${pre.length} صفحة تاريخ تعديلها في البناء خلال آخر ${REPEAT_DAYS} يوماً ولم يُقس بعد: ${pre.slice(0, 5).map((x) => `${x} (${modified.get(K(x))})`).join('، ')}`);
  if (!(review && review.humanizer === true && /^\d{4}-\d{2}-\d{2}$/.test(review.date ?? ''))) errs.push('لا إقرار مراجعة: أضف "_review": { "humanizer": true, "date": "YYYY-MM-DD" } بعد مراجعة كل نص بـ humanizer');
  return errs;
}

if (process.argv.includes('--selftest')) {
  const ok = { humanizer: true, date: '2026-12-20' }; const s = (n) => Array.from({ length: n }, (_, i) => `p${i}`);
  const T = [
    ['دفعة سليمة بعد 28 يوماً', batchGate([{ name: '2026-11-22-a.json', slugs: s(5) }, { name: '2026-12-20-a.json', slugs: s(5) }], '2026-12-20-a.json', ok, '2026-12-20'), 0],
    ['6 صفحات في ملف واحد', batchGate([{ name: '2026-12-20-a.json', slugs: s(6) }], '2026-12-20-a.json', ok, '2026-12-20'), 1],
    ['ملفان في التاريخ نفسه مجموعهما 8', batchGate([{ name: '2026-12-20-a.json', slugs: ['a', 'b', 'c', 'd'] }, { name: '2026-12-20-b.json', slugs: ['e', 'f', 'g', 'h'] }], '2026-12-20-b.json', ok, '2026-12-20'), 1],
    ['بعد 14 يوماً بصفحات مختلفة', batchGate([{ name: '2026-12-06-a.json', slugs: ['a', 'b'] }, { name: '2026-12-20-a.json', slugs: ['c', 'd'] }], '2026-12-20-a.json', ok, '2026-12-20'), 0],
    ['بعد 9 أيام بصفحة مكررة: الفاصل والقفل معاً', batchGate([{ name: '2026-12-11-a.json', slugs: ['a', 'b'] }, { name: '2026-12-20-a.json', slugs: ['b', 'c'] }], '2026-12-20-a.json', ok, '2026-12-20'), 2],
    ['بعد 10 أيام بصفحة مكررة: يُسمح', batchGate([{ name: '2026-12-10-a.json', slugs: ['a', 'b'] }, { name: '2026-12-20-a.json', slugs: ['b', 'c'] }], '2026-12-20-a.json', ok, '2026-12-20'), 0],
    ['صفحة من علامة قالب قبل 8 أيام', batchGate([{ name: '2026-12-12-template.json', slugs: s(40) }, { name: '2026-12-20-a.json', slugs: ['p7'] }], '2026-12-20-a.json', ok, '2026-12-20'), 2],
    ['دفعة بعد 9 أيام بصفحات مختلفة: يُمنع', batchGate([{ name: '2026-11-23-a.json', slugs: s(3) }, { name: '2026-12-02-a.json', slugs: ['x', 'y', 'z'] }], '2026-12-02-a.json', ok, '2026-12-02'), 1],
    ['دفعة بعد 10 أيام بصفحات مختلفة: يُسمح', batchGate([{ name: '2026-11-22-a.json', slugs: s(3) }, { name: '2026-12-02-a.json', slugs: ['x', 'y', 'z'] }], '2026-12-02-a.json', ok, '2026-12-02'), 0],
    ['دفعة بعد 10 أيام بصفحة محتوى مكررة: يُسمح (القفل 10)', batchGate([{ name: '2026-11-22-a.json', slugs: s(3) }, { name: '2026-12-02-a.json', slugs: ['p0', 'y'] }], '2026-12-02-a.json', ok, '2026-12-02'), 0],
    ['بلا إقرار humanizer', batchGate([{ name: '2026-12-20-a.json', slugs: s(2) }], '2026-12-20-a.json', undefined, '2026-12-20'), 1],
    ['اسم بلا تاريخ', batchGate([], 'batch.json', ok, '2026-12-20'), 1],
    ['تاريخ مستقبلي', batchGate([{ name: '2027-01-01-a.json', slugs: s(1) }], '2027-01-01-a.json', ok, '2026-12-20'), 1],
    ['تاريخ ماضٍ للتحايل على الفاصل', batchGate([{ name: '2026-11-22-a.json', slugs: s(5) }, { name: '2026-10-01-x.json', slugs: s(3) }], '2026-10-01-x.json', ok, '2026-11-25'), 1],
    ['علامة صناديق بـ4 صفحات ثم دفعة بصفحتين في اليوم نفسه', batchGate([{ name: '2026-12-20-anchors-boxes.json', slugs: s(4) }, { name: '2026-12-20-a.json', slugs: ['x', 'y'] }], '2026-12-20-a.json', ok, '2026-12-20'), 1],
    ['صفحة عُدّلت قبل الحزمة بـ8 أيام (تاريخها في البناء)', batchGate([{ name: '2026-11-24-a.json', slugs: ['a', 'b'] }], '2026-11-24-a.json', ok, '2026-11-24', true, new Map([['a', '2026-11-16']])), 1],
    ['صفحة عُدّلت قبل الحزمة بـ40 يوماً', batchGate([{ name: '2026-11-24-a.json', slugs: ['a'] }], '2026-11-24-a.json', ok, '2026-11-24', true, new Map([['a', '2026-10-15']])), 0],
    ['محتوى بعد عنوان قبل 14 يوماً: يُسمح', batchGate([{ name: '2026-12-06-a.json', slugs: ['a', 'b'], light: ['a', 'b'] }, { name: '2026-12-20-a.json', slugs: ['a'] }], '2026-12-20-a.json', ok, '2026-12-20', true, new Map([['a', '2026-12-06']])), 0],
    ['عنوان بعد عنوان قبل 9 أيام: الفاصل والقفل معاً', batchGate([{ name: '2026-12-11-a.json', slugs: ['a'], light: ['a'] }, { name: '2026-12-20-a.json', slugs: ['a'], light: ['a'] }], '2026-12-20-a.json', ok, '2026-12-20'), 2],
    ['محتوى بعد عنوان قبل 9 أيام: الفاصل وحده يمنع (قفلان مستقلان)', batchGate([{ name: '2026-12-11-a.json', slugs: ['a'], light: ['a'] }, { name: '2026-12-20-a.json', slugs: ['a'] }], '2026-12-20-a.json', ok, '2026-12-20'), 1],
    ['عنوان بعد محتوى قبل 9 أيام: الفاصل وحده يمنع', batchGate([{ name: '2026-12-11-a.json', slugs: ['a'] }, { name: '2026-12-20-a.json', slugs: ['a'], light: ['a'] }], '2026-12-20-a.json', ok, '2026-12-20'), 1],
    ['عنوان بعد محتوى غيّر العنوان أيضاً قبل 9 أيام: الفاصل والقفل معاً', batchGate([{ name: '2026-12-11-a.json', slugs: ['a'], titled: ['a'] }, { name: '2026-12-20-a.json', slugs: ['a'], light: ['a'] }], '2026-12-20-a.json', ok, '2026-12-20'), 2],
    ['عنوان لصفحة في علامة قالب قبل 8 أيام: الفاصل وحده يمنع', batchGate([{ name: '2026-12-12-template.json', slugs: s(40) }, { name: '2026-12-20-a.json', slugs: ['ar/blog/p7'], light: ['ar/blog/p7'] }], '2026-12-20-a.json', ok, '2026-12-20'), 1],
    ['عنوان لصفحة تاريخ بنائها قبل 8 أيام بلا ملف دفعة: يُمنع (النوع مجهول)', batchGate([{ name: '2026-11-24-a.json', slugs: ['a'], light: ['a'] }], '2026-11-24-a.json', ok, '2026-11-24', true, new Map([['a', '2026-11-16']])), 1],
    ['صفحة واحدة عنوان في ملف ومحتوى في ملف آخر اليوم نفسه: تُعامل محتوى', batchGate([{ name: '2026-12-11-a.json', slugs: ['a'] }, { name: '2026-12-20-a.json', slugs: ['a'], light: ['a'] }, { name: '2026-12-20-b.json', slugs: ['a'] }], '2026-12-20-b.json', ok, '2026-12-20'), 2],
    ['محتوى قبل 9 أيام وعنوان لصفحة أخرى: الصفحة المحتوى مقفلة', batchGate([{ name: '2026-12-11-a.json', slugs: ['a', 'b'], light: ['b'] }, { name: '2026-12-20-a.json', slugs: ['a'] }], '2026-12-20-a.json', ok, '2026-12-20'), 2],
    ['مفتاح بمسار كامل وصفحته في علامة قالب بآخر جزء', batchGate([{ name: '2026-12-12-template.json', slugs: s(40) }, { name: '2026-12-20-a.json', slugs: ['ar/blog/p7'] }], '2026-12-20-a.json', ok, '2026-12-20'), 2],
    ['علامة بمسار كامل ومفتاح قصير', batchGate([{ name: '2026-12-11-a.json', slugs: ['ar/blog/a'] }, { name: '2026-12-20-a.json', slugs: ['a'] }], '2026-12-20-a.json', ok, '2026-12-20'), 2],
    ['مفتاح بمسار كامل وتاريخ بنائه قبل 8 أيام', batchGate([{ name: '2026-11-24-a.json', slugs: ['ar/blog/a'] }], '2026-11-24-a.json', ok, '2026-11-24', true, new Map([['a', '2026-11-16']])), 1],
    ['ar/x وen/x في دفعة واحدة تُعدّان صفحتين', batchGate([{ name: '2026-12-20-a.json', slugs: ['ar/a', 'en/a', 'ar/b', 'en/b', 'ar/c', 'en/c'] }], '2026-12-20-a.json', ok, '2026-12-20'), 1],
    ['محور بلا تاريخ في البناء يُقفل بتاريخ commit مصدره', batchGate([{ name: '2026-12-20-a.json', slugs: ['acne'] }], '2026-12-20-a.json', ok, '2026-12-20', true, new Map([['acne', srcDate('/acne/', () => '2026-12-12', (f) => f === 'src/pages/acne/index.astro')]])), 1],
    ['صفحة بلا ملف مصدر مطابق تبقى بلا تاريخ', batchGate([{ name: '2026-12-20-a.json', slugs: ['x'] }], '2026-12-20-a.json', ok, '2026-12-20', true, new Map([['x', srcDate('/x/', () => '2026-12-19', () => false)]])), 0],
    ['_pages برابط ينتهي بشرطة يُقفل كغيره', batchGate([{ name: '2026-12-13-a.json', slugs: fileSlugs({ _pages: ['/blog/x/'] }) }, { name: '2026-12-20-a.json', slugs: fileSlugs({ _pages: ['/blog/x'] }) }], '2026-12-20-a.json', ok, '2026-12-20'), 2],
    ['مفتاح pages بقائمة يُرفض ولا يُعدّ صفحة', badKeys({ _review: ok, pages: ['/a'], x: { metaTitle: 't' } }), 1],
    ['ملف خارج مجلد الدفعات',batchGate([], 'C:/tmp/2026-12-20-a.json', ok, '2026-12-20', false), 1],
  ];
  let bad = 0; for (const [n, e, want] of T) { const g = e.length === want; bad += !g; console.log(`${g ? '✓' : '✗'} ${n}: ${e.length} رفض${e.length ? ' · ' + e.join(' | ') : ''}`); }
  console.log(bad ? `✗ ${bad} حالة فشلت` : `✓ ${T.length} حالات صحيحة`); process.exit(bad ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2]; const dry = process.argv.includes('--dry');
  if (!file) { console.error('الاستخدام: node scripts/apply-patch.mjs <patch.json> [--dry|--check] | --selftest'); process.exit(1); }
  // --check على دفعة طُبّقت سابقاً يفحصها كما كانت يوم تطبيقها (اليوم = تاريخ اسمها): شرط «تاريخ الدفعة = اليوم» يمنع تقديم التاريخ
  // عند الكتابة، و--check لا يكتب شيئاً (tafseeljo، 24 نوفمبر 2026). بلا --check يبقى اليوم المحلي الحقيقي.
  const { _review, ...patches } = JSON.parse(readFileSync(file, 'utf8')); const check = process.argv.includes('--check');
  // مفاتيح التوثيق (_mode، _28days، _source، _violation…) ليست صفحات: كانت تُعدّ في الرسالة («6 صفحة» لدفعة من 4 أو 5) وفي حد الخمس
  // حين يكون الملف خارج مجلد الدفعات (tafseeljo وunlockaccounts، 24 نوفمبر 2026)
  for (const k of Object.keys(patches)) if (k.startsWith('_')) delete patches[k];
  const bk = badKeys(patches); if (bk.length) { console.log('✗ بنية ملف الدفعة:'); bk.forEach((e) => console.log('  ✗ ' + e)); process.exit(1); }
  const today = check && /^\d{4}-\d{2}-\d{2}/.test(basename(file)) && basename(file).slice(0, 10) <= localDay() ? basename(file).slice(0, 10) : localDay();
  const dir = dirname(file); const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ name: f, slugs: fileSlugs(JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))) })) : [];
  for (const f of files) { try { const j = JSON.parse(readFileSync(`${dir}/${f.name}`, 'utf8')); f.light = lightSlugs(j); f.titled = titledSlugs(j); } catch { f.light = []; f.titled = []; } }
  if (!files.some((f) => f.name === basename(file))) files.push({ name: basename(file), slugs: Object.keys(patches), light: lightSlugs(patches), titled: titledSlugs(patches) });
  const inPatches = resolve(dir).toLowerCase() === resolve('content-plan/patches').toLowerCase();
  // آخر تاريخ نشر/تعديل لكل صفحة من JSON-LD في البناء (إن وُجد)، بآخر جزء من الرابط مفتاحاً كمفاتيح الدفعة
  const modified = new Map(); const dist = await import('./_dist.mjs');
  if (existsSync(dist.DIST)) for (const p of dist.pages()) {
    const ds = [...p.html.matchAll(/"date(?:Published|Modified)"\s*:\s*"(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]).sort();
    if (!ds.length) { const g = srcDate(p.url); if (g) ds.push(g); }
    if (!ds.length) continue; let k = p.url.replace(/\/$/, '').split('/').pop() || '/'; try { k = decodeURIComponent(k); } catch {} modified.set(k, ds.pop());
  }
  const gate = batchGate(files, file, _review, today, inPatches, modified);
  if (gate.length) { console.log('✗ بوابات الدفعة:'); gate.forEach((e) => console.log('  ✗ ' + e)); process.exit(1); }
  // --check أو وضع dist: البوابات اجتازت، لا كتابة (كان requireFull يخرج بـ2 فلا يُعرف أن الدفعة سليمة)
  const cfg = await import('./_config.mjs');
  if (process.argv.includes('--check') || !cfg.isFull()) { console.log(`✓ بوابات الدفعة كلها مقبولة (${basename(file)}: ${files.find((f) => f.name === basename(file))?.slugs.length ?? Object.keys(patches).length} صفحة فُحصت أقفالها) · فحص بلا كتابة`); process.exit(0); }
  cfg.requireFull('apply-patch');
  const { writePage, readPage } = await import('./_content.mjs');
  let pages = 0, edits = 0;
  for (const [slug, patch] of Object.entries(patches)) {
    const before = await readPage(slug);
    const lim = (k, v, max) => { if (v && [...v].length > max) throw new Error(`${slug}: ${k} ${[...v].length} حرفاً > ${max}`); };
    lim('metaTitle', patch.metaTitle, 60); if (patch.metaDescription) { lim('metaDescription', patch.metaDescription, 160); if ([...patch.metaDescription].length < 120) throw new Error(`${slug}: وصف قصير`); }
    const n = dry ? 0 : writePage(slug, { ...patch, __current: before, updated: before.updated ? today : undefined });
    const what = Object.keys(patch).map((k) => Array.isArray(patch[k]) ? `${k}+${patch[k].length}` : k).join(' ');
    console.log(`${dry ? '○' : '✓'} ${slug}: ${what}${dry ? '' : ` (${n} تعديلاً)`}`); pages++; edits += n;
  }
  console.log(`صفحات: ${pages} · تعديلات: ${edits}${dry ? ' (تجربة بلا كتابة)' : ''}`);
  if (!pages) process.exit(1);
}
