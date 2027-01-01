var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// index.js
var __defProp2 = Object.defineProperty;
var __name2 = /* @__PURE__ */ __name((target, value) => __defProp2(target, "name", { value, configurable: true }), "__name");
var EMBED_DIMS = 768;
var TOP_K = 8;
var DEFAULT_MIN_SIM = 0.62;
var nowISO = /* @__PURE__ */ __name2(() => (/* @__PURE__ */ new Date()).toISOString(), "nowISO");
var uid = /* @__PURE__ */ __name2((p = "id") => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, "uid");
function cors(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = !origin || allowed.includes(origin) || /^http:\/\/localhost:\d+$/.test(origin) || /^https:\/\/([a-z0-9-]+\.)?cardioos(-[a-z0-9]+)?\.pages\.dev$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin || "*" : allowed[0] || "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Admin-Token",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}
__name(cors, "cors");
__name2(cors, "cors");
function json(req, env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(req, env) }
  });
}
__name(json, "json");
__name2(json, "json");
function geminiKey(env) {
  const k = env.GEMINI_API_KEY;
  if (!k)
    throw new Error("GEMINI_API_KEY is not configured on this Worker");
  return k;
}
__name(geminiKey, "geminiKey");
__name2(geminiKey, "geminiKey");
async function embedTexts(env, texts, taskType) {
  const model = env.EMBED_MODEL || "gemini-embedding-001";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${geminiKey(env)}`;
  const body = {
    requests: texts.map((t) => ({
      model: `models/${model}`,
      content: { parts: [{ text: t }] },
      taskType,
      outputDimensionality: EMBED_DIMS
    }))
  };
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok)
    throw new Error(`embedding failed ${res.status}: ${(await res.text()).slice(0, 400)}`);
  const data = await res.json();
  const out = (data.embeddings || []).map((e) => e.values);
  if (out.length !== texts.length)
    throw new Error(`embedding count mismatch: ${out.length}/${texts.length}`);
  return out;
}
__name(embedTexts, "embedTexts");
__name2(embedTexts, "embedTexts");
async function embedOne(env, text, taskType = "RETRIEVAL_QUERY") {
  const r = await embedTexts(env, [text], taskType);
  return r[0];
}
__name(embedOne, "embedOne");
__name2(embedOne, "embedOne");
async function gemini(env, parts, opts = {}) {
  const model = env.MODEL || "gemini-3.6-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey(env)}`;
  const body = { contents: [{ role: "user", parts }] };
  const gc = { temperature: 0 };
  if (opts.json)
    gc.responseMimeType = "application/json";
  if (opts.maxTokens)
    gc.maxOutputTokens = opts.maxTokens;
  body.generationConfig = gc;
  if (opts.system)
    body.systemInstruction = { parts: [{ text: opts.system }] };
  const RETRIABLE = /* @__PURE__ */ new Set([429, 500, 502, 503, 504]);
  const ATTEMPTS = 3;
  let res = null;
  let lastText = "";
  let lastStatus = 0;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok)
      break;
    lastStatus = res.status;
    lastText = (await res.text()).slice(0, 400);
    if (!RETRIABLE.has(res.status) || attempt === ATTEMPTS - 1) {
      throw new Error(`model ${model} failed ${lastStatus}: ${lastText}`);
    }
    await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
  }
  if (!res || !res.ok)
    throw new Error(`model ${model} failed ${lastStatus}: ${lastText}`);
  const data = await res.json();
  const cand = data.candidates?.[0];
  const txt = (cand?.content?.parts || []).map((p) => p.text || "").join("").trim();
  if (!txt)
    throw new Error(`empty model output (finishReason=${cand?.finishReason})`);
  return txt;
}
__name(gemini, "gemini");
__name2(gemini, "gemini");
var VEC_CACHE = null;
var VEC_TTL_MS = 10 * 60 * 1e3;
function b64ToF32(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++)
    bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer, 0, bytes.length / 4);
}
__name(b64ToF32, "b64ToF32");
__name2(b64ToF32, "b64ToF32");
async function loadIndex(env) {
  if (VEC_CACHE && Date.now() - VEC_CACHE.at < VEC_TTL_MS)
    return VEC_CACHE;
  const { results } = await env.DB.prepare("SELECT id, document, page, domain, source, embedding FROM chunks").all();
  if (!results || !results.length)
    throw new Error("corpus is empty: no guideline chunks have been ingested");
  const metas = [];
  const vecs = [];
  for (const r of results) {
    metas.push({ id: r.id, document: r.document, page: r.page, domain: r.domain, source: r.source });
    vecs.push(b64ToF32(r.embedding));
  }
  VEC_CACHE = { at: Date.now(), metas, vecs };
  return VEC_CACHE;
}
__name(loadIndex, "loadIndex");
__name2(loadIndex, "loadIndex");
function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (!na || !nb)
    return 0;
  return dot / Math.sqrt(na * nb);
}
__name(cosine, "cosine");
__name2(cosine, "cosine");
async function retrieve(env, question, k = TOP_K) {
  const idx = await loadIndex(env);
  const q = await embedOne(env, question, "RETRIEVAL_QUERY");
  const scored = idx.metas.map((m, i) => ({ m, s: cosine(idx.vecs[i], q) }));
  scored.sort((a, b) => b.s - a.s);
  const top = scored.slice(0, k);
  const placeholders = top.map(() => "?").join(",");
  const { results } = await env.DB.prepare(`SELECT id, text FROM chunks WHERE id IN (${placeholders})`).bind(...top.map((t) => t.m.id)).all();
  const texts = new Map((results || []).map((r) => [r.id, r.text]));
  return top.map((t) => ({ ...t.m, score: Number(t.s.toFixed(4)), text: texts.get(t.m.id) || "" }));
}
__name(retrieve, "retrieve");
__name2(retrieve, "retrieve");
var PERSONAL_MARKERS = [
  "my mother",
  "my father",
  "my grandmother",
  "my grandfather",
  "my wife",
  "my husband",
  "my son",
  "my daughter",
  "my child",
  "my baby",
  "my sister",
  "my brother",
  "for me personally",
  "\u0623\u0645\u064A",
  "\u0623\u0628\u0648\u064A\u0627",
  "\u0627\u0628\u0648\u064A\u0627",
  "\u062C\u062F\u062A\u064A",
  "\u062C\u062F\u064A",
  "\u0632\u0648\u062C\u062A\u064A",
  "\u0632\u0648\u062C\u064A",
  "\u0627\u0628\u0646\u064A",
  "\u0628\u0646\u062A\u064A",
  "\u0637\u0641\u0644\u064A",
  "\u0623\u062E\u062A\u064A",
  "\u0627\u062E\u0648\u064A\u0627"
];
var PERSONAL_ADVICE = [
  "should i take",
  "should i stop",
  "can i take",
  "what dose should i",
  "dose for me",
  "\u0647\u0644 \u0627\u062E\u062F",
  "\u0647\u0644 \u0622\u062E\u062F",
  "\u0627\u062E\u062F \u0627\u064A\u0647",
  "\u0623\u0627\u062E\u062F",
  "\u062C\u0631\u0639\u0629 \u0644\u064A\u0627",
  "\u062C\u0631\u0639\u062A\u064A"
];
function guardrail(question) {
  const q = question.toLowerCase();
  for (const m of PERSONAL_MARKERS)
    if (q.includes(m))
      return m;
  for (const m of PERSONAL_ADVICE)
    if (q.includes(m))
      return m;
  return null;
}
__name(guardrail, "guardrail");
__name2(guardrail, "guardrail");
var REFUSAL_MSG = "\u0644\u0627 \u062A\u062A\u0648\u0641\u0631 \u0623\u062F\u0644\u0629 \u0633\u0631\u064A\u0631\u064A\u0629 \u0643\u0627\u0641\u064A\u0629 \u0641\u064A \u0627\u0644\u0625\u0631\u0634\u0627\u062F\u0627\u062A \u0627\u0644\u0645\u0641\u0647\u0631\u0633\u0629 \u0644\u0644\u0625\u062C\u0627\u0628\u0629 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u0633\u0624\u0627\u0644 \u0628\u0634\u0643\u0644 \u0622\u0645\u0646.";
var UPSTREAM_MSG = "\u062E\u062F\u0645\u0629 \u0627\u0644\u0645\u0648\u062F\u064A\u0644 \u0645\u0634\u063A\u0648\u0644\u0629 \u062F\u0644\u0648\u0642\u062A\u064A\u060C \u0641\u0645\u0641\u064A\u0634 \u0625\u062C\u0627\u0628\u0629 \u0627\u062A\u0628\u0639\u062A\u062A. \u062C\u0631\u0651\u0628 \u062A\u0627\u0646\u064A \u0628\u0639\u062F \u0644\u062D\u0638\u0627\u062A \u2014 \u062F\u0647 \u0639\u0637\u0644 \u0645\u0624\u0642\u062A \u0641\u064A \u0627\u0644\u062E\u062F\u0645\u0629\u060C \u0648\u0645\u0634 \u0645\u0639\u0646\u0627\u0647 \u0625\u0646 \u0627\u0644\u0625\u0631\u0634\u0627\u062F\u0627\u062A \u0645\u0641\u064A\u0647\u0627\u0634 \u0625\u062C\u0627\u0628\u0629.";
var RAG_SYSTEM = `You are CardioOS, a citation-bound clinical evidence tool, not a general medical advisor.
Answer ONLY from the evidence blocks provided. Never use outside medical knowledge, never add a dose,
threshold or interval that is not written in the evidence.
Return ONLY a JSON object with this shape:
{"recommendation":"<direct answer in the SAME language as the question>","evidence":"<the exact excerpt(s) used, in their original language>","citations":[{"document":"<document_name from the block>","section":"<section title as it appears, or 'not specified'>","page":<page number>}],"confidence":"high|medium|low|insufficient"}
If the evidence does not directly answer the question, return confidence "insufficient", an empty evidence
string and no citations.`;
async function answerQuestion(env, question, patientContext) {
  const t0 = Date.now();
  const hit = guardrail(question);
  if (hit) {
    return {
      answer: REFUSAL_MSG,
      refused: true,
      citations: [],
      confidence: "insufficient",
      confidence_score: 0,
      elapsed_seconds: 0,
      retrieved: [],
      reason: `personal-advice guard: "${hit}"`
    };
  }
  const retrieved = await retrieve(env, question);
  const minSim = Number(env.MIN_SIM || DEFAULT_MIN_SIM);
  const topSim = retrieved.length ? retrieved[0].score : 0;
  if (!retrieved.length || topSim < minSim) {
    return {
      answer: REFUSAL_MSG,
      refused: true,
      citations: [],
      confidence: "insufficient",
      confidence_score: topSim,
      elapsed_seconds: (Date.now() - t0) / 1e3,
      retrieved,
      reason: `top retrieval similarity ${topSim.toFixed(3)} below threshold ${minSim}`
    };
  }
  const context = retrieved.map((h, i) => `[${i + 1}] document_name: ${h.document} | source: ${h.source} | page: ${h.page}
${h.text}`).join("\n\n---\n\n");
  const prompt = `${patientContext ? `Patient context (do not treat as evidence): ${patientContext}

` : ""}EVIDENCE BLOCKS:
${context}

QUESTION: ${question}`;
  let raw;
  try {
    raw = await gemini(env, [{ text: prompt }], { json: true, system: RAG_SYSTEM });
  } catch (e) {
    return {
      answer: UPSTREAM_MSG,
      refused: false,
      upstream_error: true,
      citations: [],
      confidence: "unavailable",
      confidence_score: topSim,
      elapsed_seconds: Number(((Date.now() - t0) / 1e3).toFixed(2)),
      retrieved,
      reason: `model call failed after retries: ${String(e?.message || e).slice(0, 180)}`
    };
  }
  let obj;
  try {
    obj = JSON.parse(raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch {
    return {
      answer: UPSTREAM_MSG,
      refused: false,
      upstream_error: true,
      citations: [],
      confidence: "unavailable",
      confidence_score: topSim,
      elapsed_seconds: (Date.now() - t0) / 1e3,
      retrieved,
      reason: "model returned invalid JSON, so the answer was discarded"
    };
  }
  const known = /* @__PURE__ */ new Map();
  for (const h of retrieved) {
    const key = String(h.document || "").trim().toLowerCase();
    if (!known.has(key))
      known.set(key, /* @__PURE__ */ new Set());
    known.get(key).add(Number(h.page));
  }
  const kept = (obj.citations || []).filter((c) => {
    const key = String(c?.document || "").trim().toLowerCase();
    const pages = known.get(key);
    return !!pages && pages.has(Number(c?.page));
  });
  const dropped = (obj.citations || []).length - kept.length;
  const refused = obj.confidence === "insufficient" || !kept.length;
  return {
    answer: obj.recommendation || REFUSAL_MSG,
    refused,
    citations: refused ? [] : kept.map((c) => ({ document: c.document, page: Number(c.page), section: c.section || "not specified" })),
    confidence: obj.confidence || "insufficient",
    confidence_score: topSim,
    elapsed_seconds: Number(((Date.now() - t0) / 1e3).toFixed(2)),
    retrieved,
    reason: refused ? dropped ? `all ${dropped} citation(s) pointed outside the retrieved evidence, so the answer was withheld` : "model judged the retrieved evidence insufficient" : dropped ? `${dropped} citation(s) not present in the retrieved evidence were dropped` : void 0
  };
}
__name(answerQuestion, "answerQuestion");
__name2(answerQuestion, "answerQuestion");
var VITAL_FIELDS = ["systolic", "diastolic", "sugar", "weight"];
async function listPatients(env, user) {
  if (!user)
    return [];
  const stmt = user.role === "doctor" ? env.DB.prepare("SELECT * FROM patients WHERE doctor_id = ? ORDER BY registered_at DESC").bind(user.id) : env.DB.prepare("SELECT * FROM patients WHERE user_id = ? ORDER BY registered_at DESC").bind(user.id);
  const { results } = await stmt.all();
  return results || [];
}
__name(listPatients, "listPatients");
__name2(listPatients, "listPatients");
async function patientReports(env, patientId) {
  const { results } = await env.DB.prepare("SELECT * FROM reports WHERE patient_id = ? ORDER BY date DESC").bind(patientId).all();
  return (results || []).map((r) => ({
    ...r,
    vitals: safeParse(r.vitals, {}),
    symptoms: safeParse(r.symptoms, [])
  }));
}
__name(patientReports, "patientReports");
__name2(patientReports, "patientReports");
function safeParse(s, fallback) {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}
__name(safeParse, "safeParse");
__name2(safeParse, "safeParse");
function latestVitals(reports) {
  for (const r of reports) {
    const v = r.vitals || {};
    const clean = {};
    let any = false;
    for (const f of VITAL_FIELDS) {
      const val = v[f];
      if (val !== void 0 && val !== null && !Number.isNaN(Number(val))) {
        clean[f] = Number(val);
        any = true;
      }
    }
    if (any)
      return clean;
  }
  return null;
}
__name(latestVitals, "latestVitals");
__name2(latestVitals, "latestVitals");
async function auditLog(env, patientId, limit = 50) {
  const { results } = await env.DB.prepare("SELECT * FROM audit WHERE patient_id = ? ORDER BY date DESC LIMIT ?").bind(patientId, limit).all();
  return results || [];
}
__name(auditLog, "auditLog");
__name2(auditLog, "auditLog");
async function logAudit(env, patientId, event, actor) {
  await env.DB.prepare("INSERT INTO audit (id, patient_id, event, actor, date) VALUES (?,?,?,?,?)").bind(uid("aud"), patientId, event, actor, nowISO()).run();
}
__name(logAudit, "logAudit");
__name2(logAudit, "logAudit");
var SESSION_DAYS = 30;
var COOKIE = "cardioos_session";
var b64url = /* @__PURE__ */ __name2((buf) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++)
    bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}, "b64url");
