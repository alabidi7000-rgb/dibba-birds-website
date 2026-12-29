/**
 * RAFEF TELEGRAM BOT (بوت منصة رَفيف | RAFEF) — Vercel Serverless Webhook
 * Zero-dependency Node.js handler supporting:
 *   - GET  /api/telegram           -> Bot health status
 *   - GET  /api/telegram?setup=1   -> Auto-register Telegram Webhook + official /commands menu
 *   - POST /api/telegram           -> Live Telegram Webhook updates:
 *       * /start, /help, /groups, /bird, /random, /quiz, /stats
 *       * Instant bird search by number (#1..#76), Arabic, English, or Scientific name
 *       * Interactive inline buttons: 2K Scientific Plate, Verified Audio, 12-Month Calendar & Diet, Web Card
 *       * Photo Bird Identification (Gemini 2.5 Flash Vision + Local 76-Species DB Cross-check)
 *       * Voice / Audio Bird Identification (Gemini 2.5 Flash Audio + Local 76-Species DB Cross-check)
 *       * Free-form Arabic/English Scientific Q&A (RAFEF AI grounded on Dibba DB)
 *
 * Required Vercel Environment Variables:
 *   - TELEGRAM_BOT_TOKEN  (from @BotFather)
 *   - GEMINI_API_KEY      (already configured for RAFEF AI)
 */

const fs = require('node:fs');
const path = require('node:path');

const KB = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'knowledge/knowledge-index.json'), 'utf8')
);

const SITE_BASE = 'https://dibbawetlands.github.io';
const VERCEL_BASE = 'https://dibba-birds-website.vercel.app';
const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function normalizeAr(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toAbsAsset(relPath) {
  if (!relPath) return null;
  if (/^https?:\/\//i.test(relPath)) return relPath;
  return `${SITE_BASE}/${String(relPath).replace(/^\/+/, '')}`;
}

async function tgCall(token, method, payload = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.json().catch(() => ({ ok: false }));
}

async function downloadTgFile(token, fileId) {
  const info = await tgCall(token, 'getFile', { file_id: fileId });
  if (!info?.ok || !info?.result?.file_path) return null;
  const url = `https://api.telegram.org/file/bot${token}/${info.result.file_path}`;
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const buf = Buffer.from(await resp.arrayBuffer());
  return {
    base64: buf.toString('base64'),
    filePath: info.result.file_path,
    size: buf.length
  };
}

function findBirdByNumber(num) {
  const n = parseInt(String(num).replace(/\D+/g, ''), 10);
  if (!n || n < 1 || n > KB.species.length) return null;
  return KB.species.find((s) => s.number === n) || null;
}

function searchBirds(query, limit = 5) {
  const raw = String(query || '').trim();
  if (!raw) return [];
  if (/^#?\d{1,2}$/.test(raw)) {
    const exact = findBirdByNumber(raw);
    return exact ? [exact] : [];
  }
  const qNorm = normalizeAr(raw);
  const tokens = qNorm.split(' ').filter((t) => t.length >= 2);
  if (!tokens.length) return [];

  const scored = KB.species.map((sp) => {
    let score = 0;
    const ar = normalizeAr(sp.nameAr);
    const alt = normalizeAr(sp.altNames || '');
    const en = normalizeAr(sp.nameEn);
    const sci = normalizeAr(sp.scientific);
    const fam = normalizeAr(sp.family);

    if (ar === qNorm || sci === qNorm || en === qNorm) score += 60;
    if (ar.includes(qNorm) && qNorm.length >= 3) score += 30;
    if (sci.includes(qNorm) && qNorm.length >= 4) score += 35;
    if (en.includes(qNorm) && qNorm.length >= 4) score += 30;

    for (const tok of tokens) {
      if (ar.includes(tok)) score += 12;
      else if (alt.includes(tok)) score += 9;
      else if (sci.includes(tok) || en.includes(tok)) score += 10;
      else if (fam.includes(tok)) score += 5;
    }
    return { sp, score };
  }).filter((x) => x.score > 0);

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.sp);
}

function formatMonthsBar(months) {
  const names = KB.monthsAr || ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
  const arr = Array.isArray(months) ? months : [];
  const field = [];
  const expected = [];
  const bar = names.map((m, i) => {
    const v = arr[i] || 0;
    if (v === 2) { field.push(m); return '🟩'; }
    if (v === 1) { expected.push(m); return '🟧'; }
    return '⬜';
  }).join('');
  return {
    bar,
    fieldText: field.length ? field.join('، ') : 'لا يوجد سجل ميداني شهري مضاف بعد',
    expectedText: expected.length ? expected.join('، ') : '—'
  };
}

function mainMenuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '📚 تصفح المجموعات (5)', callback_data: 'menu:groups' },
        { text: '🎲 طائر عشوائي', callback_data: 'menu:random' }
      ],
      [
        { text: '🎯 اختبار سريع', callback_data: 'menu:quiz' },
        { text: '📊 إحصائيات المنصة', callback_data: 'menu:stats' }
      ],
      [
        { text: '📸 كاشف رَفيف (صورة/صوت)', callback_data: 'menu:identify' }
      ],
      [
        { text: '🌐 فتح منصة رَفيف الرقمية', url: `${SITE_BASE}/` }
      ]
    ]
  };
}

