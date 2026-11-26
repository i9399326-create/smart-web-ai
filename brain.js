const STORE_MEM = "gh_pages_ai_memory_v1";
const STORE_KB = "gh_pages_ai_custom_kb_v1";

const STOP_WORDS = new Set([
  "и", "в", "во", "на", "по", "с", "со", "к", "ко", "из", "за", "для", "от", "до",
  "о", "об", "обо", "у", "же", "ли", "бы", "не", "ни", "но", "а", "или", "что",
  "кто", "где", "когда", "как", "какой", "какая", "какие", "почему", "зачем",
  "это", "этот", "эта", "эти", "того", "том", "мне", "меня", "мой", "моя", "моё",
  "ты", "тебя", "он", "она", "оно", "они", "мы", "нас", "вы", "вас", "их", "про"
]);

let baseKb = [];
let customKb = loadJson(STORE_KB, []);
let memory = loadJson(STORE_MEM, { learned: [], weights: {} });
let history = [];

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return structuredClone(fallback);
    const parsed = JSON.parse(raw);
    return parsed ?? structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function saveJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stemWord(word) {
  const w = word.toLowerCase().replace(/ё/g, "е");
  if (w.length <= 4) return w;
  return w.replace(
    /(ами|ями|ого|его|ому|ему|ыми|ими|ах|ях|ов|ев|ей|ий|ый|ой|ая|яя|ое|ее|ые|ие|ую|юю|ть|ти|тся|ться|ешь|ишь|ет|ит|ем|им|ете|ите|ут|ют|ат|ят|ал|ила|ыла|ола|а|я|о|е|ы|и|у|ю)$/i,
    ""
  ) || w;
}

function extractKeywords(text) {
  const words = text.toLowerCase().replace(/ё/g, "е").match(/[а-яёa-z0-9]{2,}/gi) || [];
  const out = [];
  for (const w of words) {
    const st = stemWord(w);
    if (!STOP_WORDS.has(st) && st.length >= 2 && !out.includes(st)) {
      out.push(st);
    }
  }
  return out;
}

function formatNum(n) {
  return Number.isFinite(n) ? Number(n.toFixed(6)) : n;
}

function convertUnits(lower) {
  const unitGroups = [
    { mm: 0.001, см: 0.01, м: 1, км: 1000 },
    { г: 0.001, кг: 1, т: 1000 },
    { сек: 1, с: 1, мин: 60, ч: 3600, час: 3600, часа: 3600, часов: 3600, сут: 86400 },
    { мл: 0.001, л: 1 }
  ];

  const m = lower.match(/(-?\d+(?:\.\d+)?)\s*(мм|см|м|км|г|кг|т|сек|с|мин|ч|час|часа|часов|сут|мл|л)\s*(?:в|на|to|in)\s*(мм|см|м|км|г|кг|т|сек|с|мин|ч|час|часа|часов|сут|мл|л)\b/);
  if (m) {
    const val = parseFloat(m[1]);
    const fromU = m[2];
    const toU = m[3];
    for (const grp of unitGroups) {
      if (fromU in grp && toU in grp) {
        const base = val * grp[fromU];
        const converted = base / grp[toU];
        return `Перевод единиц:\n${val} ${fromU} = ${formatNum(converted)} ${toU}`;
      }
    }
  }

  const sp = lower.match(/(-?\d+(?:\.\d+)?)\s*(км\/ч|м\/с)\s*(?:в|на|to|in)\s*(км\/ч|м\/с)\b/);
  if (sp) {
    const val = parseFloat(sp[1]);
    const fromS = sp[2];
    const toS = sp[3];
    if (fromS === toS) return `Перевод скорости:\n${val} ${toS}`;
    const res = fromS === "км/ч" ? val / 3.6 : val * 3.6;
    return `Перевод скорости:\n${val} ${fromS} = ${formatNum(res)} ${toS}`;
  }

  return null;
}

