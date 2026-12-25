/**
 * RAFEF DIBBA AI ASSISTANT (رَفيف AI) — Vercel Serverless API
 * Zero-dependency Node.js handler serving:
 *   GET  /api/health
 *   GET  /api/analytics
 *   GET  /api/references
 *   POST /api/chat           (Gemini 2.5 Flash + Multi-turn Memory + Verified RAFEF DIBBA RAG)
 *   POST /api/identify-image (Gemini 2.5 Flash Multimodal Vision + Local DB Cross-check)
 *   POST /api/analyze-audio
 */
const fs = require('node:fs');
const path = require('node:path');

const KB = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'knowledge/knowledge-index.json'), 'utf8')
);

const ALLOWED_ORIGINS = [
  'https://dibbawetlands.github.io',
  'https://alabidi7000-rgb.github.io'
];

function isOriginAllowed(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.(vercel\.app|run\.app|cloud\.run)$/i.test(origin)) return true;
  return false;
}

function setCors(res, origin) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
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

const STOP_WORDS = new Set([
  'ما', 'هي', 'هو', 'هل', 'في', 'من', 'عن', 'على', 'الى', 'مع', 'بين', 'هذا', 'هذه',
  'التي', 'الذي', 'ان', 'او', 'و', 'الفرق', 'مقارنه', 'قارن', 'طيور', 'طائر',
  'دبا', 'ولايه', 'عمان', 'سلطنه', 'اعطني', 'اخبرني', 'اريد', 'كيف', 'متى', 'اين', 'كم',
  'the', 'is', 'are', 'of', 'in', 'to', 'and', 'vs', 'compare', 'bird', 'birds', 'dibba'
]);

function searchSpecies(query, limit = 6) {
  const qNorm = normalizeAr(query);
  const tokens = qNorm.split(' ').filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  if (!tokens.length) return [];

  const scored = KB.species.map((sp) => {
    let score = 0;
    const nameArN = normalizeAr(sp.nameAr);
    const altN = normalizeAr(sp.altNames || '');
    const sciN = normalizeAr(sp.scientific);
    const enN = normalizeAr(sp.nameEn);
    const famN = normalizeAr(sp.family);

    if (qNorm.includes(nameArN) && nameArN.length >= 4) score += 25;
    if (qNorm.includes(sciN)) score += 30;
    if (qNorm.includes(enN)) score += 25;

    for (const tok of tokens) {
      if (nameArN.includes(tok)) score += 10;
      else if (altN.includes(tok)) score += 8;
      else if (sciN.includes(tok) || enN.includes(tok)) score += 9;
      else if (famN.includes(tok)) score += 5;
      else if (sp._search.includes(tok)) score += 2;
    }
    return { sp, score };
  }).filter((x) => x.score > 0);

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.sp);
}

function pickRefs(ids) {
  return ids.map((id) => KB.references.find((r) => r.id === id)).filter(Boolean);
}

function computeAnalytics() {
  const totalSpecies = KB.species.length;
  const withPlates = KB.species.filter((b) => Boolean(b.plate)).length;
  const withAudio = KB.species.filter((b) => Boolean(b.audio)).length;
  const byGroup = KB.groups.map((g) => ({
    id: g.id,
    label: g.label,
    count: KB.species.filter((b) => b.group === g.id).length
  }));
  const iucnMap = {};
  const familyMap = {};
  const residencyMap = {};
  const monthlyField = Array(12).fill(0);
  const monthlyExpected = Array(12).fill(0);

  for (const b of KB.species) {
    iucnMap[b.iucnCode || 'LC'] = (iucnMap[b.iucnCode || 'LC'] || 0) + 1;
    familyMap[b.family || 'غير محدد'] = (familyMap[b.family || 'غير محدد'] || 0) + 1;
    residencyMap[b.statusKey || 'other'] = (residencyMap[b.statusKey || 'other'] || 0) + 1;
    (b.months || []).forEach((v, idx) => {
      if (v === 2) monthlyField[idx] += 1;
      else if (v === 1) monthlyExpected[idx] += 1;
    });
  }

  const threatened = KB.species
    .filter((b) => ['nt', 'vu', 'en', 'cr'].includes(b.iucnLevel))
    .map((b) => ({ id: b.id, number: b.number, nameAr: b.nameAr, scientific: b.scientific, iucnCode: b.iucnCode, iucnLabel: b.iucnLabel }));

  return {
    updatedAt: KB.generatedAt,
    source: 'قاعدة بيانات رَفيف دِبّا (data.js)',
    totalSpecies,
    withPlates,
    withAudio,
    byGroup,
    iucn: iucnMap,
    threatened,
    residency: residencyMap,
    monthly: KB.monthsAr.map((m, i) => ({
      month: m,
      fieldRecordsSpecies: monthlyField[i],
      expectedSpecies: monthlyExpected[i]
    })),
    annualArchive: KB.observationsArchive
  };
}