function birdCardKeyboard(sp) {
  const rows = [
    [
      { text: '🎨 اللوحة العلمية 2K', callback_data: `plate:${sp.number}` },
      { text: '🔊 صوت الطائر', callback_data: `audio:${sp.number}` }
    ],
    [
      { text: '📅 التواجد الشهري والغذاء', callback_data: `info:${sp.number}` }
    ],
    [
      { text: '🌐 فتح بطاقة الطائر بالمنصة', url: `${SITE_BASE}/species.html?id=${sp.id}` }
    ]
  ];
  return { inline_keyboard: rows };
}

async function sendBirdCard(token, chatId, sp) {
  const caption = [
    `🐦 <b>#${sp.number} — ${escHtml(sp.nameAr)}</b>`,
    `<i>${escHtml(sp.scientific)}</i> · ${escHtml(sp.nameEn)}`,
    ``,
    `• <b>الفصيلة:</b> ${escHtml(sp.family)}  |  <b>الطول:</b> ${escHtml(sp.length)}`,
    `• <b>الحفظ (IUCN):</b> ${escHtml(sp.iucnLabel)} (${escHtml(sp.iucnCode)})`,
    `• <b>التواجد في دبا:</b> ${escHtml(sp.residency)}`,
    ``,
    `${escHtml((sp.description || '').slice(0, 340))}${(sp.description || '').length > 340 ? '…' : ''}`
  ].join('\n');

  const photoUrl = toAbsAsset(sp.photo);
  if (photoUrl) {
    const r = await tgCall(token, 'sendPhoto', {
      chat_id: chatId,
      photo: photoUrl,
      caption: caption.slice(0, 1020),
      parse_mode: 'HTML',
      reply_markup: birdCardKeyboard(sp)
    });
    if (r?.ok) return;
  }
  await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text: caption,
    parse_mode: 'HTML',
    reply_markup: birdCardKeyboard(sp)
  });
}

async function sendBirdPlate(token, chatId, sp) {
  const plateUrl = toAbsAsset(sp.plate);
  if (!plateUrl) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: `عذراً، اللوحة العلمية للنوع #${sp.number} (${sp.nameAr}) غير متوفرة حالياً.`
    });
    return;
  }
  await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'upload_photo' });
  await tgCall(token, 'sendPhoto', {
    chat_id: chatId,
    photo: plateUrl,
    caption: `🎨 <b>اللوحة العلمية 2K — #${sp.number} ${escHtml(sp.nameAr)}</b>\n<i>${escHtml(sp.scientific)}</i>\n\nمنصة رَفيف | RAFEF`,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[
        { text: '🔊 صوت الطائر', callback_data: `audio:${sp.number}` },
        { text: '🌐 فتح في المنصة', url: `${SITE_BASE}/species.html?id=${sp.id}` }
      ]]
    }
  });
}