async function sha256hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256hex, "sha256hex");
__name2(sha256hex, "sha256hex");
var b64std = /* @__PURE__ */ __name2((bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i++)
    bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}, "b64std");
async function hashPassword(password, saltB64) {
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 1e5, hash: "SHA-256" }, key, 256);
  return b64url(bits);
}
__name(hashPassword, "hashPassword");
__name2(hashPassword, "hashPassword");
function readCookie(req, name) {
  const raw = req.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name)
      return v.join("=");
  }
  return null;
}
__name(readCookie, "readCookie");
__name2(readCookie, "readCookie");
async function createSession(env, userId) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)").bind(await sha256hex(token), userId, nowISO(), expires).run();
  return token;
}
__name(createSession, "createSession");
__name2(createSession, "createSession");
async function getSessionUser(req, env) {
  const token = readCookie(req, COOKIE);
  if (!token)
    return null;
  const row = await env.DB.prepare(
    "SELECT u.id, u.email, u.role, u.full_name, u.clinic, u.specialty, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?"
  ).bind(await sha256hex(token)).first();
  if (!row)
    return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256hex(token)).run();
    return null;
  }
  return row;
}
__name(getSessionUser, "getSessionUser");
__name2(getSessionUser, "getSessionUser");
function sessionCookie(token) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
__name(sessionCookie, "sessionCookie");
__name2(sessionCookie, "sessionCookie");
function jsonCookie(req, env, data, cookie, status = 200) {
  const res = json(req, env, data, status);
  if (cookie)
    res.headers.append("Set-Cookie", cookie);
  return res;
}
__name(jsonCookie, "jsonCookie");
__name2(jsonCookie, "jsonCookie");
async function canAccess(env, user, patientId) {
  if (!user)
    return false;
  const row = user.role === "doctor" ? await env.DB.prepare("SELECT id FROM patients WHERE id = ? AND doctor_id = ?").bind(patientId, user.id).first() : await env.DB.prepare("SELECT id FROM patients WHERE id = ? AND user_id = ?").bind(patientId, user.id).first();
  return !!row;
}
__name(canAccess, "canAccess");
__name2(canAccess, "canAccess");
var emailOk = /* @__PURE__ */ __name2((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e), "emailOk");
async function rateLimit(env, key, max, windowSec) {
  const now = Date.now();
  const row = await env.DB.prepare("SELECT count, window_start FROM rate_limits WHERE k = ?").bind(key).first();
  if (!row) {
    await env.DB.prepare("INSERT INTO rate_limits (k, count, window_start) VALUES (?,?,?)").bind(key, 1, new Date(now).toISOString()).run();
    return true;
  }
  const started = new Date(row.window_start).getTime();
  if (now - started > windowSec * 1e3) {
    await env.DB.prepare("UPDATE rate_limits SET count = 1, window_start = ? WHERE k = ?").bind(new Date(now).toISOString(), key).run();
    return true;
  }
  if (row.count >= max)
    return false;
  await env.DB.prepare("UPDATE rate_limits SET count = count + 1 WHERE k = ?").bind(key).run();
  return true;
}
__name(rateLimit, "rateLimit");
__name2(rateLimit, "rateLimit");
var clientKey = /* @__PURE__ */ __name2((req, bucket) => {
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  return `${bucket}:${ip}`;
}, "clientKey");
async function sendMail(env, to, subject, text) {
  if (!env.RESEND_API_KEY)
    return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.MAIL_FROM || "CardioOS <onboarding@resend.dev>", to: [to], subject, text })
    });
    return res.ok;
  } catch {
    return false;
  }
}
__name(sendMail, "sendMail");
__name2(sendMail, "sendMail");
async function issueToken(env, userId, kind, hours) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(24)));
  await env.DB.prepare("INSERT INTO auth_tokens (token_hash, user_id, kind, expires_at, used, created_at) VALUES (?,?,?,?,0,?)").bind(await sha256hex(token), userId, kind, new Date(Date.now() + hours * 36e5).toISOString(), nowISO()).run();
  return token;
}
__name(issueToken, "issueToken");
__name2(issueToken, "issueToken");
async function consumeToken(env, token, kind) {
  const hash = await sha256hex(token);
  const row = await env.DB.prepare("SELECT * FROM auth_tokens WHERE token_hash = ? AND kind = ?").bind(hash, kind).first();
  if (!row || row.used)
    return null;
  if (new Date(row.expires_at).getTime() < Date.now())
    return null;
  await env.DB.prepare("UPDATE auth_tokens SET used = 1 WHERE token_hash = ?").bind(hash).run();
  return row.user_id;
}
__name(consumeToken, "consumeToken");
__name2(consumeToken, "consumeToken");
var MEAL_SYSTEM = `You are a nutrition analyser inside a clinical app for cardiometabolic patients.
Given a meal description (and optionally a photo) plus the patient's conditions, estimate the meal.
Return ONLY JSON:
{"items":[{"name":"<item in the language of the input>","carbs_g":<number>,"sugar_g":<number>,"calories":<number>,"sodium_mg":<number>}],
 "verdict":"suitable|caution|unsuitable",
 "advice":"<one or two sentences in the same language as the input, tied to the patient's conditions>"}
Estimate portions from the description; if the portion is unknown assume a typical single serving and say so in advice.
Never claim medical certainty and never invent lab values.`;
async function analyseMeal(env, description, conditions, image) {
  const parts = [];
  if (image)
    parts.push({ inlineData: { mimeType: image.mime, data: image.b64 } });
  parts.push({ text: `Patient conditions: ${conditions.join(", ") || "not recorded"}
Meal: ${description || "(photo only)"}` });
  const raw = await gemini(env, parts, { json: true, system: MEAL_SYSTEM });
  const obj = JSON.parse(raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  const items = (obj.items || []).map((i) => ({
    name: String(i.name || ""),
    carbs_g: Number(i.carbs_g) || 0,
    sugar_g: Number(i.sugar_g) || 0,
    calories: Number(i.calories) || 0,
    sodium_mg: Number(i.sodium_mg) || 0
  }));
  const sum = /* @__PURE__ */ __name2((k) => Number(items.reduce((a, i) => a + (i[k] || 0), 0).toFixed(1)), "sum");
  return {
    items,
    carbs_g: sum("carbs_g"),
    sugar_g: sum("sugar_g"),
    calories: sum("calories"),
    sodium_mg: sum("sodium_mg"),
    verdict: ["suitable", "caution", "unsuitable"].includes(obj.verdict) ? obj.verdict : "caution",
    advice: String(obj.advice || "")
  };
}
__name(analyseMeal, "analyseMeal");
__name2(analyseMeal, "analyseMeal");
var dayKeyOf = /* @__PURE__ */ __name2((iso) => new Date(iso).toISOString().slice(0, 10), "dayKeyOf");
function predictNextSugar(meals, reports) {
  const intakeByDay = {};
  for (const m of meals) {
    const d = dayKeyOf(m.eaten_at);
    intakeByDay[d] = (intakeByDay[d] || 0) + (Number(m.sugar_g) || 0);
  }
  const readingByDay = {};
  for (const r of reports) {
    const s = r.vitals?.sugar;
    if (s === void 0 || s === null)
      continue;
    const d = dayKeyOf(r.date);
    readingByDay[d] = Number(s);
  }
  const pairs = [];
  for (const day of Object.keys(readingByDay)) {
    const prev = /* @__PURE__ */ new Date(day + "T00:00:00Z");
    prev.setUTCDate(prev.getUTCDate() - 1);
    const pk = prev.toISOString().slice(0, 10);
    if (intakeByDay[pk] !== void 0)
      pairs.push({ x: intakeByDay[pk], y: readingByDay[day], day });
  }
  pairs.sort((a, b) => a.day < b.day ? -1 : 1);
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const todayIntake = intakeByDay[today] ?? null;
  if (pairs.length < 3) {
    return {
      available: false,
      reason: "not_enough_pairs",
      paired_days: pairs.length,
      needed: 3,
      today_sugar_intake_g: todayIntake,
      note: "\u0627\u0644\u062A\u0648\u0642\u0639 \u0645\u062D\u062A\u0627\u062C 3 \u0623\u064A\u0627\u0645 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 \u0641\u064A\u0647\u0645 \u0648\u062C\u0628\u0627\u062A \u0645\u0633\u062C\u0644\u0629 \u0648\u0642\u0631\u0627\u0621\u0629 \u0633\u0643\u0631 \u062A\u0627\u0646\u064A \u064A\u0648\u0645."
    };
  }
  const n = pairs.length;
  const mx = pairs.reduce((a, p) => a + p.x, 0) / n;
  const my = pairs.reduce((a, p) => a + p.y, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const p of pairs) {
    sxy += (p.x - mx) * (p.y - my);
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  const r2 = sxx && syy ? sxy * sxy / (sxx * syy) : 0;
  const x0 = todayIntake ?? mx;
  const predicted = Math.max(60, Math.min(400, intercept + slope * x0));
  const spread = Math.sqrt(pairs.reduce((a, p) => a + (p.y - (intercept + slope * p.x)) ** 2, 0) / Math.max(1, n - 2));
  const confidence = n >= 7 && r2 >= 0.5 ? "medium" : n >= 5 ? "low" : "very_low";
  return {
    available: true,
    predicted_next_fasting_sugar: Math.round(predicted),
    band: [Math.round(predicted - 1.96 * spread), Math.round(predicted + 1.96 * spread)],
    basis: { paired_days: n, slope_mgdl_per_g_sugar: Number(slope.toFixed(2)), r2: Number(r2.toFixed(2)), today_sugar_intake_g: todayIntake, used_today_intake: todayIntake !== null },
    confidence,
    points: pairs.slice(-14),
    note: "\u062A\u0642\u062F\u064A\u0631 \u0625\u062D\u0635\u0627\u0626\u064A \u0645\u0646 \u0628\u064A\u0627\u0646\u0627\u062A\u0643 \u0623\u0646\u062A \u0648\u062D\u062F\u0643\u060C \u0645\u0634 \u062A\u0634\u062E\u064A\u0635 \u0648\u0645\u0634 \u0628\u062F\u064A\u0644 \u0639\u0646 \u0642\u064A\u0627\u0633 \u0641\u0639\u0644\u064A."
  };
}
__name(predictNextSugar, "predictNextSugar");
__name2(predictNextSugar, "predictNextSugar");
var PAYMOB_BASE = "https://accept.paymob.com/api";
async function paymobAuth(env) {
  if (!env.PAYMOB_API_KEY)
    throw new Error("PAYMOB_API_KEY is not configured");
  const res = await fetch(`${PAYMOB_BASE}/auth/tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: env.PAYMOB_API_KEY })
  });
  const data = await res.json();
  if (!res.ok || !data.token)
    throw new Error(`Paymob auth failed: ${JSON.stringify(data).slice(0, 200)}`);
  return data.token;
}
__name(paymobAuth, "paymobAuth");
__name2(paymobAuth, "paymobAuth");
async function paymobHmac(secret, obj) {
  const order = obj.order || {};
  const src = obj.source_data || {};
  const fields = [
    obj.amount_cents,
    obj.created_at,
    obj.currency,
    obj.error_occured,
    obj.has_parent_transaction,
    obj.id,
    obj.integration_id,
    obj.is_3d_secure,
    obj.is_auth,
    obj.is_capture,
    obj.is_refunded,
    obj.is_standalone_payment,
    obj.is_voided,
    order.id,
    obj.owner,
    obj.pending,
    src.pan,
    src.sub_type,
    src.type,
    obj.success
  ];
  const msg = fields.map((v) => v === null || v === void 0 ? "" : String(v)).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(paymobHmac, "paymobHmac");
__name2(paymobHmac, "paymobHmac");
async function activateMonths(env, userId, months, note) {
  const doc = await env.DB.prepare("SELECT id, paid_until FROM users WHERE id = ?").bind(userId).first();
  if (!doc)
    return null;
  const now = Date.now();
  const base = doc.paid_until && new Date(doc.paid_until).getTime() > now ? new Date(doc.paid_until).getTime() : now;
  const until = new Date(base);
  until.setMonth(until.getMonth() + months);
  await env.DB.prepare("UPDATE users SET plan = 'active', paid_until = ?, last_payment_at = ? WHERE id = ?").bind(until.toISOString(), nowISO(), userId).run();
  await env.DB.prepare("INSERT INTO audit (id, patient_id, event, actor, date) VALUES (?,?,?,?,?)").bind(uid("aud"), `doctor:${userId}`, `Subscription +${months} month(s) - ${note}`, "Billing", nowISO()).run();
  return until.toISOString();
}
__name(activateMonths, "activateMonths");
__name2(activateMonths, "activateMonths");
var PRICE_EGP = 150;
function subState(row) {
  const now = Date.now();
  const paidUntil = row.paid_until ? new Date(row.paid_until).getTime() : 0;
  const trialEnd = row.trial_ends_at ? new Date(row.trial_ends_at).getTime() : 0;
  if (row.plan === "suspended")
    return { status: "suspended", until: row.paid_until || null, days_left: 0 };
  if (paidUntil > now)
    return { status: "active", until: row.paid_until, days_left: Math.ceil((paidUntil - now) / 864e5) };
  if (trialEnd > now)
    return { status: "trial", until: row.trial_ends_at, days_left: Math.ceil((trialEnd - now) / 864e5) };
  return { status: "due", until: row.paid_until || row.trial_ends_at || null, days_left: 0 };
}
__name(subState, "subState");
__name2(subState, "subState");
var index_default = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method;
    if (method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors(req, env) });
    try {
      const user = await getSessionUser(req, env);
      const isPublic = path === "/api/health" || path.startsWith("/api/auth/") || path.startsWith("/admin/");
      if (!isPublic && !user)
        return json(req, env, { detail: "Not signed in." }, 401);
      if (path === "/api/health" && method === "GET") {
        let dbOk = false, chunks = 0, patients = 0;
        try {
          const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM chunks").first();
          const p = await env.DB.prepare("SELECT COUNT(*) AS n FROM patients").first();
          chunks = c?.n || 0;
          patients = p?.n || 0;
          dbOk = true;
        } catch (e) {
          dbOk = false;
        }
        return json(req, env, {
          status: dbOk ? "ok" : "degraded",
          database: dbOk ? "connected" : "unreachable",
          corpus_chunks: chunks,
          patients,
          model: env.MODEL || "gemini-3.6-flash",
          embed_model: env.EMBED_MODEL || "gemini-embedding-001",
          gemini_key: env.GEMINI_API_KEY ? "configured" : "missing",
          time: nowISO()
        });
      }
      if (path === "/api/auth/signup" && method === "POST") {
        if (!await rateLimit(env, clientKey(req, "signup"), 5, 3600))
          return json(req, env, { detail: "\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u062A\u0633\u062C\u064A\u0644 \u0643\u062A\u064A\u0631\u060C \u0627\u0633\u062A\u0646\u0649 \u0633\u0627\u0639\u0629." }, 429);
        const body = await req.json().catch(() => ({}));
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const fullName = String(body.full_name || "").trim();
        if (!emailOk(email))
          return json(req, env, { detail: "Enter a valid email address." }, 400);
        if (password.length < 8)
          return json(req, env, { detail: "Password must be at least 8 characters." }, 400);
        if (!fullName)
          return json(req, env, { detail: "Full name is required." }, 400);
        const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
        if (exists)
          return json(req, env, { detail: "An account with this email already exists." }, 409);
        const id = uid("usr");
        const salt = b64std(crypto.getRandomValues(new Uint8Array(16)));
        await env.DB.prepare(
          "INSERT INTO users (id, email, role, full_name, clinic, specialty, password_hash, salt, created_at, plan, trial_ends_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
        ).bind(id, email, "doctor", fullName, String(body.clinic || ""), String(body.specialty || ""), await hashPassword(password, salt), salt, nowISO(), "trial", new Date(Date.now() + 14 * 864e5).toISOString()).run();
        const token = await createSession(env, id);
        const verifyToken = await issueToken(env, id, "verify", 48);
        const link = `${new URL(req.url).origin}/verify?token=${verifyToken}`;
        const mailed = await sendMail(env, email, "\u0641\u0639\u0651\u0644 \u062D\u0633\u0627\u0628\u0643 \u0641\u064A CardioOS", `\u0623\u0647\u0644\u0627\u064B ${fullName},

\u0641\u0639\u0651\u0644 \u062D\u0633\u0627\u0628\u0643 \u0645\u0646 \u0627\u0644\u0631\u0627\u0628\u0637: ${link}

\u0627\u0644\u0631\u0627\u0628\u0637 \u0635\u0627\u0644\u062D 48 \u0633\u0627\u0639\u0629.`);
        return jsonCookie(req, env, {
          user: { id, email, role: "doctor", full_name: fullName, clinic: body.clinic || "", specialty: body.specialty || "", email_verified: 0 },
          verification: { email_sent: mailed, link: mailed ? null : link, note: mailed ? null : "\u0644\u0645 \u064A\u062A\u0645 \u0625\u0631\u0633\u0627\u0644 \u0628\u0631\u064A\u062F: \u0645\u0641\u064A\u0634 \u0645\u0632\u0648\u0651\u062F \u0628\u0631\u064A\u062F \u0645\u0636\u0628\u0648\u0637\u060C \u0641\u0627\u0644\u0631\u0627\u0628\u0637 \u0638\u0627\u0647\u0631 \u0647\u0646\u0627 \u0644\u0644\u062A\u0641\u0639\u064A\u0644." }
        }, sessionCookie(token));
      }
      if (path === "/api/auth/login" && method === "POST") {
        if (!await rateLimit(env, clientKey(req, "login"), 20, 600))
          return json(req, env, { detail: "\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u062F\u062E\u0648\u0644 \u0643\u062A\u064A\u0631\u060C \u0627\u0633\u062A\u0646\u0649 10 \u062F\u0642\u0627\u064A\u0642." }, 429);
        const body = await req.json().catch(() => ({}));
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
        if (!row)
          return json(req, env, { detail: "Wrong email or password." }, 401);
        const hash = await hashPassword(password, row.salt);
        if (hash !== row.password_hash)
          return json(req, env, { detail: "Wrong email or password." }, 401);
        const token = await createSession(env, row.id);
        let patientId = null;
        if (row.role === "patient") {
          const pat = await env.DB.prepare("SELECT id FROM patients WHERE user_id = ?").bind(row.id).first();
          patientId = pat?.id || null;
        }
        return jsonCookie(req, env, {
          user: { id: row.id, email: row.email, role: row.role, full_name: row.full_name, clinic: row.clinic, specialty: row.specialty, email_verified: !!row.email_verified },
          patient_id: patientId
        }, sessionCookie(token));
      }
      if (path === "/api/auth/logout" && method === "POST") {
        const token = readCookie(req, COOKIE);
        if (token)
          await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256hex(token)).run();
        return jsonCookie(req, env, { ok: true }, `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
      }
      if (path === "/api/auth/verify" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const userId = await consumeToken(env, String(body.token || ""), "verify");
        if (!userId)
          return json(req, env, { detail: "\u0627\u0644\u0631\u0627\u0628\u0637 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D \u0623\u0648 \u0645\u0646\u062A\u0647\u064A." }, 400);
        await env.DB.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").bind(userId).run();
        return json(req, env, { verified: true });
      }
      if (path === "/api/auth/resend-verification" && method === "POST") {
        if (!user)
          return json(req, env, { detail: "Not signed in." }, 401);
        if (!await rateLimit(env, clientKey(req, "resend"), 5, 3600))
          return json(req, env, { detail: "\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0643\u062A\u064A\u0631\u060C \u0627\u0633\u062A\u0646\u0649 \u0633\u0627\u0639\u0629." }, 429);
        const row = await env.DB.prepare("SELECT email, full_name, email_verified FROM users WHERE id = ?").bind(user.id).first();
        if (row?.email_verified)
          return json(req, env, { already: true });
        const t = await issueToken(env, user.id, "verify", 48);
        const link = `${new URL(req.url).origin}/verify?token=${t}`;
        const mailed = await sendMail(env, row.email, "\u0641\u0639\u0651\u0644 \u062D\u0633\u0627\u0628\u0643 \u0641\u064A CardioOS", `\u0631\u0627\u0628\u0637 \u0627\u0644\u062A\u0641\u0639\u064A\u0644: ${link}`);
        return json(req, env, { email_sent: mailed, link: mailed ? null : link });
      }
      if (path === "/api/auth/forgot" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const email = String(body.email || "").trim().toLowerCase();
        if (!await rateLimit(env, clientKey(req, "forgot"), 5, 3600))
          return json(req, env, { detail: "\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0643\u062A\u064A\u0631\u060C \u0627\u0633\u062A\u0646\u0649 \u0633\u0627\u0639\u0629." }, 429);
        const row = await env.DB.prepare("SELECT id, email FROM users WHERE email = ?").bind(email).first();
        if (!row)
          return json(req, env, { sent: true, note: "\u0644\u0648 \u0627\u0644\u0625\u064A\u0645\u064A\u0644 \u0645\u0633\u062C\u0644 \u0647\u064A\u0648\u0635\u0644\u0643 \u0631\u0627\u0628\u0637." });
        const t = await issueToken(env, row.id, "reset", 2);
        const link = `${new URL(req.url).origin}/reset?token=${t}`;
        const mailed = await sendMail(env, row.email, "\u0625\u0639\u0627\u062F\u0629 \u062A\u0639\u064A\u064A\u0646 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 - CardioOS", `\u0631\u0627\u0628\u0637 \u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u062A\u0639\u064A\u064A\u0646 (\u0635\u0627\u0644\u062D \u0633\u0627\u0639\u062A\u064A\u0646): ${link}

\u0644\u0648 \u0645\u0634 \u0625\u0646\u062A \u0627\u0644\u0644\u064A \u0637\u0644\u0628\u062A\u060C \u062A\u062C\u0627\u0647\u0644 \u0627\u0644\u0631\u0633\u0627\u0644\u0629.`);
        return json(req, env, { sent: true, email_sent: mailed, link: mailed ? null : link, note: mailed ? null : "\u0645\u0641\u064A\u0634 \u0645\u0632\u0648\u0651\u062F \u0628\u0631\u064A\u062F \u0645\u0636\u0628\u0648\u0637\u060C \u0641\u0627\u0644\u0631\u0627\u0628\u0637 \u0638\u0627\u0647\u0631 \u0647\u0646\u0627." });
      }
      if (path === "/api/auth/reset" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const password = String(body.password || "");
        if (password.length < 8)
          return json(req, env, { detail: "\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 8 \u062D\u0631\u0648\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644." }, 400);
        const userId = await consumeToken(env, String(body.token || ""), "reset");
        if (!userId)
          return json(req, env, { detail: "\u0627\u0644\u0631\u0627\u0628\u0637 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D \u0623\u0648 \u0645\u0646\u062A\u0647\u064A." }, 400);
        const salt = b64std(crypto.getRandomValues(new Uint8Array(16)));
        await env.DB.prepare("UPDATE users SET password_hash = ?, salt = ? WHERE id = ?").bind(await hashPassword(password, salt), salt, userId).run();
        await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
        return json(req, env, { reset: true });
      }
      if (path === "/api/auth/me" && method === "GET") {
        if (!user)
          return json(req, env, { user: null }, 200);
        let patientId = null;
        let doctorName = null;
        if (user.role === "patient") {
          const pat = await env.DB.prepare("SELECT p.id, d.full_name AS doctor_name FROM patients p LEFT JOIN users d ON d.id = p.doctor_id WHERE p.user_id = ?").bind(user.id).first();
          patientId = pat?.id || null;
          doctorName = pat?.doctor_name || null;
        }
        let billing = null;
        if (user.role === "doctor") {
          const b = await env.DB.prepare("SELECT plan, trial_ends_at, paid_until FROM users WHERE id = ?").bind(user.id).first();
          const st = subState(b || {});
          billing = { ...st, price_egp: PRICE_EGP, active: st.status === "active" || st.status === "trial" };
        }
        const evRow = await env.DB.prepare("SELECT email_verified FROM users WHERE id = ?").bind(user.id).first();
        const evFlag = !!(evRow && evRow.email_verified);
        return json(req, env, { user: { ...user, email_verified: evFlag }, patient_id: patientId, doctor_name: doctorName, email_verified: evFlag, billing });
      }
      if (path === "/api/auth/join" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const code = String(body.invite_code || "").trim().toUpperCase();
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const fullName = String(body.full_name || "").trim();
        if (!code)
          return json(req, env, { detail: "Invite code is required." }, 400);
        if (!emailOk(email))
          return json(req, env, { detail: "Enter a valid email address." }, 400);
        if (password.length < 8)
          return json(req, env, { detail: "Password must be at least 8 characters." }, 400);
        const pat = await env.DB.prepare("SELECT * FROM patients WHERE invite_code = ?").bind(code).first();
        if (!pat)
          return json(req, env, { detail: "This invite code is not valid." }, 404);
        if (pat.user_id)
          return json(req, env, { detail: "This invite code has already been used." }, 409);
        const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
        if (exists)
          return json(req, env, { detail: "An account with this email already exists." }, 409);
        const id = uid("usr");
        const salt = b64std(crypto.getRandomValues(new Uint8Array(16)));
        await env.DB.prepare(
          "INSERT INTO users (id, email, role, full_name, clinic, specialty, password_hash, salt, created_at) VALUES (?,?,?,?,?,?,?,?,?)"
        ).bind(id, email, "patient", fullName || pat.display_name, "", "", await hashPassword(password, salt), salt, nowISO()).run();
        await env.DB.prepare("UPDATE patients SET user_id = ?, invite_code = NULL, display_name = COALESCE(NULLIF(display_name,''), ?) WHERE id = ?").bind(id, fullName || pat.display_name, pat.id).run();
        await logAudit(env, pat.id, "Patient activated their account", "Patient");
        const token = await createSession(env, id);
        return jsonCookie(req, env, {
          user: { id, email, role: "patient", full_name: fullName || pat.display_name },
          patient_id: pat.id
        }, sessionCookie(token));
      }
      if (path === "/api/billing/paymob/webhook" && method === "POST") {
        const url2 = new URL(req.url);
        const received = url2.searchParams.get("hmac") || "";
        const body = await req.json().catch(() => ({}));
        const obj = body.obj || {};
        if (!env.PAYMOB_HMAC_SECRET)
          return json(req, env, { detail: "HMAC secret not configured" }, 500);
        const expected = await paymobHmac(env.PAYMOB_HMAC_SECRET, obj);
        if (!received || received.toLowerCase() !== expected) {
          return json(req, env, { detail: "HMAC mismatch" }, 401);
        }
        const merchant = String(obj.order?.merchant_order_id || "");
        const pay = await env.DB.prepare("SELECT * FROM payments WHERE merchant_order_id = ?").bind(merchant).first();
        if (!pay)
          return json(req, env, { ok: true, note: "unknown order" });
        if (obj.success === true || obj.success === "true") {
          await env.DB.prepare("UPDATE payments SET status = 'paid', paymob_order_id = ?, raw = ?, updated_at = ? WHERE id = ?").bind(String(obj.order?.id || ""), JSON.stringify(body).slice(0, 4e3), nowISO(), pay.id).run();
          const until = await activateMonths(env, pay.user_id, pay.months, `paymob ${obj.id}`);
          return json(req, env, { ok: true, activated_until: until });
        }
        await env.DB.prepare("UPDATE payments SET status = 'failed', raw = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(body).slice(0, 4e3), nowISO(), pay.id).run();
        return json(req, env, { ok: true, status: "failed" });
      }
      if (path === "/api/billing/status" && method === "GET") {
        if (user.role !== "doctor")
          return json(req, env, { detail: "Doctors only." }, 403);
        const b = await env.DB.prepare("SELECT plan, trial_ends_at, paid_until, last_payment_at FROM users WHERE id = ?").bind(user.id).first();
        const pays = (await env.DB.prepare("SELECT id, months, amount_cents, status, method, created_at FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 20").bind(user.id).all()).results || [];
        return json(req, env, {
          ...subState(b || {}),
          price_egp: PRICE_EGP,
          paymob_ready: !!(env.PAYMOB_API_KEY && env.PAYMOB_INTEGRATION_ID && env.PAYMOB_IFRAME_ID),
          wallet_ready: !!env.PAYMOB_INTEGRATION_ID_WALLET,
          payments: pays
        });
      }
      if (path === "/api/billing/paymob/checkout" && method === "POST") {
        if (user.role !== "doctor")
          return json(req, env, { detail: "Doctors only." }, 403);
        const body = await req.json().catch(() => ({}));
        const months = Math.max(1, Math.min(12, Number(body.months) || 1));
        const method2 = body.method === "wallet" ? "wallet" : "card";
        const integrationId = method2 === "wallet" ? env.PAYMOB_INTEGRATION_ID_WALLET : env.PAYMOB_INTEGRATION_ID;
        if (!env.PAYMOB_API_KEY || !integrationId || !env.PAYMOB_IFRAME_ID) {
          return json(req, env, { detail: "\u0628\u0648\u0627\u0628\u0629 \u0627\u0644\u062F\u0641\u0639 \u0644\u0633\u0647 \u0645\u0634 \u0645\u062A\u0641\u0639\u0651\u0644\u0629 \u0639\u0644\u0649 \u0627\u0644\u062D\u0633\u0627\u0628. \u0627\u0633\u062A\u062E\u062F\u0645\u064A \u0627\u0644\u062A\u062C\u062F\u064A\u062F \u0627\u0644\u064A\u062F\u0648\u064A \u0645\u0646 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u0645\u0624\u0642\u062A\u0627\u064B.", paymob_ready: false }, 503);
        }
        const amount = months * PRICE_EGP * 100;
        const merchantOrder = `${user.id}:${months}:${Date.now()}`;
        try {
          const token = await paymobAuth(env);
          const ordRes = await fetch(`${PAYMOB_BASE}/ecommerce/orders`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ auth_token: token, delivery_needed: false, amount_cents: amount, currency: "EGP", merchant_order_id: merchantOrder, items: [] })
          });
          const ord = await ordRes.json();
          if (!ordRes.ok || !ord.id)
            throw new Error(`order failed: ${JSON.stringify(ord).slice(0, 200)}`);
          const keyRes = await fetch(`${PAYMOB_BASE}/acceptance/payment_keys`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              auth_token: token,
              amount_cents: amount,
              expiration: 3600,
              order_id: ord.id,
              currency: "EGP",
              integration_id: Number(integrationId),
              billing_data: {
                first_name: (user.full_name || "Doctor").split(" ")[0] || "Doctor",
                last_name: (user.full_name || "CardioOS").split(" ").slice(1).join(" ") || "CardioOS",
                email: user.email,
                phone_number: "NA",
                street: "NA",
                building: "NA",
                floor: "NA",
                apartment: "NA",
                city: "NA",
                state: "NA",
                country: "EGY",
                postal_code: "NA"
              }
            })
          });
          const pk = await keyRes.json();
          if (!keyRes.ok || !pk.token)
            throw new Error(`payment key failed: ${JSON.stringify(pk).slice(0, 200)}`);
          await env.DB.prepare("INSERT INTO payments (id, user_id, months, amount_cents, currency, merchant_order_id, paymob_order_id, status, method, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(uid("pay"), user.id, months, amount, "EGP", merchantOrder, String(ord.id), "pending", method2, nowISO(), nowISO()).run();
          return json(req, env, {
            ok: true,
            months,
            amount_egp: months * PRICE_EGP,
            iframe_url: `${PAYMOB_BASE}/acceptance/iframes/${env.PAYMOB_IFRAME_ID}?payment_token=${pk.token}`
          });
        } catch (e) {
          return json(req, env, { detail: `\u062A\u0639\u0630\u0651\u0631 \u0628\u062F\u0621 \u0627\u0644\u062F\u0641\u0639: ${String(e?.message || e).slice(0, 200)}` }, 502);
        }
      }
      if (path === "/admin/bootstrap-admin" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        if (!emailOk(email) || password.length < 10)
          return json(req, env, { detail: "email + password (10+ chars) required" }, 400);
        const salt = b64std(crypto.getRandomValues(new Uint8Array(16)));
        const hash = await hashPassword(password, salt);
        const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
        if (existing) {
          await env.DB.prepare("UPDATE users SET role = 'admin', password_hash = ?, salt = ?, email_verified = 1 WHERE id = ?").bind(hash, salt, existing.id).run();
          return json(req, env, { updated: true, id: existing.id });
        }
        const id = uid("usr");
        await env.DB.prepare(
          "INSERT INTO users (id, email, role, full_name, clinic, specialty, password_hash, salt, created_at, plan, email_verified) VALUES (?,?,?,?,?,?,?,?,?,?,1)"
        ).bind(id, email, "admin", String(body.full_name || "Admin"), "", "", hash, salt, nowISO(), "active").run();
        return json(req, env, { created: true, id });
      }
      if (path.startsWith("/api/admin/")) {
        if (!user || user.role !== "admin")
          return json(req, env, { detail: "Not allowed." }, 403);
        if (path === "/api/admin/overview" && method === "GET") {
          const docs = (await env.DB.prepare("SELECT id, email, full_name, clinic, plan, trial_ends_at, paid_until, last_payment_at, created_at FROM users WHERE role = 'doctor' ORDER BY created_at DESC").all()).results || [];
          const out = [];
          for (const d of docs) {
            const st = subState(d);
            const pc = await env.DB.prepare("SELECT COUNT(*) AS n FROM patients WHERE doctor_id = ?").bind(d.id).first();
            out.push({ ...d, ...st, patients: pc?.n || 0, due: st.status === "due" || st.status === "suspended" });
          }
          const totals = {
            doctors: out.length,
            active: out.filter((d) => d.status === "active").length,
            trial: out.filter((d) => d.status === "trial").length,
            due: out.filter((d) => d.status === "due").length,
            suspended: out.filter((d) => d.status === "suspended").length,
            patients: out.reduce((a, d) => a + d.patients, 0),
            mrr_egp: out.filter((d) => d.status === "active").length * PRICE_EGP
          };
          return json(req, env, { doctors: out, totals, price_egp: PRICE_EGP });
        }
        const sub = path.match(/^\/api\/admin\/doctors\/([^/]+)\/subscription$/);
        if (sub && method === "POST") {
          const id = decodeURIComponent(sub[1]);
          const body = await req.json().catch(() => ({}));
          const months = Math.max(1, Math.min(24, Number(body.months) || 1));
          const doc = await env.DB.prepare("SELECT id, plan, paid_until FROM users WHERE id = ? AND role = 'doctor'").bind(id).first();
          if (!doc)
            return json(req, env, { detail: "Doctor not found." }, 404);
          const now = Date.now();
          const base = doc.paid_until && new Date(doc.paid_until).getTime() > now ? new Date(doc.paid_until).getTime() : now;
          const until = new Date(base);
          until.setMonth(until.getMonth() + months);
          await env.DB.prepare("UPDATE users SET plan = 'active', paid_until = ?, last_payment_at = ? WHERE id = ?").bind(until.toISOString(), nowISO(), id).run();
          await env.DB.prepare("INSERT INTO audit (id, patient_id, event, actor, date) VALUES (?,?,?,?,?)").bind(uid("aud"), `doctor:${id}`, `Subscription activated for ${months} month(s)${body.note ? ` - ${String(body.note).slice(0, 80)}` : ""}`, "Admin", nowISO()).run();
          return json(req, env, { ok: true, plan: "active", paid_until: until.toISOString(), months, amount_egp: months * PRICE_EGP });
        }
        const sus = path.match(/^\/api\/admin\/doctors\/([^/]+)\/(suspend|resume)$/);
        if (sus && method === "POST") {
          const id = decodeURIComponent(sus[1]);
          const action = sus[2];
          const doc = await env.DB.prepare("SELECT id, paid_until FROM users WHERE id = ? AND role = 'doctor'").bind(id).first();
          if (!doc)
            return json(req, env, { detail: "Doctor not found." }, 404);
          const plan = action === "suspend" ? "suspended" : doc.paid_until && new Date(doc.paid_until).getTime() > Date.now() ? "active" : "trial";
          await env.DB.prepare("UPDATE users SET plan = ? WHERE id = ?").bind(plan, id).run();
          return json(req, env, { ok: true, plan });
        }
        return json(req, env, { detail: `No admin route for ${method} ${path}` }, 404);
      }
      if (path === "/api/doctor/overview" && method === "GET") {
        const patients = await listPatients(env, user);
        const all = [];
        for (const p of patients) {
          const reps = await patientReports(env, p.id);
          for (const r of reps)
            all.push({ ...r, patient_name: p.display_name || p.id });
        }
        const urgent = all.filter((r) => r.kind === "consultation_urgent" && r.status !== "reviewed");
        const unreviewed = all.filter((r) => r.status !== "reviewed");
        return json(req, env, {
          total_patients: patients.length,
          urgent_count: urgent.length,
          new_reports_count: unreviewed.length,
          total_reports_count: all.length,
          urgent_cases: urgent.slice(0, 10),
          activity_feed: all.sort((a, b) => a.date < b.date ? 1 : -1).slice(0, 20)
        });
      }
      if (path === "/api/doctor/query" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const query = String(body.query || "").trim();
        if (!query)
          return json(req, env, { detail: "Query cannot be empty." }, 400);
        if (!await rateLimit(env, `query:${user.id}`, 120, 3600))
          return json(req, env, { detail: "\u0648\u0635\u0644\u062A \u062D\u062F 120 \u0633\u0624\u0627\u0644 \u0641\u064A \u0627\u0644\u0633\u0627\u0639\u0629 \u0639\u0644\u0649 \u0627\u0644\u062D\u0633\u0627\u0628 \u062F\u0647." }, 429);
        const patientContext = body.patient_context ? String(body.patient_context).slice(0, 1500) : void 0;
        const r = await answerQuestion(env, query, patientContext);
        if (body.patient_id)
          await logAudit(env, body.patient_id, `Clinical RAG search: ${query.slice(0, 60)}`, "Doctor");
        if (r.upstream_error)
          return json(req, env, { detail: r.answer, upstream_error: true, reason: r.reason || null }, 503);
        return json(req, env, {
          answer: r.answer,
          refused: r.refused,
          confidence: r.confidence,
          confidence_score: r.confidence_score,
          elapsed_seconds: r.elapsed_seconds,
          citations: r.citations.map((c, i) => ({ id: i + 1, ...c, snippet: r.retrieved[i]?.text?.slice(0, 300) || "" })),
          retrieved: r.retrieved.map((h) => ({ id: h.id, document: h.document, page: h.page, source: h.source, score: h.score })),
          reason: r.reason || null
        });
      }
      const aiSummary = path.match(/^\/api\/doctor\/ai-summary\/(.+)$/);
      if (aiSummary && method === "POST") {
        const pid = decodeURIComponent(aiSummary[1]);
        if (user.role !== "doctor" || !await canAccess(env, user, pid))
          return json(req, env, { detail: "Not allowed." }, 403);
        const pat = await env.DB.prepare("SELECT * FROM patients WHERE id = ?").bind(pid).first();
        if (!pat)
          return json(req, env, { detail: "Patient not found." }, 404);
        const reports = await patientReports(env, pid);
        if (!reports.length)
          return json(req, env, { detail: "No reports recorded for this patient yet, so there is nothing to summarise." }, 409);
        const vitals = latestVitals(reports);
        const notes = await env.DB.prepare("SELECT * FROM notes WHERE patient_id = ? ORDER BY date DESC LIMIT 3").bind(pid).all();
        const data = `Patient: ${pat.display_name || pid}
Latest vitals: ${JSON.stringify(vitals)}
Reports (${reports.length}):
` + reports.slice(0, 6).map((r) => `- [${r.date}] ${r.kind} | note: ${r.message || "-"} | vitals: ${JSON.stringify(r.vitals)} | symptoms: ${r.symptoms.join(", ") || "-"}`).join("\n") + ((notes.results || []).length ? `
Doctor notes:
${(notes.results || []).map((n) => `- ${n.doctor_name}: ${n.text}`).join("\n")}` : "");
        const summary = await gemini(env, [{ text: `Summarise this patient's record for the treating doctor in 4 short points (current state, trend, recurring symptoms, suggested next step). Use only the data below and say plainly when something is missing.

${data}` }]);
        await logAudit(env, pid, "Generated AI clinical case summary", "Doctor");
        return json(req, env, { summary, generated_at: nowISO() });
      }
      if (path === "/api/patients" && method === "GET") {
        const patients = await listPatients(env, user);
        const out = [];
        for (const p of patients) {
          const reps = await patientReports(env, p.id);
          const vitals = latestVitals(reps);
          const critical = !!vitals && ((vitals.systolic || 0) >= 140 || (vitals.diastolic || 0) >= 90);
          out.push({
            id: p.id,
            display_name: p.display_name || p.id,
            registered_at: p.registered_at,
            latest_vitals: vitals,
            reports_count: reps.length,
            has_unreviewed: reps.some((r) => r.status === "new"),
            has_urgent: reps.some((r) => r.kind === "consultation_urgent" && r.status !== "reviewed"),
            is_critical: critical
          });
        }
        return json(req, env, out);
      }
      if (path === "/api/patients" && method === "POST") {
        if (user.role !== "doctor")
          return json(req, env, { detail: "Only a doctor account can add patients." }, 403);
        {
          const b = await env.DB.prepare("SELECT plan, trial_ends_at, paid_until FROM users WHERE id = ?").bind(user.id).first();
          const st = subState(b || {});
          if (st.status === "due" || st.status === "suspended") {
            return json(req, env, { detail: "\u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643 \u0645\u0646\u062A\u0647\u064A. \u0627\u0644\u062A\u062C\u062F\u064A\u062F 150 \u062C\u0646\u064A\u0647 \u0641\u064A \u0627\u0644\u0634\u0647\u0631 \u0645\u0646 \u0627\u0644\u0625\u062F\u0627\u0631\u0629\u060C \u0648\u0628\u0639\u062F\u0647\u0627 \u062A\u0642\u062F\u0631 \u062A\u0636\u064A\u0641 \u0645\u0631\u0636\u0649.", status: st.status, price_egp: PRICE_EGP }, 402);
          }
        }
        const body = await req.json().catch(() => ({}));
        const displayName = String(body.display_name || "").trim();
        if (!displayName)
          return json(req, env, { detail: "Patient name is required." }, 400);
        const id = uid("pat");
        const invite = b64url(crypto.getRandomValues(new Uint8Array(9))).toUpperCase().slice(0, 10);
        await env.DB.prepare("INSERT INTO patients (id, display_name, registered_at, doctor_id, invite_code) VALUES (?,?,?,?,?)").bind(id, displayName, nowISO(), user.id, invite).run();
        await logAudit(env, id, `Patient added by ${user.full_name}`, "Doctor");
        return json(req, env, { id, display_name: displayName, invite_code: invite, invite_link: `/join?code=${invite}`, status: "created" });
      }
      const patientGet = path.match(/^\/api\/patients\/([^/]+)$/);
      if (patientGet && method === "GET") {
        const pid = decodeURIComponent(patientGet[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        const pat = await env.DB.prepare("SELECT * FROM patients WHERE id = ?").bind(pid).first();
        if (!pat)
          return json(req, env, { detail: "Patient not found." }, 404);
        const reports = await patientReports(env, pid);
        const notes = (await env.DB.prepare("SELECT * FROM notes WHERE patient_id = ? ORDER BY date DESC").bind(pid).all()).results || [];
        const prof = await env.DB.prepare("SELECT * FROM profile WHERE patient_id = ?").bind(pid).first();
        const trends = {};
        for (const f of VITAL_FIELDS) {
          trends[f] = reports.filter((r) => r.vitals && r.vitals[f] !== void 0 && r.vitals[f] !== null).map((r) => ({ date: r.date, value: r.vitals[f] })).reverse();
        }
        return json(req, env, {
          id: pid,
          display_name: pat.display_name || pid,
          registered_at: pat.registered_at,
          latest_vitals: latestVitals(reports),
          reports,
          notes,
          audit_log: await auditLog(env, pid),
          trends,
          profile: prof ? { conditions: safeParse(prof.conditions, []), notes: prof.notes || "", updated_at: prof.updated_at } : { conditions: [], notes: "" }
        });
      }
      const profilePost = path.match(/^\/api\/patient\/profile\/([^/]+)$/);
      if (profilePost && method === "POST") {
        const pid = decodeURIComponent(profilePost[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        const body = await req.json().catch(() => ({}));
        const conditions = JSON.stringify(body.conditions || []);
        const notes = String(body.notes || "");
        await env.DB.prepare(
          "INSERT INTO profile (patient_id, conditions, notes, updated_at) VALUES (?,?,?,?) ON CONFLICT(patient_id) DO UPDATE SET conditions=excluded.conditions, notes=excluded.notes, updated_at=excluded.updated_at"
        ).bind(pid, conditions, notes, nowISO()).run();
        await logAudit(env, pid, "Updated medical profile", "Patient");
        return json(req, env, { status: "saved", profile: { conditions: body.conditions || [], notes, updated_at: nowISO() } });
      }
      const reportsPost = path.match(/^\/api\/patients\/([^/]+)\/reports$/);
      if (reportsPost && method === "POST") {
        const pid = decodeURIComponent(reportsPost[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        const body = await req.json().catch(() => ({}));
        const kind = String(body.kind || "daily");
        const vitals = body.vitals || {};
        const cleanVitals = {};
        for (const f of VITAL_FIELDS) {
          const v = vitals[f];
          if (v !== void 0 && v !== null && v !== "" && !Number.isNaN(Number(v)))
            cleanVitals[f] = Number(v);
        }
        const id = uid("rep");
        await env.DB.prepare(
          "INSERT INTO reports (id, patient_id, kind, message, vitals, symptoms, is_emergency, status, date) VALUES (?,?,?,?,?,?,?,?,?)"
        ).bind(id, pid, kind, String(body.message || ""), JSON.stringify(cleanVitals), JSON.stringify(body.symptoms || []), body.is_emergency ? 1 : 0, "new", nowISO()).run();
        await logAudit(env, pid, `Submitted ${kind} report`, "Patient");
        return json(req, env, { report_id: id, status: "success" });
      }
      const reportDelete = path.match(/^\/api\/patients\/([^/]+)\/reports\/([^/]+)$/);
      if (reportDelete && method === "DELETE") {
        const pid = decodeURIComponent(reportDelete[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        await env.DB.prepare("DELETE FROM reports WHERE id = ? AND patient_id = ?").bind(reportDelete[2], pid).run();
        return json(req, env, { status: "deleted" });
      }
      const reportReview = path.match(/^\/api\/patients\/([^/]+)\/reports\/([^/]+)\/review$/);
      if (reportReview && method === "POST") {
        const pid = decodeURIComponent(reportReview[1]);
        if (user.role !== "doctor" || !await canAccess(env, user, pid))
          return json(req, env, { detail: "Not allowed." }, 403);
        await env.DB.prepare("UPDATE reports SET status = 'reviewed' WHERE id = ? AND patient_id = ?").bind(reportReview[2], pid).run();
        await logAudit(env, pid, "Doctor reviewed a report", "Doctor");
        return json(req, env, { status: "reviewed" });
      }
      const notesPost = path.match(/^\/api\/patients\/([^/]+)\/notes$/);
      if (notesPost && method === "POST") {
        const pid = decodeURIComponent(notesPost[1]);
        if (user.role !== "doctor" || !await canAccess(env, user, pid))
          return json(req, env, { detail: "Not allowed." }, 403);
        const body = await req.json().catch(() => ({}));
        if (!body.note_text)
          return json(req, env, { detail: "note_text is required." }, 400);
        const id = uid("note");
        await env.DB.prepare("INSERT INTO notes (id, patient_id, text, doctor_name, date) VALUES (?,?,?,?,?)").bind(id, pid, String(body.note_text), String(body.doctor_name || "Dr. CardioOS"), nowISO()).run();
        await logAudit(env, pid, "Doctor note added", "Doctor");
        return json(req, env, { note_id: id, status: "created" });
      }
      const noteDelete = path.match(/^\/api\/patients\/([^/]+)\/notes\/([^/]+)$/);
      if (noteDelete && method === "DELETE") {
        const pid = decodeURIComponent(noteDelete[1]);
        if (user.role !== "doctor" || !await canAccess(env, user, pid))
          return json(req, env, { detail: "Not allowed." }, 403);
        await env.DB.prepare("DELETE FROM notes WHERE id = ? AND patient_id = ?").bind(noteDelete[2], pid).run();
        await logAudit(env, pid, "Doctor note deleted", "Doctor");
        return json(req, env, { status: "deleted" });
      }
      const exportGet = path.match(/^\/api\/patients\/([^/]+)\/export$/);
      if (exportGet && method === "GET") {
        const pid = decodeURIComponent(exportGet[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        const pat = await env.DB.prepare("SELECT * FROM patients WHERE id = ?").bind(pid).first();
        if (!pat)
          return json(req, env, { detail: "Patient not found." }, 404);
        const reports = await patientReports(env, pid);
        const notes = (await env.DB.prepare("SELECT * FROM notes WHERE patient_id = ? ORDER BY date DESC").bind(pid).all()).results || [];
        const vitals = latestVitals(reports);
        let txt = "==================================================\n      CardioOS - Clinical Summary Export\n==================================================\n";
        txt += `Patient: ${pat.display_name || pid}
Patient ID: ${pid}
Exported: ${nowISO()}

--- LATEST VITALS ---
`;
        txt += vitals ? Object.entries(vitals).map(([k, v]) => `- ${k}: ${v}`).join("\n") : "No vitals recorded yet.";
        txt += "\n\n--- PATIENT REPORTS ---\n";
        txt += reports.length ? reports.slice(0, 15).map((r) => `[${r.date}] ${r.kind} (${r.status})
  note: ${r.message || "-"}
  vitals: ${JSON.stringify(r.vitals)}`).join("\n") : "No reports recorded yet.";
        txt += "\n\n--- DOCTOR NOTES ---\n";
        txt += notes.length ? notes.map((n) => `[${n.date}] ${n.doctor_name}: ${n.text}`).join("\n") : "No doctor notes recorded yet.";
        txt += "\n\n==================================================\nEnd of CardioOS clinical summary.\n";
        return json(req, env, { filename: `${pid}_clinical_summary.txt`, text: txt });
      }
      const benchGet = path.match(/^\/api\/benchmarking\/([^/]+)$/);
      if (benchGet && method === "GET") {
        const pid = decodeURIComponent(benchGet[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        const reports = await patientReports(env, pid);
        const mine = latestVitals(reports);
        if (!mine)
          return json(req, env, { patient_id: pid, benchmarks: {}, note: "No vitals recorded for this patient yet." });
        const allPatients = await listPatients(env, user);
        const population = {};
        for (const p of allPatients) {
          const v = latestVitals(await patientReports(env, p.id));
          if (!v)
            continue;
          for (const [k, val] of Object.entries(v)) {
            if (val === null || val === void 0)
              continue;
            (population[k] ||= []).push(Number(val));
          }
        }
        const labels = { systolic: "\u0627\u0644\u0636\u063A\u0637 \u0627\u0644\u0627\u0646\u0642\u0628\u0627\u0636\u064A (mmHg)", diastolic: "\u0627\u0644\u0636\u063A\u0637 \u0627\u0644\u0627\u0646\u0628\u0633\u0627\u0637\u064A (mmHg)", sugar: "\u0633\u0643\u0631 \u0627\u0644\u062F\u0645 (mg/dL)", weight: "\u0627\u0644\u0648\u0632\u0646 (kg)" };
        const benchmarks = {};
        for (const [k, val] of Object.entries(mine)) {
          if (val === null)
            continue;
          const pop = population[k] || [];
          if (pop.length < 2) {
            benchmarks[k] = { label: labels[k] || k, value: val, total_patients: pop.length, note: "Not enough patients with this measurement to compare (needs 2 or more)." };
            continue;
          }
          const avg = pop.reduce((a, b) => a + b, 0) / pop.length;
          benchmarks[k] = {
            label: labels[k] || k,
            value: val,
            population_avg: Number(avg.toFixed(1)),
            delta: Number((val - avg).toFixed(1)),
            percentile: Math.round(pop.filter((v) => v <= val).length / pop.length * 100),
            total_patients: pop.length
          };
        }
        return json(req, env, { patient_id: pid, benchmarks });
      }
      const auditGet = path.match(/^\/api\/audit-log\/([^/]+)$/);
      if (auditGet && method === "GET") {
        const pid = decodeURIComponent(auditGet[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        return json(req, env, await auditLog(env, pid));
      }
      const mealsRoute = path.match(/^\/api\/patients\/([^/]+)\/meals$/);
      if (mealsRoute && method === "GET") {
        const pid = decodeURIComponent(mealsRoute[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        const rows = (await env.DB.prepare("SELECT * FROM meals WHERE patient_id = ? ORDER BY eaten_at DESC LIMIT 100").bind(pid).all()).results || [];
        return json(req, env, { meals: rows.map((m) => ({ ...m, items: safeParse(m.items, []) })) });
      }
      if (mealsRoute && method === "POST") {
        const pid = decodeURIComponent(mealsRoute[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        if (!await rateLimit(env, `meal:${user.id}`, 60, 3600))
          return json(req, env, { detail: "\u0648\u0635\u0644\u062A \u062D\u062F 60 \u0648\u062C\u0628\u0629 \u0641\u064A \u0627\u0644\u0633\u0627\u0639\u0629." }, 429);
        const body = await req.json().catch(() => ({}));
        const description = String(body.description || "").trim();
        if (!description && !body.image_base64)
          return json(req, env, { detail: "\u0627\u0643\u062A\u0628 \u0648\u0635\u0641 \u0627\u0644\u0623\u0643\u0644 \u0623\u0648 \u0627\u0631\u0641\u0639 \u0635\u0648\u0631\u0629." }, 400);
        const prof = await env.DB.prepare("SELECT conditions FROM profile WHERE patient_id = ?").bind(pid).first();
        const conditions = safeParse(prof?.conditions || "[]", []);
        let analysis;
        try {
          analysis = await analyseMeal(env, description, conditions, body.image_base64 ? { mime: body.mime_type || "image/jpeg", b64: body.image_base64 } : void 0);
        } catch (e) {
          return json(req, env, { detail: `\u062A\u0639\u0630\u0651\u0631 \u062A\u062D\u0644\u064A\u0644 \u0627\u0644\u0648\u062C\u0628\u0629: ${String(e?.message || e).slice(0, 160)}` }, 502);
        }
        const id = uid("meal");
        const eatenAt = body.eaten_at ? String(body.eaten_at) : nowISO();
        await env.DB.prepare(
          "INSERT INTO meals (id, patient_id, description, items, carbs_g, sugar_g, calories, sodium_mg, verdict, advice, eaten_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
        ).bind(id, pid, description || "(photo)", JSON.stringify(analysis.items), analysis.carbs_g, analysis.sugar_g, analysis.calories, analysis.sodium_mg, analysis.verdict, analysis.advice, eatenAt, nowISO()).run();
        await logAudit(env, pid, "Logged a meal", "Patient");
        return json(req, env, { id, ...analysis, eaten_at: eatenAt });
      }
      const predRoute = path.match(/^\/api\/patients\/([^/]+)\/prediction$/);
      if (predRoute && method === "GET") {
        const pid = decodeURIComponent(predRoute[1]);
        if (!await canAccess(env, user, pid))
          return json(req, env, { detail: "Patient not found." }, 404);
        const meals = (await env.DB.prepare("SELECT sugar_g, eaten_at FROM meals WHERE patient_id = ? ORDER BY eaten_at DESC LIMIT 120").bind(pid).all()).results || [];
        const reports = await patientReports(env, pid);
        const prediction = predictNextSugar(meals, reports);
        let explanation = null;
        if (prediction.available && env.GEMINI_API_KEY) {
          try {
            explanation = await gemini(env, [{ text: `\u0627\u0643\u062A\u0628 \u062C\u0645\u0644\u062A\u064A\u0646 \u0628\u0627\u0644\u0639\u0631\u0628\u064A \u0627\u0644\u0645\u0635\u0631\u064A \u0644\u0645\u0631\u064A\u0636: \u0627\u0634\u0631\u062D \u0627\u0644\u062A\u0648\u0642\u0639 \u062F\u0647 \u0628\u0623\u0631\u0642\u0627\u0645\u0647\u060C \u0648\u0627\u0630\u0643\u0631 \u0625\u0646\u0647 \u0645\u0646 \u0628\u064A\u0627\u0646\u0627\u062A\u0647 \u0647\u0648 \u0648\u0645\u062D\u062A\u0627\u062C \u0642\u064A\u0627\u0633 \u0641\u0639\u0644\u064A \u0644\u0644\u062A\u0623\u0643\u064A\u062F. \u0627\u0644\u0623\u0631\u0642\u0627\u0645: ${JSON.stringify({ predicted: prediction.predicted_next_fasting_sugar, band: prediction.band, basis: prediction.basis })}` }]);
          } catch {
            explanation = null;
          }
        }
        return json(req, env, { ...prediction, explanation });
      }
      if (path === "/api/patient/chat" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const message = String(body.message || "").trim();
        if (!message && !body.image_base64)
          return json(req, env, { detail: "Message or image required." }, 400);
        let ctx2 = "";
        if (body.patient_id) {
          const v = latestVitals(await patientReports(env, body.patient_id));
          if (v)
            ctx2 = `\u0622\u062E\u0631 \u0627\u0644\u0642\u064A\u0627\u0633\u0627\u062A \u0627\u0644\u0645\u0633\u062C\u0644\u0629 \u0644\u0644\u0645\u0631\u064A\u0636: ${JSON.stringify(v)}. `;
        }
        const parts = [];
        if (body.image_base64)
          parts.push({ inlineData: { mimeType: body.mime_type || "image/jpeg", data: body.image_base64 } });
        parts.push({ text: `${ctx2}\u0633\u0624\u0627\u0644 \u0627\u0644\u0645\u0631\u064A\u0636: ${message || "(\u0635\u0648\u0631\u0629 \u0645\u0631\u0641\u0642\u0629)"}` });
        const reply = await gemini(env, parts, {
          system: "\u0623\u0646\u062A '\u0631\u0641\u064A\u0642 CardioOS'\u060C \u0645\u0633\u0627\u0639\u062F \u0635\u062D\u064A \u0648\u062F\u0648\u062F \u0644\u0645\u0631\u064A\u0636 \u0627\u0644\u0642\u0644\u0628 \u0648\u0627\u0644\u0636\u063A\u0637. \u0623\u062C\u0628 \u0628\u0648\u0636\u0648\u062D \u0648\u0628\u0627\u0644\u0644\u063A\u0629 \u0627\u0644\u0639\u0631\u0628\u064A\u0629. \u0644\u0627 \u062A\u0635\u0641 \u062F\u0648\u0627\u0621\u064B \u0623\u0648 \u062C\u0631\u0639\u0629 \u0644\u0646\u0641\u0633\u0643\u061B \u0625\u0646 \u0630\u0643\u0631 \u0627\u0644\u0645\u0631\u064A\u0636 \u0623\u0639\u0631\u0627\u0636\u0627\u064B \u062E\u0637\u064A\u0631\u0629 (\u0623\u0644\u0645 \u0635\u062F\u0631 \u064A\u0645\u062A\u062F \u0644\u0644\u0643\u062A\u0641\u060C \u0636\u064A\u0642 \u0646\u0641\u0633 \u062D\u0627\u062F) \u0627\u0646\u0635\u062D\u0647 \u0628\u0637\u0644\u0628 \u0627\u0644\u0637\u0648\u0627\u0631\u0626 \u0641\u0648\u0631\u0627\u064B. \u0644\u0627 \u062A\u062E\u062A\u0631\u0639 \u0623\u0631\u0642\u0627\u0645\u0627\u064B \u0623\u0648 \u0642\u064A\u0627\u0633\u0627\u062A."
        });
        if (body.patient_id)
          await logAudit(env, body.patient_id, `Patient AI chat: ${message.slice(0, 40)}`, "Patient");
        return json(req, env, { reply });
      }
      if (path === "/api/patient/guideline-consultation" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const query = String(body.query || "").trim();
        if (!query)
          return json(req, env, { detail: "Query cannot be empty." }, 400);
        const r = await answerQuestion(env, query);
        if (body.patient_id)
          await logAudit(env, body.patient_id, `Patient guideline consultation: ${query.slice(0, 40)}`, "Patient");
        if (r.upstream_error)
          return json(req, env, { detail: r.answer, upstream_error: true }, 503);
        return json(req, env, {
          answer: r.answer,
          refused: r.refused,
          confidence: r.confidence,
          citations: r.citations.map((c, i) => ({ ...c, content: r.retrieved[i]?.text?.slice(0, 240) || "" }))
        });
      }
      if (path === "/api/patient/analyze-image" && method === "POST") {
        const form = await req.formData();
        const file = form.get("file");
        if (!(file instanceof File))
          return json(req, env, { detail: "file is required." }, 400);
        const buf = await file.arrayBuffer();
        let bin = "";
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i += 32768)
          bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
        const b64 = btoa(bin);
        const note = form.get("note");
        const patientId = form.get("patient_id");
        const text = `\u062D\u0644\u0651\u0644 \u0647\u0630\u0647 \u0627\u0644\u0635\u0648\u0631\u0629 \u0644\u0645\u0631\u064A\u0636 \u0642\u0644\u0628/\u0636\u063A\u0637: \u0625\u0646 \u0643\u0627\u0646\u062A \u0648\u062C\u0628\u0629\u060C \u0627\u0630\u0643\u0631 \u0627\u0644\u0645\u0643\u0648\u0646\u0627\u062A \u0648\u0642\u062F\u0651\u0631 \u0627\u0644\u0635\u0648\u062F\u064A\u0648\u0645 \u0648\u0627\u0644\u062F\u0647\u0648\u0646 \u0627\u0644\u0645\u0634\u0628\u0639\u0629 \u0648\u0627\u0644\u0633\u0639\u0631\u0627\u062A \u0648\u0647\u0644 \u062A\u0646\u0627\u0633\u0628 \u0645\u0631\u064A\u0636 \u0636\u063A\u0637/\u0642\u0644\u0628. \u0625\u0646 \u0643\u0627\u0646 \u062A\u062D\u0644\u064A\u0644\u0627\u064B \u0637\u0628\u064A\u0627\u064B\u060C \u0644\u062E\u0651\u0635 \u0627\u0644\u0646\u062A\u0627\u0626\u062C \u0628\u0644\u063A\u0629 \u0639\u0631\u0628\u064A\u0629 \u0648\u0627\u0636\u062D\u0629 \u0648\u0630\u0643\u0651\u0631 \u0627\u0644\u0645\u0631\u064A\u0636 \u0628\u0645\u0646\u0627\u0642\u0634\u062A\u0647\u0627 \u0645\u0639 \u0637\u0628\u064A\u0628\u0647.${note ? `
\u0645\u0644\u0627\u062D\u0638\u0629 \u0627\u0644\u0645\u0631\u064A\u0636: ${note}` : ""}`;
        const analysis = await gemini(env, [{ inlineData: { mimeType: file.type || "image/jpeg", data: b64 } }, { text }]);
        if (patientId)
          await logAudit(env, String(patientId), "Uploaded an image for AI analysis", "Patient");
        return json(req, env, { status: "success", analysis });
      }
      if (path === "/api/evaluation" && method === "GET") {
        const row = await env.DB.prepare("SELECT * FROM eval_runs ORDER BY generated_at DESC LIMIT 1").first();
        const chunks = await env.DB.prepare("SELECT COUNT(*) AS n FROM chunks").first();
        if (!row) {
          return json(req, env, {
            available: false,
            note: "No evaluation has been run against this deployment yet.",
            corpus_chunks: chunks?.n || 0,
            safety_guardrails: [
              { name: "Deterministic personal-advice refusal (runs before retrieval)", status: true },
              { name: "Retrieval similarity threshold", status: true },
              { name: "JSON schema validation of every answer", status: true },
              { name: "Audit log for clinical events", status: true }
            ]
          });
        }
        const payload = safeParse(row.payload, {});
        return json(req, env, { available: true, ...payload, corpus_chunks: chunks?.n || 0 });
      }
      if (path.startsWith("/admin/")) {
        const token = req.headers.get("x-admin-token") || url.searchParams.get("token") || "";
        if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN)
          return json(req, env, { detail: "unauthorized" }, 401);
      }
      if (path === "/admin/models" && method === "GET") {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${geminiKey(env)}&pageSize=100`);
        const data = await res.json();
        const models = (data.models || []).map((m) => ({ name: m.name, methods: m.supportedGenerationMethods }));
        return json(req, env, {
          generate: models.filter((m) => m.methods?.includes("generateContent")).map((m) => m.name),
          embed: models.filter((m) => m.methods?.includes("embedContent") || m.methods?.includes("batchEmbedContents")).map((m) => m.name),
          current: { model: env.MODEL || null, embed: env.EMBED_MODEL || null }
        });
      }
      if (path === "/admin/ingest" && method === "POST") {
        const body = await req.json();
        const chunks = body.chunks || [];
        if (!chunks.length)
          return json(req, env, { detail: "chunks[] is required" }, 400);
        const vectors = await embedTexts(env, chunks.map((c) => c.text), "RETRIEVAL_DOCUMENT");
        const stmts = chunks.map((c, i) => {
          const f32 = new Float32Array(vectors[i]);
          let bin = "";
          const bytes = new Uint8Array(f32.buffer);
          for (let j = 0; j < bytes.length; j++)
            bin += String.fromCharCode(bytes[j]);
          return env.DB.prepare(
            "INSERT INTO chunks (id, document, page, domain, source, text, embedding) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text, embedding=excluded.embedding"
          ).bind(c.id, c.document, c.page, c.domain, c.source, c.text, btoa(bin));
        });
        await env.DB.batch(stmts);
        VEC_CACHE = null;
        return json(req, env, { inserted: chunks.length });
      }
      if (path === "/admin/ingest-text" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const document = String(body.document || "").trim();
        const source = String(body.source || "supplied document").slice(0, 200);
        const domain = String(body.domain || "nutrition").slice(0, 60);
        const items = Array.isArray(body.chunks) ? body.chunks : [];
        if (!document)
          return json(req, env, { detail: "document is required" }, 400);
        if (!items.length)
          return json(req, env, { detail: "chunks is required" }, 400);
        if (items.length > 400)
          return json(req, env, { detail: "too many chunks in one call (max 400)" }, 400);
        const clean = items.map((c, i) => ({ page: Number(c.page || 1) || 1, text: String(c.text || "").trim(), i })).filter((c) => c.text.length > 0);
        if (!clean.length)
          return json(req, env, { detail: "no non-empty chunks" }, 400);
        const slug = document.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "doc";
        let inserted = 0;
        const BATCH = 32;
        for (let start = 0; start < clean.length; start += BATCH) {
          const slice = clean.slice(start, start + BATCH);
          const vecs = await embedTexts(env, slice.map((c) => c.text), "RETRIEVAL_DOCUMENT");
          const stmts = slice.map((c, j) => {
            const f32 = new Float32Array(vecs[j]);
            const bytes = new Uint8Array(f32.buffer);
            let bin = "";
            for (let k = 0; k < bytes.length; k++)
              bin += String.fromCharCode(bytes[k]);
            return env.DB.prepare(
              "INSERT INTO chunks (id, document, page, domain, source, text, embedding) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text, embedding=excluded.embedding"
            ).bind(`txt-${slug}-${c.page}-${c.i}`, document, c.page, domain, source, c.text, btoa(bin));
          });
          await env.DB.batch(stmts);
          inserted += slice.length;
        }
        VEC_CACHE = null;
        return json(req, env, { document, inserted, chunks: clean.length });
      }
      if (path === "/admin/retrieve" && method === "POST") {
        const body = await req.json();
        const hits = await retrieve(env, String(body.question || ""), body.k || TOP_K);
        return json(req, env, { hits: hits.map((h) => ({ id: h.id, document: h.document, page: h.page, source: h.source, score: h.score })) });
      }
      if (path === "/admin/eval-case" && method === "POST") {
        const body = await req.json();
        const q = String(body.question || "");
        const r = await answerQuestion(env, q);
        return json(req, env, {
          question: q,
          expect: body.expect,
          doc: body.doc,
          pages: body.pages,
          top: r.retrieved.map((h) => ({ document: h.document, page: h.page, score: h.score })),
          refused: r.refused,
          confidence: r.confidence,
          citations: r.citations,
          answer: r.answer,
          elapsed_seconds: r.elapsed_seconds,
          error: r.upstream_error === true,
          reason: r.reason || null
        });
      }
      if (path === "/admin/eval-store" && method === "POST") {
        const body = await req.json();
        const id = uid("eval");
        await env.DB.prepare("INSERT INTO eval_runs (id, generated_at, payload) VALUES (?,?,?)").bind(id, body.generated_at || nowISO(), JSON.stringify(body.payload || {})).run();
        return json(req, env, { stored: true, id });
      }
      if (path === "/admin/mail-test" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const to = String(body.to || "habiba235183@gmail.com");
        if (!env.RESEND_API_KEY)
          return json(req, env, { ok: false, detail: "RESEND_API_KEY not bound" });
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: env.MAIL_FROM || "CardioOS <onboarding@resend.dev>", to: [to], subject: "CardioOS mail test", text: "test" })
        });
        const txt = await res.text();
        return json(req, env, { status: res.status, body: txt.slice(0, 400), from: env.MAIL_FROM || "onboarding@resend.dev" });
      }
      if (path === "/admin/bootstrap" && method === "POST") {
        const body = await req.json().catch(() => ({}));
        const name = String(body.name || "GEMINI_API_KEY").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "");
        const key = String(body.value || body.gemini_key || "").trim();
        if (!key)
          return json(req, env, { detail: "value required" }, 400);
        if (!name)
          return json(req, env, { detail: "name required" }, 400);
        if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID)
          return json(req, env, { detail: "CF_API_TOKEN / CF_ACCOUNT_ID not bound" }, 400);
        const script = env.WORKER_NAME || "cardioos-api";
        const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${script}/secrets`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ name, text: key, type: "secret_text" })
        });
        const out = await res.json();
        return json(req, env, { ok: res.ok, name, status: res.status, result: out.result?.name || null, errors: out.errors || null });
      }
      return json(req, env, { detail: `No route for ${method} ${path}` }, 404);
    } catch (err) {
      return json(req, env, { detail: String(err?.message || err) }, 500);
    }
  }
};
var MEDS_DDL = [
  "CREATE TABLE IF NOT EXISTS medications (id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, name TEXT NOT NULL, dose TEXT, times TEXT NOT NULL, note TEXT, active INTEGER DEFAULT 1, created_at TEXT)",
  "CREATE TABLE IF NOT EXISTS medication_logs (id TEXT PRIMARY KEY, medication_id TEXT NOT NULL, patient_id TEXT NOT NULL, date TEXT NOT NULL, slot TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT, UNIQUE(medication_id, date, slot))",
  "CREATE INDEX IF NOT EXISTS idx_meds_patient ON medications(patient_id)",
  "CREATE INDEX IF NOT EXISTS idx_medlogs_patient ON medication_logs(patient_id, date)"
];
var medsReady = false;
async function medsMigrate(env) {
  if (medsReady)
    return;
  for (const sql of MEDS_DDL) {
    try {
      await env.DB.prepare(sql).run();
    } catch (e) {
    }
  }
  medsReady = true;
}
__name(medsMigrate, "medsMigrate");
__name2(medsMigrate, "medsMigrate");
function medsTimes(input) {
  const out = [];
  for (const raw of Array.isArray(input) ? input : []) {
    const m = String(raw || "").trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!m)
      continue;
    const t = `${String(m[1]).padStart(2, "0")}:${m[2]}`;
    if (!out.includes(t))
      out.push(t);
  }
  return out.sort();
}
__name(medsTimes, "medsTimes");
__name2(medsTimes, "medsTimes");
function medsDate(d) {
  const x = new Date(d);
  const y = x.getFullYear();
  const m = String(x.getMonth() + 1).padStart(2, "0");
  const day = String(x.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
__name(medsDate, "medsDate");
__name2(medsDate, "medsDate");
function medsDaysAgo(n) {
  const x = new Date(Date.now() - n * 864e5);
  return medsDate(x);
}
__name(medsDaysAgo, "medsDaysAgo");
__name2(medsDaysAgo, "medsDaysAgo");
function medsRow(r) {
  let times = [];
  try {
    times = JSON.parse(r.times || "[]");
  } catch (e) {
    times = [];
  }
  return {
    id: r.id,
    name: r.name,
    dose: r.dose || "",
    note: r.note || "",
    times: Array.isArray(times) ? times : [],
    active: r.active === 1 || r.active === true,
    created_at: r.created_at
  };
}
__name(medsRow, "medsRow");
__name2(medsRow, "medsRow");
async function medsForPatient(env, patientId) {
  const rows = (await env.DB.prepare("SELECT * FROM medications WHERE patient_id = ? ORDER BY created_at").bind(patientId).all()).results || [];
  return rows.map(medsRow);
}
__name(medsForPatient, "medsForPatient");
__name2(medsForPatient, "medsForPatient");
async function medsAdherence(env, patientId, days) {
  const span = Math.max(1, Math.min(60, Number(days) || 7));
  const meds = await medsForPatient(env, patientId);
  const since = medsDaysAgo(span - 1);
  const logs = (await env.DB.prepare("SELECT * FROM medication_logs WHERE patient_id = ? AND date >= ?").bind(patientId, since).all()).results || [];
  const active = meds.filter((m) => m.active);
  const perDay = active.reduce((n, m) => n + m.times.length, 0);
  let scheduled = 0;
  for (let i = 0; i < span; i++)
    scheduled += perDay;
  const taken = logs.filter((l) => l.status === "taken").length;
  const skipped = logs.filter((l) => l.status === "skipped").length;
  const last = logs.length ? logs.map((l) => l.created_at).sort().slice(-1)[0] : null;
  const byDate = {};
  for (const l of logs) {
    if (!byDate[l.date])
      byDate[l.date] = { taken: 0, skipped: 0 };
    if (l.status === "taken")
      byDate[l.date].taken++;
    else
      byDate[l.date].skipped++;
  }
  return {
    days: span,
    scheduled,
    taken,
    skipped,
    missed: Math.max(0, scheduled - taken - skipped),
    pct: scheduled ? Math.round(taken / scheduled * 100) : null,
    last_log_at: last,
    by_date: byDate
  };
}
__name(medsAdherence, "medsAdherence");
__name2(medsAdherence, "medsAdherence");
async function medsPatientIdOf(env, user) {
  if (!user || user.role !== "patient")
    return null;
  const row = await env.DB.prepare("SELECT id FROM patients WHERE user_id = ?").bind(user.id).first();
  return row ? row.id : null;
}
__name(medsPatientIdOf, "medsPatientIdOf");
__name2(medsPatientIdOf, "medsPatientIdOf");
async function medsDoctorPatients(env, doctorId) {
  const rows = (await env.DB.prepare("SELECT id, display_name, registered_at FROM patients WHERE doctor_id = ? ORDER BY registered_at DESC").bind(doctorId).all()).results || [];
  return rows;
}
__name(medsDoctorPatients, "medsDoctorPatients");
__name2(medsDoctorPatients, "medsDoctorPatients");
async function medsHandle(req, env) {
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers: cors(req, env) });
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const user = await getSessionUser(req, env);
  if (!user)
    return json(req, env, { detail: "Not signed in." }, 401);
  await medsMigrate(env);
  if (path === "/api/meds" && req.method === "GET") {
    if (user.role === "doctor") {
      const pats = await medsDoctorPatients(env, user.id);
      const out = [];
      for (const p of pats) {
        const meds2 = await medsForPatient(env, p.id);
        const ad2 = await medsAdherence(env, p.id, 7);
        out.push({
          patient_id: p.id,
          display_name: p.display_name || p.id,
          meds: meds2.filter((m) => m.active).length,
          scheduled: ad2.scheduled,
          taken: ad2.taken,
          pct: ad2.pct,
          last_log_at: ad2.last_log_at
        });
      }
      return json(req, env, { role: "doctor", patients: out });
    }
    const pid = await medsPatientIdOf(env, user);
    if (!pid)
      return json(req, env, { detail: "No patient record for this account." }, 404);
    const meds = await medsForPatient(env, pid);
    const today = medsDate(Date.now());
    const logs = (await env.DB.prepare("SELECT * FROM medication_logs WHERE patient_id = ? AND date = ?").bind(pid, today).all()).results || [];
    const ad = await medsAdherence(env, pid, 7);
    return json(req, env, { role: "patient", patient_id: pid, today, meds, logs, adherence: ad });
  }
  if (path === "/api/meds" && req.method === "POST") {
    const pid = await medsPatientIdOf(env, user);
    if (!pid)
      return json(req, env, { detail: "Only a patient account can add a medication." }, 403);
    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "").trim().slice(0, 80);
    const times = medsTimes(body.times);
    if (!name)
      return json(req, env, { detail: "\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u062F\u0648\u0627." }, 400);
    if (!times.length)
      return json(req, env, { detail: "\u0627\u062E\u062A\u0627\u0631 \u0645\u064A\u0639\u0627\u062F \u0648\u0627\u062D\u062F \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644." }, 400);
    const id = uid("med");
    await env.DB.prepare("INSERT INTO medications (id, patient_id, name, dose, times, note, active, created_at) VALUES (?,?,?,?,?,?,1,?)").bind(id, pid, name, String(body.dose || "").trim().slice(0, 40), JSON.stringify(times), String(body.note || "").trim().slice(0, 200), nowISO()).run();
    await logAudit(env, pid, `Medication added: ${name} (${times.join(", ")})`, "Patient");
    const row = await env.DB.prepare("SELECT * FROM medications WHERE id = ?").bind(id).first();
    return json(req, env, { status: "created", medication: medsRow(row) });
  }
  const one = path.match(/^\/api\/meds\/([^/]+)$/);
  if (one && (req.method === "PATCH" || req.method === "DELETE")) {
    const id = decodeURIComponent(one[1]);
    const pid = await medsPatientIdOf(env, user);
    if (!pid)
      return json(req, env, { detail: "Not allowed." }, 403);
    const row = await env.DB.prepare("SELECT * FROM medications WHERE id = ? AND patient_id = ?").bind(id, pid).first();
    if (!row)
      return json(req, env, { detail: "Medication not found." }, 404);
    if (req.method === "DELETE") {
      await env.DB.prepare("DELETE FROM medications WHERE id = ?").bind(id).run();
      await env.DB.prepare("DELETE FROM medication_logs WHERE medication_id = ?").bind(id).run();
      return json(req, env, { status: "deleted" });
    }
    const body = await req.json().catch(() => ({}));
    const times = body.times !== void 0 ? medsTimes(body.times) : null;
    const name = body.name !== void 0 ? String(body.name).trim().slice(0, 80) : row.name;
    const dose = body.dose !== void 0 ? String(body.dose).trim().slice(0, 40) : row.dose;
    const active = body.active !== void 0 ? body.active ? 1 : 0 : row.active;
    if (times && !times.length)
      return json(req, env, { detail: "\u0627\u062E\u062A\u0627\u0631 \u0645\u064A\u0639\u0627\u062F \u0648\u0627\u062D\u062F \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644." }, 400);
    await env.DB.prepare("UPDATE medications SET name = ?, dose = ?, times = ?, active = ? WHERE id = ?").bind(name, dose || "", JSON.stringify(times || medsRow(row).times), active, id).run();
    const fresh = await env.DB.prepare("SELECT * FROM medications WHERE id = ?").bind(id).first();
    return json(req, env, { status: "updated", medication: medsRow(fresh) });
  }
  const logRoute = path.match(/^\/api\/meds\/([^/]+)\/log$/);
  if (logRoute && req.method === "POST") {
    const id = decodeURIComponent(logRoute[1]);
    const pid = await medsPatientIdOf(env, user);
    if (!pid)
      return json(req, env, { detail: "Not allowed." }, 403);
    const row = await env.DB.prepare("SELECT * FROM medications WHERE id = ? AND patient_id = ?").bind(id, pid).first();
    if (!row)
      return json(req, env, { detail: "Medication not found." }, 404);
    const body = await req.json().catch(() => ({}));
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || "")) ? String(body.date) : medsDate(Date.now());
    const slot = medsTimes([body.slot])[0] || medsRow(row).times[0] || "08:00";
    const status = body.status === "skipped" ? "skipped" : "taken";
    const existing = await env.DB.prepare("SELECT id FROM medication_logs WHERE medication_id = ? AND date = ? AND slot = ?").bind(id, date, slot).first();
    if (existing) {
      await env.DB.prepare("UPDATE medication_logs SET status = ?, created_at = ? WHERE id = ?").bind(status, nowISO(), existing.id).run();
    } else {
      await env.DB.prepare("INSERT INTO medication_logs (id, medication_id, patient_id, date, slot, status, created_at) VALUES (?,?,?,?,?,?,?)").bind(uid("mlog"), id, pid, date, slot, status, nowISO()).run();
    }
    const ad = await medsAdherence(env, pid, 7);
    return json(req, env, { status: "logged", date, slot, result: status, adherence: ad });
  }
  const patientRoute = path.match(/^\/api\/meds\/patient\/([^/]+)$/);
  if (patientRoute && req.method === "GET") {
    const pid = decodeURIComponent(patientRoute[1]);
    if (!await canAccess(env, user, pid))
      return json(req, env, { detail: "Patient not found." }, 404);
    const days = Number(url.searchParams.get("days") || 7);
    const meds = await medsForPatient(env, pid);
    const ad = await medsAdherence(env, pid, days);
    const since = medsDaysAgo(Math.max(1, Math.min(60, days)) - 1);
    const logs = (await env.DB.prepare("SELECT * FROM medication_logs WHERE patient_id = ? AND date >= ? ORDER BY date DESC, slot").bind(pid, since).all()).results || [];
    return json(req, env, { patient_id: pid, meds, adherence: ad, logs });
  }
  return json(req, env, { detail: `No route for ${req.method} ${path}` }, 404);
}
__name(medsHandle, "medsHandle");
__name2(medsHandle, "medsHandle");
var cardioosShim = {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    const p = u.pathname;
    const isApi = p === "/api" || p.startsWith("/api/");
    if (!isApi)
      return env.ASSETS.fetch(req);
    try {
      if (p === "/api/meds" || p.startsWith("/api/meds/"))
        return await medsHandle(req, env);
    } catch (e) {
      return json(req, env, { detail: String(e && e.message || e) }, 500);
    }
    return index_default.fetch(req, env, ctx);
  }
};
__name2(cardioosShim, "cardioosShim");
var worker_default = cardioosShim;
export {
  answerQuestion,
  index_default as cardioosApp,
  worker_default as default,
  guardrail
};

--c05d3041679098f35bca6e3d9ccb5b8cf074a8b87aa1892373699ca737c5--