function classifyDomain(qNorm) {
  if (/(2023|2024|2025|2026|احصا|عدد الانواع|عدد الافراد|سجلات الرصد|تحليل بيانات|الاكثر تسجيلا|موسميه التواجد)/.test(qNorm)) return 'analytics';
  if (/(فرق|قارن|مقارن|مقابل|يشبه|تمييز|شبه)/.test(qNorm)) return 'comparison';
  if (/(موئل|موائل|قرم|خور|اخوار|شاطئ|سبخ|طين|رطب|بحر|تهديد|حمايه البيئ|لافقار|قشري)/.test(qNorm)) return 'habitats';
  if (/(صوت|نداء|تغريد|تسجيل|اصوات)/.test(qNorm)) return 'audio';
  if (/(اختبار|سؤال|غريب|حقيقه|منقار|ارجل|اجنح|تعليم|طلاب|بسط)/.test(qNorm)) return 'educational';
  return 'species';
}

function buildGroundedResponse(question, modeHint) {
  const qNorm = normalizeAr(question);
  const domain = modeHint && modeHint !== 'auto' ? modeHint : classifyDomain(qNorm);
  const matched = searchSpecies(question, 6);
  const analytics = computeAnalytics();

  if (domain === 'comparison' && matched.length >= 2) {
    const [a, b] = matched;
    const matchedComp = KB.comparisons.find((c) =>
      (c.speciesA === a.id && c.speciesB === b.id) || (c.speciesA === b.id && c.speciesB === a.id)
    );
    return {
      domain: 'comparison',
      title: matchedComp ? matchedComp.title : `مقارنة علمية: ${a.nameAr} مقابل ${b.nameAr}`,
      localStatus: matchedComp ? 'مرصود وموثق في دليل رَفيف دِبّا' : 'مقارنة مستخلصة من قاعدة بيانات رَفيف دِبّا',
      summary: matchedComp ? matchedComp.guideText : `مقارنة بين ${a.nameAr} (${a.scientific}) و${b.nameAr} (${b.scientific}).`,
      details: [`${a.nameAr}: ${a.description}`, `${b.nameAr}: ${b.description}`],
      table: {
        headers: ['المعيار', `${a.nameAr} (#${a.number})`, `${b.nameAr} (#${b.number})`],
        rows: [
          ['الاسم العلمي', a.scientific, b.scientific],
          ['الطول', a.length, b.length],
          ['الفصيلة', a.family, b.family],
          ['حالة التواجد في دبا', a.residency, b.residency],
          ['حالة الحفظ (IUCN)', `${a.iucnLabel} (${a.iucnCode})`, `${b.iucnLabel} (${b.iucnCode})`],
          ['الغذاء', a.diet, b.diet]
        ]
      },
      matchedSpecies: [a, b].map((s) => ({ id: s.id, number: s.number, nameAr: s.nameAr, nameEn: s.nameEn, scientific: s.scientific, photo: s.photo })),
      references: pickRefs(['rafef-dibba-guide', 'avilist', 'cornell']),
      updatedAt: KB.generatedAt
    };
  }

  if (domain === 'analytics') {
    return {
      domain: 'analytics',
      title: 'تحليل بيانات قاعدة رَفيف دِبّا',
      localStatus: 'بيانات فعلية من قاعدة رَفيف دِبّا (بدون تقديرات افتراضية)',
      summary: `تضم قاعدة بيانات رَفيف دِبّا حالياً ${analytics.totalSpecies} نوعاً موثقاً، منها ${analytics.withPlates} لوحة تعرف و${analytics.withAudio} تسجيلاً صوتياً موثقاً.`,
      details: [
        `توزيع المجموعات: ${analytics.byGroup.map((g) => `${g.label} (${g.count})`).join(' · ')}.`,
        `الأنواع القريبة/المعرضة للخطر (NT/VU): ${analytics.threatened.length} أنواع.`,
        `قيود البيانات السنوية: ${analytics.annualArchive.noteAr}`
      ],
      table: {
        headers: ['المجموعة', 'عدد الأنواع الموثّقة'],
        rows: analytics.byGroup.map((g) => [g.label, String(g.count)])
      },
      matchedSpecies: [],
      references: pickRefs(['rafef-dibba-guide', 'iucn', 'oman-birds', 'ebird']),
      updatedAt: KB.generatedAt
    };
  }

  if (domain === 'habitats') {
    return {
      domain: 'habitats',
      title: 'الموائل الساحلية والأراضي الرطبة في ولاية دبا',
      localStatus: 'موثّق ضمن بيئات ولاية دبا + مرجع رامسار',
      summary: 'تتنوّع بيئات دبا الساحلية بين الأخوار الهادئة وأشجار القرم والمسطحات المدّية وتجمعات المياه المعالجة والسدود والحواف الصخرية.',
      details: KB.habitats.map((h) => `${h.title}: ${h.desc}`),
      matchedSpecies: matched.slice(0, 4).map((s) => ({ id: s.id, number: s.number, nameAr: s.nameAr, nameEn: s.nameEn, scientific: s.scientific, photo: s.photo })),
      references: pickRefs(['rafef-dibba-guide', 'ramsar', 'birdlife']),
      updatedAt: KB.generatedAt
    };
  }

  if (matched.length > 0) {
    const sp = matched[0];
    const fieldMonths = (sp.months || []).map((v, i) => (v === 2 ? KB.monthsAr[i] : null)).filter(Boolean);
    return {
      domain: 'species',
      title: `${sp.nameAr} — ${sp.nameEn} (${sp.scientific})`,
      localStatus: 'مرصود وموثّق في قاعدة بيانات رَفيف دِبّا',
      summary: sp.description,
      details: [
        `الفصيلة: ${sp.family} · الطول: ${sp.length} · حالة الحفظ: ${sp.iucnLabel} (${sp.iucnCode})`,
        `حالة التواجد في دبا: ${sp.residency}`,
        `أشهر السجل الميداني (${fieldMonths.length}): ${fieldMonths.join('، ') || 'غير محدد'}`,
        `الغذاء: ${sp.diet}`
      ],
      matchedSpecies: matched.slice(0, 3).map((s) => ({ id: s.id, number: s.number, nameAr: s.nameAr, nameEn: s.nameEn, scientific: s.scientific, photo: s.photo })),
      references: pickRefs(['rafef-dibba-guide', 'avilist', 'iucn', 'birdlife', 'oman-birds']),
      updatedAt: KB.generatedAt
    };
  }

  return {
    domain: 'general',
    title: 'رَفيف AI — قاعدة المعرفة',
    localStatus: 'غير متوفر في قاعدة البيانات الحالية (55 نوعاً)',
    summary: 'لم يُعثر على تطابق مباشر لهذا الاستعلام ضمن الأنواع الـ 55 الموثّقة حالياً في قاعدة بيانات رَفيف دِبّا.',
    details: [],
    matchedSpecies: [],
    references: pickRefs(['rafef-dibba-guide', 'oman-birds', 'avilist', 'iucn', 'ebird']),
    updatedAt: KB.generatedAt
  };
}