async function sendBirdAudio(token, chatId, sp) {
  const audioUrl = toAbsAsset(sp.audio);
  if (!audioUrl) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: `لا يوجد ملف صوتي متاح حالياً للنوع #${sp.number} (${sp.nameAr}).`
    });
    return;
  }
  await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'upload_voice' });
  const r = await tgCall(token, 'sendAudio', {
    chat_id: chatId,
    audio: audioUrl,
    title: `${sp.nameAr} (${sp.scientific})`,
    performer: sp.audioRecordist ? `Xeno-canto · ${sp.audioRecordist}` : 'منصة رَفيف | Xeno-canto',
    caption: `🔊 <b>صوت ${escHtml(sp.nameAr)} (#${sp.number})</b>\n<i>${escHtml(sp.scientific)}</i>\n${sp.audioCredit ? `المصدر: ${escHtml(sp.audioCredit)}` : ''}`,
    parse_mode: 'HTML'
  });
  if (!r?.ok) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: `🔊 <b>صوت ${escHtml(sp.nameAr)} (#${sp.number})</b>\nيمكنك الاستماع لجميع تسجيلاته الموثّقة مباشرة في صفحته:\n${SITE_BASE}/species.html?id=${sp.id}`,
      parse_mode: 'HTML'
    });
  }
}

async function sendBirdInfo(token, chatId, sp) {
  const { bar, fieldText, expectedText } = formatMonthsBar(sp.months);
  const text = [
    `📅 <b>التواجد الشهري والغذاء — #${sp.number} ${escHtml(sp.nameAr)}</b>`,
    `<i>${escHtml(sp.scientific)}</i>`,
    ``,
    `<b>شريط التواجد (يناير ⬅️ ديسمبر):</b>`,
    `${bar}`,
    `🟩 سجل ميداني مؤكد في دبا: ${escHtml(fieldText)}`,
    `🟧 وجود متوقع موسمياً: ${escHtml(expectedText)}`,
    ``,
    `🍽 <b>الغذاء:</b> ${escHtml(sp.diet || 'غير محدد')}`,
    sp.funFact ? `\n💡 <b>حقيقة علمية:</b> ${escHtml(sp.funFact)}` : ''
  ].filter(Boolean).join('\n');

  await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[
        { text: '🎨 اللوحة العلمية 2K', callback_data: `plate:${sp.number}` },
        { text: '🌐 بطاقة الطائر', url: `${SITE_BASE}/species.html?id=${sp.id}` }
      ]]
    }
  });
}

async function sendGroupsMenu(token, chatId) {
  const rows = (KB.groups || []).map((g) => {
    const count = KB.species.filter((s) => s.group === g.id).length;
    return [{ text: `🪶 ${g.label} (${count} نوعاً)`, callback_data: `group:${g.id}` }];
  });
  rows.push([{ text: '🏠 القائمة الرئيسية', callback_data: 'menu:home' }]);
  await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text: '📚 <b>مجموعات طيور منصة رَفيف (76 نوعاً):</b>\nاختر مجموعة لاستعراض أنواعها:',
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows }
  });
}

async function sendGroupSpecies(token, chatId, groupId, page = 0) {
  const group = (KB.groups || []).find((g) => g.id === groupId);
  const list = KB.species.filter((s) => s.group === groupId);
  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = list.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const rows = [];
  for (let i = 0; i < slice.length; i += 2) {
    const pair = slice.slice(i, i + 2).map((s) => ({
      text: `#${s.number} ${s.nameAr}`,
      callback_data: `bird:${s.number}`
    }));
    rows.push(pair);
  }
  const nav = [];
  if (safePage > 0) nav.push({ text: '➡️ السابق', callback_data: `group:${groupId}:${safePage - 1}` });
  if (safePage < totalPages - 1) nav.push({ text: 'التالي ⬅️', callback_data: `group:${groupId}:${safePage + 1}` });
  if (nav.length) rows.push(nav);
  rows.push([{ text: '📚 كل المجموعات', callback_data: 'menu:groups' }]);

  await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text: `🪶 <b>${escHtml(group ? group.label : groupId)}</b> (${list.length} نوعاً — صفحة ${safePage + 1}/${totalPages})\nاختر أي طائر لعرض بطاقته الكاملة:`,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows }
  });
}

