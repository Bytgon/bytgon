// lib/deep-research.js — v61 FRONTERA · Investigación Profunda con citas
// =====================================================================
// Investigación a fondo: planifica
// sub-búsquedas, busca con el motor multi-proveedor existente
// (brave→serper→tavily→ddg→wikipedia), LEE las mejores páginas,
// y sintetiza un INFORME con citas [n] + lista de fuentes, guardado
// opcionalmente en research/ del repo.
//
// api/admin-ai.js inyecta los helpers (webSearch, fetchPage, llmOnce,
// saveReport, emitNotice) → cero dependencias nuevas, cero ciclos.
// =====================================================================

const DEPTHS = {
  normal: { subqueries: 4, per_query: 6, pages: 6, page_chars: 8000 },
  deep: { subqueries: 7, per_query: 6, pages: 11, page_chars: 11000 },
};

/* ---------------- HTML → texto legible ---------------- */

export function htmlToText(html) {
  let t = String(html || '');
  t = t.replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(nav|footer|header|aside|form|iframe|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  t = t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
  return t.replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }

function slugFor(query) {
  return String(query).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'informe';
}

/* ---------------- Orquestador ---------------- */

export async function deepResearch({ query, depth = 'normal', max_sources = 0, save = true, save_to = '', helpers }) {
  const { webSearch, fetchPage, llmOnce, saveReport, emitNotice } = helpers;
  const q = String(query || '').trim();
  if (!q) return { error: 'query requerida' };
  const cfg = DEPTHS[depth] || DEPTHS.normal;
  const wantPages = Math.max(3, Math.min(max_sources || cfg.pages, 16));
  const notice = (t) => { try { emitNotice && emitNotice(t); } catch {} };

  /* 1 · Plan de sub-búsquedas */
  notice(`🔬 Investigación profunda (${depth}): planificando sub-búsquedas…`);
  let subqueries = [q];
  try {
    const raw = await llmOnce({
      system: 'Eres un planificador de investigación. Respondes SOLO un array JSON de strings.',
      user: `Pregunta de investigación: "${q}"\nFecha actual: ${new Date().toISOString().slice(0, 10)}.\nDevuelve un array JSON con ${cfg.subqueries} consultas de buscador cortas y complementarias (ángulos distintos: definición/estado actual, datos y cifras, comparativas, críticas/limitaciones, novedades del último año). Mismo idioma que la pregunta. SOLO el array.`,
      max_chars: 1200, kinds: ['research', 'fast', 'cheap'],
    });
    const m = String(raw).match(/\[[\s\S]*\]/);
    if (m) {
      const arr = JSON.parse(m[0]).map(String).map(s => s.trim()).filter(Boolean);
      if (arr.length) subqueries = [...new Set([q, ...arr])].slice(0, cfg.subqueries + 1);
    }
  } catch {}

  /* 2 · Búsquedas + ranking de candidatos */
  const seen = new Map(); // url → {title,url,snippet,score}
  let searchProvider = '';
  for (let i = 0; i < subqueries.length; i++) {
    try {
      const r = await webSearch(subqueries[i], cfg.per_query);
      if (r?.provider) searchProvider = r.provider;
      const results = r?.results || [];
      results.forEach((x, pos) => {
        if (!x?.url || !/^https?:\/\//i.test(x.url)) return;
        const key = x.url.replace(/[#?].*$/, '');
        const prev = seen.get(key);
        const score = (results.length - pos) + (i === 0 ? 3 : 0) + (prev ? prev.score + 2 : 0);
        seen.set(key, { title: x.title || key, url: key, snippet: x.snippet || '', score });
      });
    } catch {}
  }
  if (!seen.size) return { error: 'Las búsquedas no devolvieron resultados (revisa las keys de búsqueda o la consulta).', queries: subqueries };
  const perHost = new Map();
  const candidates = [...seen.values()].sort((a, b) => b.score - a.score).filter(c => {
    const h = hostOf(c.url);
    const nUsed = perHost.get(h) || 0;
    if (nUsed >= 3) return false;
    perHost.set(h, nUsed + 1);
    return true;
  }).slice(0, wantPages + 4);

  /* 3 · Lectura de páginas (paralela) */
  notice(`🔬 Leyendo ${Math.min(candidates.length, wantPages)} fuentes de ${perHost.size} dominios…`);
  const reads = await Promise.allSettled(candidates.slice(0, wantPages + 4).map(async (c) => {
    const page = await fetchPage(c.url);
    if (page && page.error) throw new Error(page.error);
    // doHttpRequest devuelve {status, ok, headers, data}; data = string (o {_truncated, preview})
    const d = (page && typeof page === 'object' && 'data' in page) ? page.data : page;
    const bodyRaw = typeof d === 'string' ? d : (d && typeof d.preview === 'string') ? d.preview : '';
    if (!bodyRaw) throw new Error('sin cuerpo legible' + (page && page.status ? ` (HTTP ${page.status})` : ''));
    const text = htmlToText(bodyRaw).slice(0, cfg.page_chars);
    if (text.length < 350) throw new Error('contenido insuficiente');
    return { ...c, text };
  }));
  const pages = [];
  for (const r of reads) {
    if (r.status === 'fulfilled' && pages.length < wantPages) pages.push(r.value);
  }
  if (!pages.length) return { error: 'Ninguna fuente se pudo leer (webs bloqueadas o vacías). Prueba con web_search + http_request manuales.', queries: subqueries, candidates: candidates.slice(0, 8) };

  /* 4 · Condensado por página si el total desborda */
  let totalChars = pages.reduce((a, p) => a + p.text.length, 0);
  if (totalChars > 34000) {
    notice('🔬 Condensando fuentes largas…');
    for (const p of pages) {
      if (p.text.length <= 2600) continue;
      try {
        p.text = await llmOnce({
          system: 'Condensas artículos conservando TODOS los datos, cifras, nombres y fechas relevantes a una pregunta. Sin opiniones tuyas.',
          user: `Pregunta: "${q}"\nArtículo (${p.url}):\n"""${p.text}"""\nResume en ≤1300 caracteres solo lo relevante a la pregunta, con cifras y datos exactos.`,
          max_chars: 1500, kinds: ['cheap', 'fast', 'research'],
        });
      } catch { p.text = p.text.slice(0, 2600); }
    }
  }

  /* 5 · Síntesis con citas */
  notice('🔬 Sintetizando el informe con citas…');
  const numbered = pages.map((p, i) => `[${i + 1}] ${p.title} — ${p.url}\n${p.text}`).join('\n\n---\n\n');
  const report = await llmOnce({
    system: 'Eres un investigador senior. Escribes informes en español, precisos y bien estructurados en markdown, citando SIEMPRE con [n] la fuente de cada dato. Nunca inventas: si las fuentes no cubren algo, lo dices.',
    user: `Pregunta de investigación: "${q}"\n\nFUENTES NUMERADAS:\n${numbered}\n\nEscribe el informe: ## título · párrafo de síntesis ejecutiva · secciones con ### · datos SIEMPRE con su cita [n] · sección final "### Lagunas y cautelas" con lo que las fuentes no resuelven o donde se contradicen. No incluyas la lista de fuentes (la añado yo). Extensión: la que el contenido merezca (600-1400 palabras).`,
    max_chars: 15000, kinds: ['research', 'reasoning', 'fast'],
  });

  const sourcesMd = pages.map((p, i) => `[${i + 1}] ${p.title} — ${p.url}`).join('\n');
  const fullMd = `${report.trim()}\n\n### Fuentes\n\n${sourcesMd}\n\n---\n*Informe generado por Bytgon deep_research (v61) · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · motor de búsqueda: ${searchProvider || 'multi'} · ${pages.length} fuentes leídas.*\n`;

  /* 6 · Guardado */
  let saved_to = null;
  if (save !== false) {
    saved_to = save_to || `research/${new Date().toISOString().slice(0, 10)}-${slugFor(q)}.md`;
    try { await saveReport(saved_to, fullMd, `deep_research: ${q.slice(0, 60)}`); }
    catch (e) { saved_to = null; notice('⚠ No se pudo guardar el informe: ' + String(e?.message || e).slice(0, 120)); }
  }

  return {
    ok: true,
    report: fullMd,
    sources: pages.map((p, i) => ({ n: i + 1, title: p.title, url: p.url })),
    queries: subqueries,
    pages_read: pages.length,
    ...(saved_to ? { saved_to } : {}),
  };
}