async function enhanceWithGemini(question, grounded, history, apiKey, model) {
  if (!apiKey) return null;
  const sys = `أنت "رَفيف AI | RAFEF DIBBA AI ASSISTANT"، المساعد العلمي الذكي لمنصة ومشروع رَفيف دِبّا المتخصص في الطيور والحياة الفطرية والبيئات الساحلية والأراضي الرطبة في ولاية دبا بسلطنة عُمان.
الجهة التابعة لها المنصة: يتبع مشروع رَفيف دِبّا «إدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا».

أسلوبك في الإجابة:
- أجب بأسلوب محادثة طبيعي، سلس، وعلمي غني بالفائدة (مثل ChatGPT / Gemini) بلغة عربية فصحى واضحة وسهلة الفهم، وليس كمجرد نسخ لبطاقات جافة.
- افهم سياق المحادثة السابقة بالكامل (فإذا قال المستخدم «معلومات عنها» أو «متى أراها؟» فافهم أنه يقصد الطائر أو الموضوع الذي دار عنه الحديث للتو).
- اكتب الاسم العلمي باللاتينية والاسم الإنجليزي بجانب الاسم العربي عند ذكر أي نوع.
- اعتمد أولاً على البيانات الموثّقة من قاعدة بيانات رَفيف دِبّا المرفقة في السياق، وأثرِ الإجابة بمعلومات علمية دقيقة في علم الطيور وسلوكها وموائلها مع التمييز الصريح بين:
  1) ما هو مرصود وموثّق في ولاية دبا (ضمن الـ ${KB.species.length} نوعاً الحالية).
  2) ما هو معروف علمياً بشكل عام عن الطائر أو سلوكه أو بيئته.
- ممنوع اختلاق مراجع أو أرقام رصد سنوية (سجلات 2023–2026 غير محمّلة بعد).
- نظّم إجابتك بفقرات واضحة ونقاط مختصرة مفيدة.`;

  const dibbaListSummary = KB.species
    .map((s) => `#${s.number} ${s.nameAr} (${s.scientific}): ${s.residency}`)
    .join(' | ');

  const contextMsg = `السياق الموثّق من قاعدة بيانات رَفيف دِبّا (${KB.species.length} نوعاً — تابع لإدارة البيئة بمحافظة مسندم — مركز البيئة بولاية دبا):
- قائمة الأنواع الموثّقة في دبا: ${dibbaListSummary}
- أقرب النتائج للسؤال: ${JSON.stringify({
    title: grounded.title,
    localStatus: grounded.localStatus,
    summary: grounded.summary,
    details: grounded.details
  })}`;

  const contents = [];
  if (Array.isArray(history)) {
    for (const turn of history.slice(-8)) {
      if (!turn || !turn.text) continue;
      contents.push({
        role: turn.role === 'model' ? 'model' : 'user',
        parts: [{ text: String(turn.text).slice(0, 1500) }]
      });
    }
  }
  contents.push({
    role: 'user',
    parts: [{ text: `${question}\n\n[سياق مرجعي داخلي للنظام — وظّفه في إجابة طبيعية مفيدة]\n${contextMsg}` }]
  });

  const modelsToTry = [model, 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest']
    .filter((v, i, a) => v && a.indexOf(v) === i);

  let lastErr = '';
  for (const m of modelsToTry) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sys }] },
            contents,
            generationConfig: { temperature: 0.35, maxOutputTokens: 1400 }
          })
        }
      );
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) return { text, modelUsed: m };
      } else {
        const errBody = await resp.text().catch(() => '');
        lastErr = `${m}:HTTP_${resp.status}:${errBody.slice(0, 140)}`;
      }
    } catch (e) {
      lastErr = `${m}:NET:${e.message}`;
    }
  }
  return { text: null, error: lastErr };
}