async function sendQuiz(token, chatId) {
  const pool = KB.species.filter((s) => s.photo);
  const answer = pool[Math.floor(Math.random() * pool.length)];
  const sameGroup = pool.filter((s) => s.group === answer.group && s.number !== answer.number);
  const others = (sameGroup.length >= 3 ? sameGroup : pool.filter((s) => s.number !== answer.number))
    .sort(() => Math.random() - 0.5)
    .slice(0, 3);
  const choices = [answer, ...others].sort(() => Math.random() - 0.5);

  const rows = choices.map((c) => ([{
    text: c.nameAr,
    callback_data: `quiz:${answer.number}:${c.number}`
  }]));

  await tgCall(token, 'sendPhoto', {
    chat_id: chatId,
    photo: toAbsAsset(answer.photo),
    caption: '🎯 <b>اختبار منصة رَفيف السريع</b>\nما اسم هذا الطائر المرصود في ولاية دبا؟',
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows }
  });
}

async function sendStats(token, chatId) {
  const total = KB.species.length;
  const plates = KB.species.filter((s) => s.plate).length;
  const audios = KB.species.filter((s) => s.audio).length;
  const ntVu = KB.species.filter((s) => ['nt', 'vu', 'en', 'cr'].includes(s.iucnLevel)).length;
  const groupLines = (KB.groups || []).map((g) => {
    const c = KB.species.filter((s) => s.group === g.id).length;
    return `• ${g.label}: <b>${c}</b>`;
  }).join('\n');

  const text = [
    `📊 <b>إحصائيات منصة رَفيف | RAFEF</b>`,
    ``,
    `🐦 إجمالي الأنواع الموثّقة: <b>${total} نوعاً</b>`,
    `🎨 اللوحات العلمية 2K المكتملة: <b>${plates} / ${total} (100%)</b>`,
    `🔊 الأنواع المزوّدة بأصوات موثّقة: <b>${audios} / ${total}</b>`,
    `🛡 الأنواع ذات أولوية الحفظ (NT/VU): <b>${ntVu}</b>`,
    ``,
    `<b>توزيع المجموعات الخمس:</b>`,
    groupLines,
    ``,
    `🏛 <i>هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا</i>`
  ].join('\n');

  await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: mainMenuKeyboard()
  });
}

async function callGemini(parts, apiKey) {
  if (!apiKey) return null;
  for (const model of GEMINI_MODELS) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.35, maxOutputTokens: 900 }
          })
        }
      );
      if (!resp.ok) continue;
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return text.trim();
    } catch {
      // try fallback model
    }
  }
  return null;
}

function matchLocalByScientificOrName(parsed) {
  const sciN = normalizeAr(parsed?.scientific || '');
  const arN = normalizeAr(parsed?.nameAr || '');
  const enN = normalizeAr(parsed?.nameEn || '');
  return KB.species.find((s) => {
    const sSci = normalizeAr(s.scientific);
    const sAr = normalizeAr(s.nameAr);
    const sEn = normalizeAr(s.nameEn);
    return (sciN && sSci === sciN) || (arN && sAr === arN) || (enN && sEn === enN);
  }) || null;
}