function solveProportion(lower) {
  let m = lower.match(/(-?\d+(?:\.\d+)?)\s*[:/]\s*(-?\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)\s*[:/]\s*([a-zа-яxх]|-?\d+(?:\.\d+)?)/i);
  if (m) {
    const a = parseFloat(m[1]);
    const b = parseFloat(m[2]);
    const c = parseFloat(m[3]);
    const fourth = m[4].toLowerCase();
    if (fourth === "x" || fourth === "х" || /[a-zа-я]/.test(fourth)) {
      if (a === 0) return null;
      const x = (b * c) / a;
      return `Пропорция:\n${a} : ${b} = ${c} : ${fourth}\n${fourth} = (${b} * ${c}) / ${a} = ${formatNum(x)}`;
    }
  }

  m = lower.match(/(-?\d+(?:\.\d+)?)\s+к\s+(-?\d+(?:\.\d+)?)\s+(?:как|равно)\s+(-?\d+(?:\.\d+)?)\s+к\s+([a-zа-яxх])/i);
  if (m) {
    const a = parseFloat(m[1]);
    const b = parseFloat(m[2]);
    const c = parseFloat(m[3]);
    const v = m[4];
    if (a === 0) return null;
    const x = (b * c) / a;
    return `Пропорция:\n${a} к ${b} как ${c} к ${v}\n${v} = (${b} * ${c}) / ${a} = ${formatNum(x)}`;
  }

  return null;
}

function solveShapes(lower) {
  const nums = (lower.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);

  if (lower.includes("площад") && lower.includes("прямоугольник") && nums.length >= 2) {
    const [a, b] = nums;
    return `Площадь прямоугольника:\nS = a * b = ${a} * ${b} = ${formatNum(a * b)}`;
  }

  if (lower.includes("площад") && lower.includes("квадрат") && nums.length >= 1) {
    const [a] = nums;
    return `Площадь квадрата:\nS = a² = ${a} * ${a} = ${formatNum(a * a)}`;
  }

  if (lower.includes("площад") && lower.includes("треугольник") && nums.length >= 2) {
    const [base, h] = nums;
    return `Площадь треугольника:\nS = 0.5 * основание * высота = 0.5 * ${base} * ${h} = ${formatNum(0.5 * base * h)}`;
  }

  if (lower.includes("площад") && lower.includes("круг") && nums.length >= 1) {
    const [r] = nums;
    const area = Math.PI * r * r;
    return `Площадь круга:\nS = π * r² ≈ 3.141593 * ${r}² = ${formatNum(area)}`;
  }

  if ((lower.includes("объем") || lower.includes("объём")) && lower.includes("куб") && nums.length >= 1) {
    const [a] = nums;
    return `Объём куба:\nV = a³ = ${a}³ = ${formatNum(a * a * a)}`;
  }

  if ((lower.includes("объем") || lower.includes("объём")) && lower.includes("параллелепипед") && nums.length >= 3) {
    const [a, b, c] = nums;
    return `Объём параллелепипеда:\nV = a * b * c = ${a} * ${b} * ${c} = ${formatNum(a * b * c)}`;
  }

  return null;
}

function solveMathAndTasks(text) {
  const lower = text.toLowerCase().replace(/ё/g, "е").replace(/,/g, ".");

  const unitRes = convertUnits(lower);
  if (unitRes) return unitRes;

  const propRes = solveProportion(lower);
  if (propRes) return propRes;

  const shapeRes = solveShapes(lower);
  if (shapeRes) return shapeRes;

  const eqMatch = lower.match(/([+-]?\d*(?:\.\d+)?)\s*\*?\s*([a-zа-я])\s*([+-]\s*\d+(?:\.\d+)?)\s*=\s*([+-]?\d+(?:\.\d+)?)/i);
  if (eqMatch) {
    const a = eqMatch[1] === "" || eqMatch[1] === "+" ? 1 : (eqMatch[1] === "-" ? -1 : parseFloat(eqMatch[1]));
    const varName = eqMatch[2];
    const b = parseFloat(eqMatch[3].replace(/\s+/g, ""));
    const c = parseFloat(eqMatch[4]);
    if (a !== 0) {
      const x = (c - b) / a;
      return `Уравнение:\n${a}${varName} + (${b}) = ${c}\n${a}${varName} = ${formatNum(c - b)}\n${varName} = ${formatNum(x)}`;
    }
  }

  const pctMatch = lower.match(/(-?\d+(?:\.\d+)?)\s*%\s*(?:от|из)?\s*(-?\d+(?:\.\d+)?)/);
  if (pctMatch) {
    const p = parseFloat(pctMatch[1]);
    const x = parseFloat(pctMatch[2]);
    const part = (x * p) / 100;
    return `Проценты:\n${p}% от ${x} = ${formatNum(part)}\n• Прибавить ${p}%: ${formatNum(x + part)}\n• Убавить ${p}%: ${formatNum(x - part)}`;
  }

  const sMatch = lower.match(/(-?\d+(?:\.\d+)?)\s*(км|м)\b/);
  const tMatch = lower.match(/(-?\d+(?:\.\d+)?)\s*(ч|час|часа|часов|мин)\b/);
  if (sMatch && tMatch && (lower.includes("скорост") || lower.includes("едет") || lower.includes("идет") || lower.includes("прошел") || lower.includes("прошёл"))) {
    const s = parseFloat(sMatch[1]);
    const t = parseFloat(tMatch[1]);
    const uS = sMatch[2];
    const uT = tMatch[2].startsWith("мин") ? "мин" : "ч";
    if (t !== 0) {
      return `Задача на движение:\nСкорость v = ${s} / ${t} = ${formatNum(s / t)} ${uS}/${uT}.`;
    }
  }

  const expr = lower.replace(/[^0-9+\-*/().\s]/g, "").trim();
  if (expr && /[+\-*/]/.test(expr) && /^[0-9+\-*/().\s]+$/.test(expr)) {
    try {
      const val = new Function(`"use strict"; return (${expr});`)();
      if (typeof val === "number" && Number.isFinite(val)) {
        return `Расчёт:\n${expr} = ${formatNum(val)}`;
      }
    } catch {}
  }

  return null;
}