const SCI_SYNONYMS_TO_DB = {
  'larus ridibundus': 'chroicocephalus ridibundus',
  'sterna bengalensis': 'thalasseus bengalensis',
  'sterna bergii': 'thalasseus bergii',
  'sterna sandvicensis': 'thalasseus sandvicensis',
  'sterna anaethetus': 'onychoprion anaethetus',
  'sterna saundersi': 'sternula saundersi',
  'philomachus pugnax': 'calidris pugnax',
  'spatula clypeata': 'anas clypeata',
  'anas querquedula': 'spatula querquedula',
  'anthropoides virgo': 'grus virgo',
  'leucocarbo nigrogularis': 'phalacrocorax nigrogularis',
  'ardea ibis': 'bubulcus ibis',
  'casmerodius albus': 'ardea alba'
};

function findDibbaSpecies(scientific, nameAr) {
  if (scientific) {
    const clean = String(scientific).trim().toLowerCase();
    const mapped = SCI_SYNONYMS_TO_DB[clean] || clean;
    const exact = KB.species.find((s) => s.scientific.toLowerCase() === mapped || s.scientific.toLowerCase() === clean);
    if (exact) return exact;
  }
  if (nameAr) {
    const n = normalizeAr(nameAr);
    const hit = KB.species.find((s) => normalizeAr(s.nameAr) === n);
    if (hit) return hit;
  }
  return null;
}