async function handleMediaIdentify(token, chatId, mediaType, fileId, mimeType, apiKey) {
  await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'typing' });
  const waiting = await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text: mediaType === 'image'
      ? '🔍 جارٍ تحليل الصورة عبر <b>كاشف رَفيف</b>…'
      : '🎵 جارٍ تحليل الصوت عبر <b>كاشف رَفيف الصوتي</b>…',
    parse_mode: 'HTML'
  });

  if (!apiKey) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: '⚠️ خدمة التحليل الذكي غير مفعّلة بعد (يتطلب مفتاح GEMINI_API_KEY على Vercel).'
    });
    return;
  }

  const downloaded = await downloadTgFile(token, fileId);
  if (!downloaded) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: '⚠️ تعذّر تنزيل الملف من تيليجرام. يرجى إعادة المحاولة.'
    });
    return;
  }

  const prompt = mediaType === 'image'
    ? `أنت خبير علم طيور في «منصة رَفيف» بسلطنة عُمان. حلّل صورة الطائر المرفقة وأجب بصيغة JSON فقط بدون markdown:
{"canIdentify":true,"nameAr":"الاسم العربي","nameEn":"English Name","scientific":"Genus species","confidencePercent":92,"summary":"وصف مختصر من جملتين لأبرز العلامات الظاهرة","marks":["علامة 1","علامة 2","علامة 3"],"similar":"اسم أقرب نوع مشابه والفرق السريع"}
إذا لم تكن الصورة لطائر أو غير واضحة اجعل canIdentify=false واشرح في summary.`
    : `أنت خبير أصوات طيور في «منصة رَفيف» بسلطنة عُمان. استمع إلى التسجيل الصوتي المرفق وحدّد نوع الطائر الأرجح، وأجب بصيغة JSON فقط بدون markdown:
{"canIdentify":true,"nameAr":"الاسم العربي","nameEn":"English Name","scientific":"Genus species","confidencePercent":85,"callType":"نوع النداء (نداء عادي / طيران / إنذار / تزاوج)","summary":"وصف موجز لنبرة الصوت وخصائصه","similar":"أقرب نوع مشابه صوتياً"}
إذا لم يوجد صوت طائر واضح اجعل canIdentify=false واشرح في summary.`;

  const rawText = await callGemini([
    { text: prompt },
    { inlineData: { mimeType, data: downloaded.base64 } }
  ], apiKey);

  if (waiting?.result?.message_id) {
    tgCall(token, 'deleteMessage', { chat_id: chatId, message_id: waiting.result.message_id }).catch(() => {});
  }

  if (!rawText) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: '⚠️ تعذّر الاتصال بمحرك التحليل حالياً. يرجى المحاولة بعد قليل.'
    });
    return;
  }

  let parsed = null;
  try {
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    parsed = JSON.parse(cleaned);
  } catch {
    parsed = null;
  }

  if (!parsed || !parsed.canIdentify) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: `⚠️ <b>لم يتمكن كاشف رَفيف من تحديد النوع بدقة</b>\n${escHtml(parsed?.summary || 'يرجى إرسال صورة أوضح أو تسجيل صوتي أقرب للطائر.')}`,
      parse_mode: 'HTML'
    });
    return;
  }

  const localHit = matchLocalByScientificOrName(parsed);
  const lines = [
    mediaType === 'image' ? '📸 <b>نتيجة كاشف رَفيف البصري</b>' : '🎵 <b>نتيجة كاشف رَفيف الصوتي</b>',
    ``,
    `🐦 <b>${escHtml(localHit ? localHit.nameAr : parsed.nameAr)}</b>`,
    `<i>${escHtml(localHit ? localHit.scientific : parsed.scientific)}</i> · ${escHtml(localHit ? localHit.nameEn : parsed.nameEn)}`,
    `📊 نسبة التطابق التقديرية: <b>${parsed.confidencePercent || '—'}%</b>`,
    parsed.callType ? `🔊 نوع الصوت: ${escHtml(parsed.callType)}` : '',
    localHit ? `✅ <b>موثّق في موسوعة منصة رَفيف (#${localHit.number})</b> — ${escHtml(localHit.residency)}` : `ℹ️ نوع خارج قائمة الـ 76 المسجّلة حالياً في دبا`,
    ``,
    parsed.summary ? `📝 ${escHtml(parsed.summary)}` : '',
    Array.isArray(parsed.marks) && parsed.marks.length ? `\n🔎 <b>العلامات المميزة:</b>\n• ${parsed.marks.map(escHtml).join('\n• ')}` : '',
    parsed.similar ? `\n⚖️ <b>يشبه:</b> ${escHtml(parsed.similar)}` : '',
    ``,
    `<i>تنبيه علمي: التعرّف الآلي مساعدة تشخيصية مبدئية ولا يُعد سجل رصد ميداني مؤكداً إلا بعد التحقق العلمي.</i>`
  ].filter(Boolean).join('\n');

  const keyboard = localHit
    ? birdCardKeyboard(localHit)
    : { inline_keyboard: [[{ text: '🌐 استكشف موسوعة منصة رَفيف', url: `${SITE_BASE}/encyclopedia.html` }]] };

  await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text: lines,
    parse_mode: 'HTML',
    reply_markup: keyboard
  });
}