function highlightMatches(plainText, keywords) {
  const safe = escapeHtml(plainText);
  if (!keywords || !keywords.length) return safe;

  const escapedStems = keywords
    .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .filter(Boolean);
  if (!escapedStems.length) return safe;

  const pattern = new RegExp(`([а-яёa-z0-9]*(?:${escapedStems.join("|")})[а-яёa-z0-9]*)`, "gi");
  return safe.replace(pattern, `<mark class="hit">$1</mark>`);
}

function isWordSearchRequest(rawLower) {
  return /^(найди\s+по\s+словам|поиск\s+по\s+словам|найди\s+слова|поиск\s+слов|найди\s+в\s+базе|поиск\s+в\s+базе)/i.test(rawLower);
}

function cleanWordSearchQuery(raw) {
  return raw
    .replace(/^(найди\s+по\s+словам|поиск\s+по\s+словам|найди\s+слова|поиск\s+слов|найди\s+в\s+базе|поиск\s+в\s+базе)\s*/i, "")
    .trim() || raw.trim();
}

function searchLocalDatabase(query, keywords) {
  const allKb = [...baseKb, ...customKb];
  const results = [];
  const qLower = query.toLowerCase();

  for (const item of allKb) {
    const combined = `${item.topic} — ${item.answer}`;
    const stems = new Set(extractKeywords(combined));
    const hits = keywords.filter(k => stems.has(k)).length;
    if (hits > 0 || combined.toLowerCase().includes(qLower)) {
      results.push({
        score: hits,
        html: `<b>${highlightMatches(item.topic, keywords)}</b>: ${highlightMatches(item.answer, keywords)}`,
        source: "База знаний"
      });
    }
  }

  for (const m of memory.learned) {
    const combined = `${m.question} — ${m.answer}`;
    const stems = new Set(extractKeywords(combined));
    const hits = keywords.filter(k => stems.has(k)).length;
    if (hits > 0 || combined.toLowerCase().includes(qLower)) {
      results.push({
        score: hits + 0.5,
        html: `<b>${highlightMatches(m.question, keywords)}</b> → ${highlightMatches(m.answer.slice(0, 260), keywords)}`,
        source: "Память"
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, 4);
}

async function fetchAndRankWeb(keywords, rawQuery) {
  const searchTerm = keywords.slice(0, 4).join(" ") || rawQuery;
  const sources = [];
  const ranked = [];

  try {
    const url = `https://ru.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(searchTerm)}&format=json&origin=*&srlimit=3`;
    const res = await fetch(url);
    if (!res.ok) return { ranked, sources };
    const data = await res.json();
    const hits = data?.query?.search || [];

    for (const h of hits.slice(0, 2)) {
      const title = h.title;
      const pageUrl = `https://ru.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
      sources.push({ title, url: pageUrl });

      const sumUrl = `https://ru.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
      const sRes = await fetch(sumUrl);
      if (!sRes.ok) continue;
      const sData = await sRes.json();
      const extract = (sData.extract || "").trim();
      if (!extract) continue;

      const sentences = extract.match(/[^.!?]+[.!?]+/g) || [extract];
      for (const sent of sentences) {
        const cleanSent = sent.trim();
        if (cleanSent.length < 25) continue;
        const sKeywords = new Set(extractKeywords(cleanSent));
        let score = 0;
        for (const k of keywords) {
          if (sKeywords.has(k)) {
            score += memory.weights[k] || 1.0;
          }
        }
        ranked.push({ score, text: cleanSent, title, url: pageUrl });
      }
    }
  } catch {
    // Игнорируем сетевые ошибки и опираемся на локальные данные
  }

  ranked.sort((a, b) => b.score - a.score);
  return { ranked: ranked.slice(0, 4), sources };
}

function updateWeightsAndMemory(question, keywords, answer) {
  for (const k of keywords) {
    const cur = memory.weights[k] || 1.0;
    memory.weights[k] = Number(Math.min(cur + 0.15, 3.0).toFixed(2));
  }
  memory.learned.push({
    question,
    keywords,
    answer: answer.slice(0, 1200),
    date: new Date().toISOString()
  });
  memory.learned = memory.learned.slice(-100);
  saveJson(STORE_MEM, memory);
}

function appendBubble(role, content, extra = {}) {
  const chat = document.getElementById("chat");
  const div = document.createElement("div");
  div.className = `msg ${role}`;

  if (role === "user") {
    div.textContent = content;
    chat.appendChild(div);
    chat.scrollTop = chat.scrollHeight;
    return div;
  }

  let srcHtml = "";
  if (extra.sources && extra.sources.length) {
    srcHtml = `<div class="sources">` + extra.sources.map(s =>
      `<a href="${s.url}" target="_blank" rel="noopener">Источник: ${escapeHtml(s.title)}</a>`
    ).join("") + `</div>`;
  }

  const kwStr = extra.keywords && extra.keywords.length ? `ключевые основы: ${escapeHtml(extra.keywords.join(", "))}` : "";
  const bodyContent = extra.isHtml ? content : escapeHtml(content);

  div.innerHTML = `
    <div class="badge-row">
      <span class="tag">${escapeHtml(extra.mode || "анализ")}</span>
      <span>${kwStr}</span>
    </div>
    <div class="body">${bodyContent}</div>
    ${srcHtml}
  `;
  chat.appendChild(div);
  chat.scrollTop = chat.scrollHeight;
  return div;
}

async function handleSend() {
  const inp = document.getElementById("msgInput");
  const btn = document.getElementById("sendBtn");
  const raw = inp.value.trim();
  if (!raw) return;

  inp.value = "";
  btn.disabled = true;
  appendBubble("user", raw);

  const explicitWordSearch = isWordSearchRequest(raw.toLowerCase());
  const searchTarget = explicitWordSearch ? cleanWordSearchQuery(raw) : raw;

  let effectiveQuery = searchTarget;
  let keywords = extractKeywords(searchTarget);
  if (keywords.length <= 1 && history.length > 0 && !explicitWordSearch) {
    const prevUser = [...history].reverse().find(h => h.role === "user");
    if (prevUser) {
      effectiveQuery = `${prevUser.content} ${searchTarget}`;
      keywords = extractKeywords(effectiveQuery);
    }
  }

  const thinking = appendBubble("ai", "Разбираю запрос, проверяю базу и подбираю ответ...", {
    mode: "в работе",
    keywords
  });

  const mathAnswer = explicitWordSearch ? null : solveMathAndTasks(raw);
  const localHits = searchLocalDatabase(effectiveQuery, keywords);
  const webData = explicitWordSearch ? { ranked: [], sources: [] } : await fetchAndRankWeb(keywords, effectiveQuery);

  const sections = [];
  let isHtml = false;
  let modeLabel = "синтез";

  if (explicitWordSearch) {
    isHtml = true;
    modeLabel = "поиск по словам";
    if (localHits.length > 0) {
      const itemsHtml = localHits
        .map(h => `<li><span class="src-label">[${escapeHtml(h.source)}]</span> ${h.html}</li>`)
        .join("");
      sections.push(`Найдено совпадений по словам «${escapeHtml(searchTarget)}» (${localHits.length}):<ul class="hits-list">${itemsHtml}</ul>`);
    } else {
      sections.push(`По словам «${escapeHtml(searchTarget)}» совпадений в локальной базе и памяти не найдено.`);
    }
  } else {
    if (mathAnswer) {
      sections.push(escapeHtml(mathAnswer));
      modeLabel = "задача / расчёт";
    }

    if (localHits.length > 0 && !mathAnswer) {
      isHtml = true;
      const itemsHtml = localHits
        .slice(0, 2)
        .map(h => `<li><span class="src-label">[${escapeHtml(h.source)}]</span> ${h.html}</li>`)
        .join("");
      sections.push(`Найдено в базе и памяти:<ul class="hits-list">${itemsHtml}</ul>`);
      modeLabel = "база + подсветка";
    }

    if (webData.ranked.length > 0) {
      const picked = webData.ranked.map(r => `• ${r.text}`).join("\n");
      sections.push(escapeHtml(`Отобрано по запросу:\n${picked}`));
      if (!mathAnswer && localHits.length === 0) modeLabel = "поиск и ранжирование";
    }

    if (sections.length === 0) {
      sections.push(
        escapeHtml(
          "Прямого совпадения в локальной базе и открытой справке пока не нашлось. Попробуйте переформулировать запрос или добавьте свой ответ в панели «Обучение» — в следующий раз я учту его."
        )
      );
      modeLabel = "нужно обучение";
    }
  }

  const finalHtml = sections.join("<br><br>");
  const plainSummary = finalHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  updateWeightsAndMemory(raw, keywords, plainSummary);

  history.push({ role: "user", content: raw });
  history.push({ role: "assistant", content: plainSummary });
  history = history.slice(-8);

  thinking.remove();
  appendBubble("ai", finalHtml, {
    mode: modeLabel,
    keywords,
    sources: webData.sources,
    isHtml: true
  });

  document.getElementById("teachQ").value = raw;
  btn.disabled = false;
  refreshStats();
}

function saveCustomKnowledge() {
  const q = document.getElementById("teachQ").value.trim();
  const a = document.getElementById("teachA").value.trim();
  if (!q || !a) {
    setStatus("Укажите вопрос/тему и ответ");
    return;
  }
  const kw = extractKeywords(q);
  customKb.push({ topic: q, answer: a });
  saveJson(STORE_KB, customKb);
  updateWeightsAndMemory(q, kw, a);
  document.getElementById("teachA").value = "";
  setStatus("Сохранено в локальную базу и память");
  refreshStats();
}

function exportAll() {
  const payload = { customKb, memory };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "smart-web-ai-memory.json";
  a.click();
  URL.revokeObjectURL(url);
}

function resetMemory() {
  customKb = [];
  memory = { learned: [], weights: {} };
  saveJson(STORE_KB, customKb);
  saveJson(STORE_MEM, memory);
  setStatus("Пользовательская база и память очищены");
  refreshStats();
}

function togglePanel() {
  const panel = document.getElementById("panel");
  const btn = document.getElementById("panelBtn");
  const isOpen = panel.classList.toggle("open");
  btn.classList.toggle("active", isOpen);
}

function clearChat() {
  history = [];
  document.getElementById("chat").innerHTML = "";
  setStatus("История текущего диалога очищена");
}

function setStatus(msg) {
  document.getElementById("statusLine").textContent = msg;
}

function refreshStats() {
  const totalKb = baseKb.length + customKb.length;
  document.getElementById("statsSub").textContent = `База: ${totalKb} · Память: ${memory.learned.length}`;

  const box = document.getElementById("memPreview");
  const items = memory.learned.slice(-10).reverse();
  box.innerHTML = items.length
    ? items.map(m => `<div class="mem-item"><b>${escapeHtml(m.question)}</b> → ${escapeHtml(m.answer.slice(0, 90))}...</div>`).join("")
    : `<div class="mem-item">Пока нет сохранённых записей в памяти.</div>`;
}

async function initApp() {
  try {
    const res = await fetch("./knowledge.json");
    if (res.ok) {
      baseKb = await res.json();
    }
  } catch {
    baseKb = [];
  }
  refreshStats();
}

initApp();