async function fetchExternalBirdPhoto(scientific, nameEn) {
  const queries = [scientific, nameEn].filter(Boolean);
  for (const q of queries) {
    try {
      const slug = String(q).trim().replace(/\s+/g, '_');
      const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(slug)}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3200);
      const r = await fetch(url, {
        headers: { 'User-Agent': 'RafefDibba/1.0 (https://dibbawetlands.github.io)' },
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!r.ok) continue;
      const d = await r.json();
      if (d && d.thumbnail && d.thumbnail.source) {
        return {
          photoUrl: d.thumbnail.source,
          fullPhotoUrl: d.originalimage?.source || d.thumbnail.source,
          sourceUrl: d.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(slug)}`,
          sourceLabel: 'Wikipedia / Wikimedia Commons'
        };
      }
    } catch {
      // ignore timeout or network failure
    }
  }
  return null;
}

async function enrichIdentifyCandidates(parsed) {
  const localHit = findDibbaSpecies(parsed.scientific, parsed.nameAr);

  const primaryExtPromise = (!localHit && parsed.canIdentify)
    ? fetchExternalBirdPhoto(parsed.scientific, parsed.nameEn)
    : Promise.resolve(null);

  const altPromises = Array.isArray(parsed.alternatives)
    ? parsed.alternatives.slice(0, 3).map(async (alt) => {
        const hit = findDibbaSpecies(alt.scientific, alt.nameAr);
        if (hit) {
          return {
            ...alt,
            dibbaMatch: { id: hit.id, number: hit.number, nameAr: hit.nameAr, photo: hit.photo, residency: hit.residency },
            externalPhoto: null
          };
        }
        const ext = await fetchExternalBirdPhoto(alt.scientific, alt.nameEn);
        return {
          ...alt,
          dibbaMatch: null,
          externalPhoto: ext
        };
      })
    : [];

  const [primaryExt, resolvedAlts] = await Promise.all([primaryExtPromise, Promise.all(altPromises)]);
  const enriched = { ...parsed };
  if (primaryExt) enriched.externalPhoto = primaryExt;
  if (resolvedAlts.length) enriched.alternatives = resolvedAlts;
  return { localHit, enrichedParsed: enriched };
}

function buildLocalStatus(localHit, totalSp) {
  return localHit
    ? {
        recordedInDibba: true,
        id: localHit.id,
        number: localHit.number,
        nameAr: localHit.nameAr,
        scientific: localHit.scientific,
        photo: localHit.photo,
        audio: localHit.audio,
        residency: localHit.residency,
        iucnLabel: localHit.iucnLabel,
        iucnCode: localHit.iucnCode
      }
    : {
        recordedInDibba: false,
        note: `النوع المقترح غير مدرج ضمن الأنواع الـ ${totalSp} الموثّقة حالياً في قاعدة بيانات رَفيف دِبّا.`
      };
}

async function callGeminiMultimodal(promptText, inlineData, apiKey, customModels) {
  const modelsToTry = customModels || ['gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-flash-latest'];
  let raw = null;
  let modelUsed = null;
  const errs = [];

  for (const m of modelsToTry) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 14000);
      try {
        const genCfg = {
          temperature: 0.15,
          maxOutputTokens: 1100,
          responseMimeType: 'application/json'
        };
        if (/2\.5-flash|flash-latest|flash-lite/.test(m)) {
          genCfg.thinkingConfig = { thinkingBudget: 0 };
        }
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: promptText }, { inlineData }] }],
              generationConfig: genCfg
            })
          }
        );
        if (!resp.ok) {
          clearTimeout(timer);
          const errTxt = await resp.text().catch(() => '');
          errs.push(`${m}:HTTP_${resp.status}:${errTxt.slice(0, 80)}`);
          if (resp.status === 503 && attempt === 0) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          break;
        }
        raw = await resp.json();
        clearTimeout(timer);
        modelUsed = m;
        break;
      } catch (e) {
        clearTimeout(timer);
        errs.push(`${m}:${e.message}`);
        break;
      }
    }
    if (raw) break;
  }
  return { raw, modelUsed, errs };
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || '';
  setCors(res, origin);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
  const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  const route = String(req.query?.route || '').replace(/^\/+|\/+$/g, '');

  try {
    if (req.method === 'GET' && (!route || route === 'health')) {
      res.status(200).json({
        service: 'RAFEF DIBBA AI ASSISTANT (رَفيف AI)',
        status: 'ok',
        buildTag: '20261225-fast-audio',
        speciesCount: KB.species.length,
        comparisonsCount: KB.comparisons.length,
        referencesCount: KB.references.length,
        geminiConfigured: Boolean(GEMINI_API_KEY),
        visionReady: Boolean(GEMINI_API_KEY),
        audioClassifierReady: Boolean(GEMINI_API_KEY),
        annualArchiveLoaded: KB.observationsArchive.records.length > 0,
        updatedAt: KB.generatedAt
      });
      return;
    }

    if (req.method === 'GET' && route === 'analytics') {
      res.status(200).json(computeAnalytics());
      return;
    }

    if (req.method === 'GET' && route === 'references') {
      res.status(200).json({ updatedAt: KB.generatedAt, references: KB.references });
      return;
    }

    if (req.method === 'POST' && route === 'chat') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const question = String(body.question || '').trim().slice(0, 1200);
      const history = Array.isArray(body.history) ? body.history : [];
      if (!question) {
        res.status(400).json({ error: 'يرجى كتابة سؤال علمي واضح.' });
        return;
      }
      const retrievalQuery = question.length < 28 && history.length
        ? `${history.slice(-2).map((h) => h.text || '').join(' ')} ${question}`
        : question;
      const grounded = buildGroundedResponse(retrievalQuery, body.mode || 'auto');
      let aiNarrative = null;
      let modelUsed = null;
      let geminiDiagnostic = null;
      try {
        const gRes = await enhanceWithGemini(question, grounded, history, GEMINI_API_KEY, GEMINI_MODEL);
        if (gRes && gRes.text) {
          aiNarrative = gRes.text;
          modelUsed = gRes.modelUsed;
        } else if (gRes && gRes.error) {
          geminiDiagnostic = gRes.error;
        }
      } catch (e) {
        geminiDiagnostic = e.message;
      }
      res.status(200).json({
        ...grounded,
        aiNarrative,
        modelUsed,
        geminiDiagnostic,
        engineMode: aiNarrative ? 'gemini_rag' : 'grounded_local_rag'
      });
      return;
    }

    if (req.method === 'POST' && route === 'identify-image') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const { imageBase64, mimeType, notes, habitat } = body;
      const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
      if (!imageBase64 || !allowedMimes.includes(mimeType)) {
        res.status(400).json({ error: 'يرجى رفع صورة صالحة بصيغة JPG أو PNG أو WEBP.' });
        return;
      }
      if (!GEMINI_API_KEY) {
        res.status(200).json({
          status: 'vision_api_key_required',
          title: 'خدمة التعرف البصري بانتظار مفتاح GEMINI_API_KEY',
          message: 'يرجى إضافة GEMINI_API_KEY في إعدادات Environment Variables على Vercel لتفعيل تحليل الصور.',
          disclaimer: 'تنبيه علمي: التعرف البصري مساعدة مبدئية ولا يُعد سجل رصد ميداني مؤكداً.',
          references: pickRefs(['rafef-dibba-guide', 'cornell', 'avilist'])
        });
        return;
      }
      const visionPrompt = `أنت خبير عالمي في علم الطيور والتعرّف البصري (على غرار تطبيق Picture Bird وMerlin Bird ID) ومتخصص في طيور سلطنة عُمان وشبه الجزيرة العربية والعالم.
حلّل الصورة المرفقة بدقة علمية عالية.
الموئل المذكور من الراصد: ${habitat || 'غير محدد'}.
ملاحظات إضافية: ${notes || 'لا توجد'}.

أجب بصيغة JSON صالحة فقط بدون أي markdown أو نص خارج JSON وفق البنية التالية بدقة:
{
  "canIdentify": true,
  "isBird": true,
  "nameAr": "الاسم العربي المعتمد للنوع الأرجح",
  "nameEn": "English Common Name",
  "scientific": "Genus species",
  "family": "اسم الفصيلة بالعربية والإنجليزية",
  "order": "اسم الرتبة بالعربية",
  "confidence": "مرتفعة أو متوسطة أو منخفضة",
  "confidencePercent": 92,
  "plumageStage": "بالغ متكاثر / بالغ غير متكاثر / يافع / غير محدد",
  "quickSummary": "وصف موجز وشيّق للطائر وأبرز ما يميّزه في الصورة (جملتان)",
  "diagnosticBreakdown": [
    { "partAr": "المنقار", "observationAr": "وصف دقيق لشكل ولون المنقار الظاهر في الصورة" },
    { "partAr": "الرأس والعين", "observationAr": "وصف نمط الرأس والعين والرقبة" },
    { "partAr": "الريش والجناحان", "observationAr": "وصف ألوان الظهر والصدر والأجنحة" },
    { "partAr": "الأرجل والذيل", "observationAr": "وصف الأرجل أو الذيل إذا ظهرا في الصورة" }
  ],
  "diagnosticMarks": ["علامة تشخيصية مختصرة 1", "علامة 2", "علامة 3"],
  "alternatives": [
    {
      "nameAr": "اسم نوع بديل مشابه",
      "nameEn": "Alternative Name",
      "scientific": "Genus species",
      "confidencePercent": 15,
      "whyDiffers": "سبب استبعاده أو الفرق الدقيق بينه وبين النوع الأرجح"
    }
  ],
  "distinctionNotes": "نصيحة ميدانية عملية للتمييز بينه وبين أقرب الأنواع المشابهة",
  "photoQualityNote": "ملاحظة موجزة عن وضوح الصورة وزاويتها"
}
قواعد صارمة:
- إذا لم تكن الصورة لطائر أو كانت شديدة الضبابية بحيث يستحيل التعرّف، اجعل canIdentify=false وconfidencePercent=0 واشرح السبب في photoQualityNote ولا تخمّن نوعاً عشوائياً.
- أعطِ confidencePercent واقعياً (بين 0 و99).
- اذكر حتى 2 إلى 3 احتمالات بديلة واقعية (alternatives) إذا كانت هناك أنواع قريبة الشكل.`;

      const { raw, modelUsed } = await callGeminiMultimodal(visionPrompt, { mimeType, data: imageBase64 }, GEMINI_API_KEY);
      if (!raw) {
        res.status(502).json({ error: 'تعذر الاتصال بخدمة الرؤية الحاسوبية حالياً. يرجى المحاولة بعد لحظات.' });
        return;
      }
      const txt = raw?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      let parsed = {};
      try {
        const cleaned = txt.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
        parsed = JSON.parse(cleaned);
      } catch {
        parsed = { canIdentify: false, photoQualityNote: 'تعذر قراءة استجابة النموذج بشكل منظم. يرجى تجربة صورة أوضح.' };
      }
      const { localHit, enrichedParsed } = await enrichIdentifyCandidates(parsed);
      res.status(200).json({
        status: 'identified',
        mode: 'image',
        modelUsed,
        result: enrichedParsed,
        localDatabaseStatus: buildLocalStatus(localHit, KB.species.length),
        disclaimer: 'تنبيه علمي إلزامي: التعرف البصري بالذكاء الاصطناعي هو مساعدة تشخيصية مبدئية فقط، ولا يُعد سجل رصد ميداني مؤكداً في دبا إلا بعد التحقق العلمي.',
        references: pickRefs(['rafef-dibba-guide', 'avilist', 'cornell', 'oman-birds'])
      });
      return;
    }

    if (req.method === 'POST' && route === 'identify-audio') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const { audioBase64, mimeType: rawMime, notes, habitat } = body;
      const cleanMime = String(rawMime || '').split(';')[0].trim().toLowerCase();
      const mimeMap = {
        'audio/webm': 'audio/webm',
        'audio/mp4': 'audio/mp4',
        'audio/m4a': 'audio/mp4',
        'audio/x-m4a': 'audio/mp4',
        'audio/mpeg': 'audio/mp3',
        'audio/mp3': 'audio/mp3',
        'audio/wav': 'audio/wav',
        'audio/x-wav': 'audio/wav',
        'audio/ogg': 'audio/ogg',
        'audio/aac': 'audio/aac',
        'audio/flac': 'audio/flac'
      };
      const geminiMime = mimeMap[cleanMime];
      if (!audioBase64 || !geminiMime) {
        res.status(400).json({ error: 'يرجى تسجيل صوت أو رفع ملف صوتي صالح (MP3 / WAV / M4A / OGG / WEBM).' });
        return;
      }
      const approxBytes = Math.ceil((audioBase64.length * 3) / 4);
      if (approxBytes > 4.2 * 1024 * 1024) {
        res.status(413).json({ error: 'حجم الملف الصوتي كبير جداً. جرّب تسجيلاً أقصر (10–25 ثانية، أقل من 4 ميجابايت).' });
        return;
      }
      if (approxBytes < 1000) {
        res.status(400).json({ error: 'التسجيل الصوتي قصير جداً أو فارغ. يرجى التسجيل لمدة 3 ثوانٍ على الأقل.' });
        return;
      }
      if (!GEMINI_API_KEY) {
        res.status(503).json({ error: 'خدمة التحليل الصوتي غير مفعّلة على الخادم حالياً.' });
        return;
      }

      const audioPrompt = `أنت خبير عالمي في علم أصوات الطيور (Bioacoustics) والتعرّف الصوتي على الطيور (على غرار Merlin Sound ID وBirdNET) ومتخصص في طيور سلطنة عُمان وشبه الجزيرة العربية والعالم.
استمع بتركيز للتسجيل الصوتي المرفق وحلّل النداءات والأصوات الطيرية فيه بدقة علمية.
الموئل المذكور من الراصد: ${habitat || 'غير محدد'}.
ملاحظات إضافية: ${notes || 'لا توجد'}.

أجب بصيغة JSON صالحة فقط بدون أي markdown أو نص خارج JSON وفق البنية التالية بدقة:
{
  "canIdentify": true,
  "hasBirdSound": true,
  "nameAr": "الاسم العربي المعتمد للنوع الأرجح",
  "nameEn": "English Common Name",
  "scientific": "Genus species",
  "family": "اسم الفصيلة بالعربية والإنجليزية",
  "order": "اسم الرتبة بالعربية",
  "confidence": "مرتفعة أو متوسطة أو منخفضة",
  "confidencePercent": 84,
  "callTypeAr": "نداء طيران / نداء تواصل / تغريد / نداء خطر / صرخة ساحلية",
  "quickSummary": "وصف موجز وواضح للصوت المسموع وسبب ترجيح هذا النوع (جملتان)",
  "acousticBreakdown": [
    { "partAr": "نوع النداء", "observationAr": "هل هو نداء طيران أم تغريد أم نداء خطر أم نداء تواصل؟" },
    { "partAr": "طبقة الصوت والنبرة", "observationAr": "وصف التردد والنبرة (حاد، صفيري، مبحوح، خشِن، رقيق)" },
    { "partAr": "الإيقاع والوتيرة", "observationAr": "وصف تكرار المقاطع والفاصل الزمني وطول النداء" },
    { "partAr": "وضوح التسجيل والبيئة", "observationAr": "مدى وضوح صوت الطائر مقارنة بضوضاء الرياح أو الأمواج أو الأصوات المتداخلة" }
  ],
  "alternatives": [
    {
      "nameAr": "اسم نوع بديل مشابه الصوت",
      "nameEn": "Alternative Bird Name",
      "scientific": "Genus species",
      "confidencePercent": 18,
      "whyDiffers": "الفرق الصوتي الدقيق بين نداء هذا النوع والنوع الأرجح"
    }
  ],
  "distinctionNotes": "نصيحة ميدانية عملية للتمييز الصوتي بين هذا الطائر وأقرب الأنواع المشابهة",
  "audioQualityNote": "ملاحظة موجزة عن جودة التسجيل أو سبب عدم إمكانية التحديد إن تعذّر ذلك"
}
قواعد علمية صارمة:
- إذا كان التسجيل صامتاً أو يحتوي فقط على ضوضاء رياح أو كلام بشري أو سيارات أو كان صوت الطائر ضعيفاً جداً أو متداخلاً بحيث لا يمكن الترجيح بمسؤولية، اجعل canIdentify=false وconfidencePercent=0 واشرح السبب بوضوح في audioQualityNote ولا تخمّن نوعاً عشوائياً.
- أعطِ confidencePercent واقعياً (غالباً أقل من التعرف بالصورة إذا كان هناك ضوضاء خلفية).
- اذكر حتى 2 إلى 3 احتمالات بديلة مشابهة الصوت في alternatives.`;

      const { raw, modelUsed } = await callGeminiMultimodal(audioPrompt, { mimeType: geminiMime, data: audioBase64 }, GEMINI_API_KEY);
      if (!raw) {
        res.status(502).json({ error: 'تعذر الاتصال بخدمة التحليل الصوتي حالياً. يرجى المحاولة بعد لحظات.' });
        return;
      }
      const txt = raw?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      let parsed = {};
      try {
        const cleaned = txt.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
        parsed = JSON.parse(cleaned);
      } catch {
        parsed = { canIdentify: false, audioQualityNote: 'تعذر قراءة نتيجة التحليل الصوتي بشكل منظم. يرجى تجربة تسجيل أوضح.' };
      }
      const { localHit, enrichedParsed } = await enrichIdentifyCandidates(parsed);
      res.status(200).json({
        status: 'identified',
        mode: 'audio',
        modelUsed,
        result: enrichedParsed,
        localDatabaseStatus: buildLocalStatus(localHit, KB.species.length),
        disclaimer: 'تنبيه علمي إلزامي: التعرف الصوتي بالذكاء الاصطناعي هو مؤشر تشخيصي مساعد فقط، ويُنصح بمقارنته مع التسجيلات المرجعية الموثّقة (Xeno-canto) ولا يُعد سجل رصد ميداني مؤكداً في دبا إلا بعد التحقق العلمي.',
        references: pickRefs(['rafef-dibba-guide', 'xeno-canto', 'cornell', 'avilist'])
      });
      return;
    }

    if (req.method === 'POST' && route === 'transcribe-audio') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const { audioBase64, mimeType: rawMime } = body;
      const cleanMime = String(rawMime || '').split(';')[0].trim().toLowerCase();
      const mimeMap = {
        'audio/webm': 'audio/webm',
        'audio/mp4': 'audio/mp4',
        'audio/m4a': 'audio/mp4',
        'audio/x-m4a': 'audio/mp4',
        'audio/mpeg': 'audio/mp3',
        'audio/mp3': 'audio/mp3',
        'audio/wav': 'audio/wav',
        'audio/x-wav': 'audio/wav',
        'audio/ogg': 'audio/ogg',
        'audio/aac': 'audio/aac'
      };
      const geminiMime = mimeMap[cleanMime];
      if (!audioBase64 || !geminiMime) {
        res.status(400).json({ error: 'صيغة الصوت غير مدعومة.' });
        return;
      }
      if (!GEMINI_API_KEY) {
        res.status(503).json({ error: 'خدمة تحويل الصوت إلى نص غير مفعّلة حالياً.' });
        return;
      }
      const prompt = 'حوّل الكلام المسموع في هذا التسجيل الصوتي إلى نص عربي واضح ودقيق (أو إنجليزي إن كان المتحدث يتكلم بالإنجليزية). أجب بصيغة JSON فقط بدون markdown: {"transcript":"النص المنطوق فقط بدون أي تعليق أو شرح"}. إذا لم يوجد كلام واضح أعد {"transcript":""}.';
      const { raw } = await callGeminiMultimodal(prompt, { mimeType: geminiMime, data: audioBase64 }, GEMINI_API_KEY);
      if (!raw) {
        res.status(502).json({ error: 'تعذر تحويل الصوت إلى نص حالياً.' });
        return;
      }
      const txt = raw?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      let transcript = '';
      try {
        const cleaned = txt.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
        transcript = String(JSON.parse(cleaned).transcript || '').trim();
      } catch {
        transcript = '';
      }
      res.status(200).json({ transcript });
      return;
    }

    if (req.method === 'POST' && route === 'analyze-audio') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      res.status(200).json({
        status: 'audio_ready',
        title: 'خدمة التعرّف الصوتي مفعّلة في كاشف رَفيف',
        message: 'يمكنك الآن تسجيل صوت الطائر مباشرة أو رفع ملف صوتي عبر صفحة كاشف رَفيف (identify.html).',
        fileName: String(body.fileName || '').slice(0, 120),
        availableReferenceCalls: KB.species.filter((s) => Boolean(s.audio)).length,
        references: pickRefs(['rafef-dibba-guide', 'xeno-canto', 'cornell'])
      });
      return;
    }

    res.status(404).json({ error: 'Endpoint not found' });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
};