async function handleFreeQuestion(token, chatId, question, apiKey) {
  await tgCall(token, 'sendChatAction', { chat_id: chatId, action: 'typing' });
  const hits = searchBirds(question, 4);

  // If user typed a short direct bird name/number that clearly matches one species, send its full card directly!
  if (hits.length > 0 && question.trim().length <= 32 && !/(ما |كيف|متى|اين|أين|كم|هل|فرق|قارن|لماذا|افضل|أفضل)/.test(question)) {
    if (hits.length === 1 || normalizeAr(hits[0].nameAr) === normalizeAr(question)) {
      await sendBirdCard(token, chatId, hits[0]);
      return;
    }
    const rows = hits.map((s) => ([{ text: `🐦 #${s.number} ${s.nameAr} (${s.scientific})`, callback_data: `bird:${s.number}` }]));
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: `🔍 وجدت <b>${hits.length}</b> أنواع مطابقة لبحثك «${escHtml(question)}»، اختر الطائر المطلوب:`,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: rows }
    });
    return;
  }

  // Otherwise answer with RAFEF AI (Gemini grounded on KB)
  const contextSnippet = hits.length
    ? hits.map((s) => `#${s.number} ${s.nameAr} (${s.scientific}): ${s.residency} | IUCN: ${s.iucnCode} | الطول: ${s.length} | الغذاء: ${s.diet} | الوصف: ${s.description}`).join('\n')
    : `تضم منصة رَفيف 76 نوعاً من طيور السواحل والأراضي الرطبة بولاية دبا (محافظة مسندم، سلطنة عُمان)، منها 10 بلشونات، 6 طيور مائية كبيرة، 15 طائراً مائياً داخلياً، 32 خواضة ساحلية، و13 طائراً بحرياً ونوارس وخراشن.`;

  const aiPrompt = `أنت «رَفيف AI» — المساعد العلمي الرسمي لـ «منصة رَفيف» (هيئة البيئة — إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا، سلطنة عُمان).
أجب عن سؤال المستخدم بالعربية الفصحى السلسة وبإيجاز علمي دقيق (لا تتجاوز 140 كلمة)، معتمداً على البيانات الموثّقة التالية دون اختلاق أرقام أو إحداثيات:

البيانات المرجعية:
${contextSnippet}

سؤال المستخدم: ${question}`;

  const aiText = await callGemini([{ text: aiPrompt }], apiKey);
  const replyText = aiText
    ? `🤖 <b>رَفيف AI</b>\n\n${escHtml(aiText)}`
    : hits.length
      ? `🔍 أقرب نوع مطابق في قاعدة البيانات هو <b>#${hits[0].number} ${escHtml(hits[0].nameAr)}</b>.`
      : 'يمكنك كتابة اسم أي طائر أو رقمه (1–76)، أو إرسال صورة أو تسجيل صوتي لطائر للتعرّف عليه فوراً!';

  const extraButtons = hits.slice(0, 2).map((s) => ({ text: `🐦 #${s.number} ${s.nameAr}`, callback_data: `bird:${s.number}` }));
  const inline_keyboard = [];
  if (extraButtons.length) inline_keyboard.push(extraButtons);
  inline_keyboard.push([{ text: '🏠 القائمة الرئيسية', callback_data: 'menu:home' }]);

  await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text: replyText,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard }
  });
}

async function handleWelcome(token, chatId) {
  const welcome = [
    `🪶 <b>أهلاً بك في بوت منصة رَفيف | RAFEF</b>`,
    `<i>المنصة العلمية التفاعلية لعالم الطيور وتنوّعها الحيوي</i>`,
    ``,
    `ماذا يمكنك فعله هنا؟`,
    `• 🔎 <b>ابحث فوراً:</b> اكتب اسم أي طائر أو رقمه (مثلاً: <code>رفراف</code> أو <code>18</code> أو <code>Flamingo</code>)`,
    `• 📸 <b>كاشف رَفيف البصري:</b> أرسل صورة أي طائر للتعرّف عليه فوراً`,
    `• 🎙 <b>كاشف رَفيف الصوتي:</b> أرسل تسجيلاً صوتياً لتغريدة طائر`,
    `• 🤖 <b>رَفيف AI:</b> اسأل أي سؤال علمي عن الطيور وتنوّعها ومواسمها`,
    ``,
    `🏛 <i>هيئة البيئة · إدارة البيئة بمحافظة مسندم · مركز البيئة بولاية دبا</i>`
  ].join('\n');

  await tgCall(token, 'sendMessage', {
    chat_id: chatId,
    text: welcome,
    parse_mode: 'HTML',
    reply_markup: mainMenuKeyboard()
  });
}

async function handleCallback(token, cb) {
  const chatId = cb?.message?.chat?.id;
  const data = String(cb?.data || '');
  if (!chatId) return;

  await tgCall(token, 'answerCallbackQuery', { callback_query_id: cb.id });

  if (data === 'menu:home') return handleWelcome(token, chatId);
  if (data === 'menu:groups') return sendGroupsMenu(token, chatId);
  if (data === 'menu:random') {
    const sp = KB.species[Math.floor(Math.random() * KB.species.length)];
    return sendBirdCard(token, chatId, sp);
  }
  if (data === 'menu:quiz') return sendQuiz(token, chatId);
  if (data === 'menu:stats') return sendStats(token, chatId);
  if (data === 'menu:identify') {
    return tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: '📸 <b>كاشف رَفيف الذكي</b>\n\nأرسل الآن مباشرة في هذه المحادثة:\n• <b>صورة طائر</b> (من كاميرتك أو ألبوم الصور)\n• أو <b>رسالة صوتية (Voice Note)</b> لصوت طائر\n\nوسيقوم كاشف رَفيف بتحليلها وتحديد النوع واللوحة العلمية فوراً!',
      parse_mode: 'HTML'
    });
  }

  if (data.startsWith('group:')) {
    const [, groupId, pageStr] = data.split(':');
    return sendGroupSpecies(token, chatId, groupId, parseInt(pageStr || '0', 10));
  }
  if (data.startsWith('bird:')) {
    const sp = findBirdByNumber(data.split(':')[1]);
    if (sp) return sendBirdCard(token, chatId, sp);
  }
  if (data.startsWith('plate:')) {
    const sp = findBirdByNumber(data.split(':')[1]);
    if (sp) return sendBirdPlate(token, chatId, sp);
  }
  if (data.startsWith('audio:')) {
    const sp = findBirdByNumber(data.split(':')[1]);
    if (sp) return sendBirdAudio(token, chatId, sp);
  }
  if (data.startsWith('info:')) {
    const sp = findBirdByNumber(data.split(':')[1]);
    if (sp) return sendBirdInfo(token, chatId, sp);
  }
  if (data.startsWith('quiz:')) {
    const [, ansNum, pickNum] = data.split(':');
    const ans = findBirdByNumber(ansNum);
    if (!ans) return;
    const correct = String(ansNum) === String(pickNum);
    const msg = correct
      ? `✅ <b>أحسنت! إجابة صحيحة!</b>\nهذا الطائر هو <b>${escHtml(ans.nameAr)}</b> (<i>${escHtml(ans.scientific)}</i>).`
      : `❌ <b>إجابة غير صحيحة</b>\nالطائر الصحيح هو <b>${escHtml(ans.nameAr)}</b> (<i>${escHtml(ans.scientific)}</i>).`;
    return tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: msg,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[
          { text: `🐦 بطاقة ${ans.nameAr}`, callback_data: `bird:${ans.number}` },
          { text: '🎯 سؤال جديد', callback_data: 'menu:quiz' }
        ]]
      }
    });
  }
}

module.exports = async function handler(req, res) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();

  if (req.method === 'GET') {
    const setup = req.query?.setup === '1' || req.query?.action === 'setWebhook';
    if (setup) {
      if (!token) {
        return res.status(400).json({
          ok: false,
          error: 'TELEGRAM_BOT_TOKEN is not set in Vercel Environment Variables yet.'
        });
      }
      const webhookUrl = `${VERCEL_BASE}/api/telegram`;
      const wh = await tgCall(token, 'setWebhook', {
        url: webhookUrl,
        allowed_updates: ['message', 'callback_query']
      });
      const cmds = await tgCall(token, 'setMyCommands', {
        commands: [
          { command: 'start', description: 'القائمة الرئيسية والترحيب' },
          { command: 'groups', description: 'تصفح مجموعات الطيور الخمس' },
          { command: 'bird', description: 'البحث عن طائر بالاسم أو الرقم (1–76)' },
          { command: 'random', description: 'اكتشف طائراً عشوائياً من دبا' },
          { command: 'quiz', description: 'اختبار سريع للتعرف على الطيور' },
          { command: 'stats', description: 'إحصائيات منصة رَفيف' },
          { command: 'help', description: 'طريقة استخدام بوت رَفيف' }
        ]
      });
      const me = await tgCall(token, 'getMe', {});
      return res.status(200).json({
        ok: Boolean(wh?.ok),
        bot: me?.result ? `@${me.result.username} (${me.result.first_name})` : null,
        webhookUrl,
        webhookResult: wh,
        commandsResult: cmds
      });
    }
    return res.status(200).json({
      service: 'RAFEF Telegram Bot Webhook',
      status: 'ready',
      telegramConfigured: Boolean(token),
      geminiConfigured: Boolean(geminiKey),
      speciesLoaded: KB.species.length,
      setupHint: token ? `${VERCEL_BASE}/api/telegram?setup=1` : 'Add TELEGRAM_BOT_TOKEN in Vercel Environment Variables first'
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!token) {
    return res.status(200).json({ ok: false, error: 'Missing TELEGRAM_BOT_TOKEN' });
  }

  try {
    const update = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

    if (update.callback_query) {
      await handleCallback(token, update.callback_query);
      return res.status(200).json({ ok: true });
    }

    const msg = update.message;
    if (!msg || !msg.chat?.id) {
      return res.status(200).json({ ok: true });
    }

    const chatId = msg.chat.id;

    // 1. Photo -> Vision Bird Identification
    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      const bestPhoto = msg.photo[msg.photo.length - 1];
      await handleMediaIdentify(token, chatId, 'image', bestPhoto.file_id, 'image/jpeg', geminiKey);
      return res.status(200).json({ ok: true });
    }

    // 2. Voice Note or Audio -> Audio Bird Identification
    if (msg.voice?.file_id) {
      await handleMediaIdentify(token, chatId, 'audio', msg.voice.file_id, msg.voice.mime_type || 'audio/ogg', geminiKey);
      return res.status(200).json({ ok: true });
    }
    if (msg.audio?.file_id) {
      await handleMediaIdentify(token, chatId, 'audio', msg.audio.file_id, msg.audio.mime_type || 'audio/mp3', geminiKey);
      return res.status(200).json({ ok: true });
    }

    // 3. Text & Commands
    const text = String(msg.text || '').trim();
    if (!text) return res.status(200).json({ ok: true });

    if (/^\/(start|help)(@\w+)?$/i.test(text)) {
      await handleWelcome(token, chatId);
    } else if (/^\/groups(@\w+)?$/i.test(text)) {
      await sendGroupsMenu(token, chatId);
    } else if (/^\/random(@\w+)?$/i.test(text)) {
      const sp = KB.species[Math.floor(Math.random() * KB.species.length)];
      await sendBirdCard(token, chatId, sp);
    } else if (/^\/quiz(@\w+)?$/i.test(text)) {
      await sendQuiz(token, chatId);
    } else if (/^\/stats(@\w+)?$/i.test(text)) {
      await sendStats(token, chatId);
    } else if (/^\/bird(@\w+)?(\s+.*)?$/i.test(text)) {
      const q = text.replace(/^\/bird(@\w+)?\s*/i, '').trim();
      if (!q) {
        await tgCall(token, 'sendMessage', {
          chat_id: chatId,
          text: 'اكتب رقم الطائر أو اسمه بعد الأمر، مثل:\n<code>/bird 18</code> أو <code>/bird رفراف</code>',
          parse_mode: 'HTML'
        });
      } else {
        await handleFreeQuestion(token, chatId, q, geminiKey);
      }
    } else {
      await handleFreeQuestion(token, chatId, text, geminiKey);
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Telegram webhook error:', err);
    return res.status(200).json({ ok: true });
  }
};
