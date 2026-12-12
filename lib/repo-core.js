// lib/repo-core.js — Bytgon Files Lab engine (v38)
// ============================================================================
// Motor compartido por /api/admin-repo.js (UI Files Lab) y /api/admin-ai.js
// (el agente). Todo GitHub via Git Data API + un puente seguro VPS↔GitHub.
//
// Principios:
//   · NADA se sobreescribe a ciegas. Los commits multi-archivo se construyen
//     SOBRE el árbol actual (base_tree), así solo cambian las rutas indicadas
//     y el resto del repo queda intacto → "merge perfecto en su sitio".
//   · Detección de conflictos por sha de base (optimistic concurrency).
//   · El sync VPS→GitHub usa git normal (add/commit/pull --rebase/push) y
//     JAMÁS hace force: si hay divergencia, se reporta, no se pisa.
// ============================================================================

/* ---------------- GitHub low-level ---------------- */
export async function gh(path, { method = 'GET', token, body, accept, raw } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': accept || 'application/vnd.github+json',
      'User-Agent': 'bytgon-files-lab',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (raw && r.ok) return Buffer.from(await r.arrayBuffer());
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = typeof data === 'string' ? data.slice(0, 300) : (data?.message || JSON.stringify(data || {}).slice(0, 300));
    const e = new Error(`GitHub ${method} ${path} → ${r.status}: ${msg}`);
    e.status = r.status; e.data = data;
    throw e;
  }
  return data;
}
// encode cada segmento (encodeURI deja pasar + # ? & → rompe rutas con esos chars)
export function encPath(p) {
  return String(p || '').split('/').map(encodeURIComponent).join('/');
}
export function safePath(p) {
  if (typeof p !== 'string') return false;
  if (!p.length || p.length > 400) return false;
  if (p.startsWith('/')) return false;
  if (p.includes('..')) return false;
  return /^[\w.\-/ +()@#&',!$~]+$/.test(p);
}
export function cleanPath(p) { return String(p || '').replace(/^\/+|\/+$/g, ''); }

async function ghGetHead(repo, branch, token) {
  const ref = await gh(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, { token });
  const headSha = ref.object?.sha;
  const commit = await gh(`/repos/${repo}/git/commits/${headSha}`, { token });
  return { headSha, treeSha: commit.tree?.sha };
}

/* ---------------- Listado robusto (arregla "no muestra la carpeta") ----------------
   1º intenta contents API (rápido, con sha por item);
   si falla o parece truncado (≈1000), cae al Git Trees API por nivel. */
export async function listDir(repo, branch, token, dirPath = '') {
  const dir = cleanPath(dirPath);
  // Vía A: contents API
  try {
    const items = await gh(`/repos/${repo}/contents/${encPath(dir)}?ref=${encodeURIComponent(branch)}`, { token });
    const arr = Array.isArray(items) ? items : [items];
    if (arr.length < 1000) {
      return {
        ok: true, path: dir, via: 'contents',
        items: arr.map(i => ({ name: i.name, path: i.path, type: i.type === 'dir' ? 'dir' : 'file', size: i.size || 0, sha: i.sha }))
             .sort(sortItems)
      };
    }
  } catch (e) {
    if (e.status && e.status !== 404 && e.status !== 403) { /* fall through to trees */ }
    if (e.status === 404) {
      // puede ser 404 real o carpeta grande; probamos trees antes de rendirnos
    }
  }
  // Vía B: Git Trees API (recursivo) filtrado a un nivel — robusto para carpetas enormes
  const { treeSha } = await ghGetHead(repo, branch, token);
  const tree = await gh(`/repos/${repo}/git/trees/${treeSha}?recursive=1`, { token });
  const prefix = dir ? dir + '/' : '';
  const seen = new Map();
  for (const t of (tree.tree || [])) {
    if (dir && !t.path.startsWith(prefix)) continue;
    const rest = t.path.slice(prefix.length);
    if (!rest) continue;
    const slash = rest.indexOf('/');
    if (slash === -1) {
      seen.set(t.path, { name: rest, path: t.path, type: t.type === 'tree' ? 'dir' : 'file', size: t.size || 0, sha: t.sha });
    } else {
      const name = rest.slice(0, slash), p = prefix + name;
      if (!seen.has(p)) seen.set(p, { name, path: p, type: 'dir', size: 0, sha: null });
    }
  }
  return { ok: true, path: dir, via: 'trees', truncated: !!tree.truncated, items: [...seen.values()].sort(sortItems) };
}
function sortItems(a, b) {
  if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { numeric: true });
}

export async function listTree(repo, branch, token, subPath = '') {
  const { headSha, treeSha } = await ghGetHead(repo, branch, token);
  const tree = await gh(`/repos/${repo}/git/trees/${treeSha}?recursive=1`, { token });
  const dir = cleanPath(subPath);
  let items = (tree.tree || []).map(t => ({ path: t.path, type: t.type === 'tree' ? 'dir' : 'file', size: t.size || 0, sha: t.sha }));
  if (dir) items = items.filter(i => i.path === dir || i.path.startsWith(dir + '/'));
  return { ok: true, branch, head: headSha, truncated: !!tree.truncated, items };
}

export async function readFile(repo, branch, token, filePath) {
  const d = await gh(`/repos/${repo}/contents/${encPath(cleanPath(filePath))}?ref=${encodeURIComponent(branch)}`, { token });
  if (Array.isArray(d) || d.type !== 'file') { const e = new Error('No es un archivo'); e.status = 400; throw e; }
  const base64 = (d.content || '').replace(/\n/g, '');
  let text = null;
  const buf = Buffer.from(base64, 'base64');
  if (!buf.includes(0)) { try { text = buf.toString('utf8'); } catch {} }  // binario → text=null
  return { ok: true, path: d.path, sha: d.sha, size: d.size, base64, text, binary: text === null };
}

/* ---------------- COMMIT MULTI-ARCHIVO SOBRE EL ÁRBOL ACTUAL ----------------
   files: [{ path, content?|base64?, delete? }]
   Solo cambian esas rutas; el resto del repo permanece EXACTO (base_tree).
   expectHeadSha: si se pasa y no coincide con HEAD → conflicto (no pisa nada). */
export async function commitFiles(repo, branch, token, files, opts = {}) {
  const list = (files || []).filter(f => f && f.path && safePath(cleanPath(f.path)));
  if (!list.length) { const e = new Error('Sin archivos válidos para commitear'); e.status = 400; throw e; }
  const { headSha, treeSha } = await ghGetHead(repo, branch, token);
  if (opts.expectHeadSha && opts.expectHeadSha !== headSha) {
    const e = new Error('Conflicto: el repo cambió desde tu última lectura'); e.status = 409; e.data = { head: headSha }; throw e;
  }
  // ¿qué existe ya? para reportar merge (added vs updated) sin tocar el resto
  const existing = new Set();
  try {
    const t = await gh(`/repos/${repo}/git/trees/${treeSha}?recursive=1`, { token });
    for (const x of (t.tree || [])) if (x.type === 'blob') existing.add(x.path);
  } catch {}

  const treeEntries = [];
  const added = [], updated = [], removed = [], skipped = [];
  for (const f of list) {
    const p = cleanPath(f.path);
    if (f.delete) {
      if (existing.has(p)) { treeEntries.push({ path: p, mode: '100644', type: 'blob', sha: null }); removed.push(p); }
      continue;
    }
    if (opts.onConflict === 'skip' && existing.has(p)) { skipped.push(p); continue; }
    // crea blob (soporta binario base64 y texto utf8)
    const isB64 = typeof f.base64 === 'string';
    const blob = await gh(`/repos/${repo}/git/blobs`, {
      method: 'POST', token,
      body: isB64 ? { content: f.base64.replace(/\s+/g, ''), encoding: 'base64' }
                  : { content: String(f.content ?? ''), encoding: 'utf-8' }
    });
    treeEntries.push({ path: p, mode: f.mode || '100644', type: 'blob', sha: blob.sha });
    (existing.has(p) ? updated : added).push(p);
  }
  if (!treeEntries.length) return { ok: true, noop: true, added, updated, removed, skipped, head: headSha };

  const newTree = await gh(`/repos/${repo}/git/trees`, { method: 'POST', token, body: { base_tree: treeSha, tree: treeEntries } });
  const message = (opts.message || `files-lab: ${added.length} add, ${updated.length} upd, ${removed.length} del`).slice(0, 500);
  const commit = await gh(`/repos/${repo}/git/commits`, { method: 'POST', token, body: { message, tree: newTree.sha, parents: [headSha] } });
  await gh(`/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, { method: 'PATCH', token, body: { sha: commit.sha, force: false } });
  return { ok: true, commit: commit.sha, short: commit.sha.slice(0, 7), added, updated, removed, skipped, count: treeEntries.length };
}

/* ---------------- Historial + BÚSQUEDA de commits (por mensaje) ---------------- */
export async function commits(repo, branch, token, { path, per_page = 40, page = 1, author, since, until } = {}) {
  const q = new URLSearchParams({ sha: branch, per_page: String(Math.min(per_page, 100)), page: String(Math.max(page, 1)) });
  if (path && safePath(cleanPath(path))) q.set('path', cleanPath(path));
  if (author) q.set('author', author);
  if (since) q.set('since', since);
  if (until) q.set('until', until);
  const list = await gh(`/repos/${repo}/commits?${q}`, { token });
  return {
    ok: true, page, has_more: list.length === Math.min(per_page, 100),
    commits: list.map(mapCommit)
  };
}
function mapCommit(c) {
  return {
    sha: c.sha, short: c.sha.slice(0, 7),
    message: c.commit?.message || '',
    author: c.commit?.author?.name || c.author?.login || '',
    email: c.commit?.author?.email || '',
    date: c.commit?.author?.date || c.commit?.committer?.date || '',
    parents: (c.parents || []).map(p => p.sha), url: c.html_url
  };
}
// Búsqueda real por texto del mensaje: barre varias páginas y filtra.
export async function searchCommits(repo, branch, token, { q = '', path, max = 300 } = {}) {
  const needle = q.trim().toLowerCase();
  const out = []; let page = 1;
  while (out.length < max && page <= 10) {
    const params = new URLSearchParams({ sha: branch, per_page: '100', page: String(page) });
    if (path && safePath(cleanPath(path))) params.set('path', cleanPath(path));
    const list = await gh(`/repos/${repo}/commits?${params}`, { token });
    for (const c of list) {
      const m = mapCommit(c);
      if (!needle || m.message.toLowerCase().includes(needle) || m.short.includes(needle) || m.author.toLowerCase().includes(needle))
        out.push(m);
    }
    if (list.length < 100) break;
    page++;
  }
  return { ok: true, query: q, count: out.length, commits: out.slice(0, max) };
}
export async function commitDetail(repo, token, sha) {
  const d = await gh(`/repos/${repo}/commits/${sha}`, { token });
  return {
    ok: true, commit: {
      sha: d.sha, short: d.sha.slice(0, 7), message: d.commit?.message || '',
      author: d.commit?.author?.name || '', date: d.commit?.author?.date || '',
      parents: (d.parents || []).map(p => p.sha), url: d.html_url, stats: d.stats,
      files: (d.files || []).map(f => ({ filename: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, previous: f.previous_filename || null, patch: f.patch || null }))
    }
  };
}

/* ---------------- REVERT flexible (sin destruir) ---------------- */
// Restaura el árbol COMPLETO de <sha> como nuevo commit sobre HEAD.
export async function restoreTree(repo, branch, token, sha, message) {
  const target = await gh(`/repos/${repo}/git/commits/${sha}`, { token });
  const treeSha = target.tree?.sha;
  if (!treeSha) { const e = new Error('El commit no tiene árbol'); e.status = 400; throw e; }
  const { headSha } = await ghGetHead(repo, branch, token);
  const commit = await gh(`/repos/${repo}/git/commits`, { method: 'POST', token, body: { message: message || `revert: restaurar árbol de ${sha.slice(0, 7)}`, tree: treeSha, parents: [headSha] } });
  await gh(`/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, { method: 'PATCH', token, body: { sha: commit.sha, force: false } });
  return { ok: true, restoredFrom: sha, commit: commit.sha };
}
// Restaura SOLO rutas concretas al estado que tenían en <sha> (o las borra si no existían allí).
export async function revertPaths(repo, branch, token, { sha, paths, message }) {
  const wanted = (paths || []).map(cleanPath).filter(p => safePath(p));
  if (!wanted.length) { const e = new Error('paths[] requerido'); e.status = 400; throw e; }
  const files = [];
  for (const p of wanted) {
    try {
      const d = await gh(`/repos/${repo}/contents/${encPath(p)}?ref=${sha}`, { token });
      if (!Array.isArray(d) && d.type === 'file') files.push({ path: p, base64: (d.content || '').replace(/\n/g, '') });
    } catch (e) {
      if (e.status === 404) files.push({ path: p, delete: true }); // no existía en <sha> → borrar ahora
      else throw e;
    }
  }
  return commitFiles(repo, branch, token, files, { message: message || `revert: ${wanted.length} archivo(s) al estado de ${sha.slice(0, 7)}` });
}
// "Deshacer" un commit concreto: devuelve SUS archivos al estado del padre (git revert simplificado y seguro).
export async function undoCommit(repo, branch, token, { sha, message }) {
  const d = await gh(`/repos/${repo}/commits/${sha}`, { token });
  const parent = d.parents?.[0]?.sha;
  const changed = (d.files || []).map(f => f.filename);
  if (!parent) { // primer commit → borra lo que añadió
    return commitFiles(repo, branch, token, changed.map(p => ({ path: p, delete: true })), { message: message || `undo: ${sha.slice(0, 7)}` });
  }
  return revertPaths(repo, branch, token, { sha: parent, paths: changed, message: message || `undo commit ${sha.slice(0, 7)}` });
}

/* ---------------- MERGE de dos versiones/ramas (sin perder nada) ---------------- */
export async function mergeRefs(repo, token, { base, head, message }) {
  try {
    const r = await gh(`/repos/${repo}/merges`, { method: 'POST', token, body: { base, head, commit_message: message || `merge ${head} → ${base}` } });
    return { ok: true, merged: true, commit: r?.sha || null, message: r?.commit?.message || null };
  } catch (e) {
    if (e.status === 409) return { ok: false, conflict: true, error: 'Conflicto de merge: hay que resolverlo a mano o con el agente. Nada se ha tocado.' };
    if (e.status === 204 || /already merged|Nothing to compare/i.test(e.message)) return { ok: true, merged: false, note: 'Ya estaban al día, nada que fusionar.' };
    throw e;
  }
}
export async function compareRefs(repo, token, base, head) {
  const d = await gh(`/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`, { token });
  return {
    ok: true, status: d.status, ahead_by: d.ahead_by, behind_by: d.behind_by,
    files: (d.files || []).map(f => ({ filename: f.filename, status: f.status, additions: f.additions, deletions: f.deletions })),
    commits: (d.commits || []).map(mapCommit)
  };
}

/* ---------------- Otros ---------------- */
export async function deletePath(repo, branch, token, filePath, message) {
  const p = cleanPath(filePath);
  const d = await gh(`/repos/${repo}/contents/${encPath(p)}?ref=${encodeURIComponent(branch)}`, { token }).catch(() => null);
  if (Array.isArray(d)) { // carpeta: borra todo su contenido en un commit
    const t = await listTree(repo, branch, token, p);
    const files = t.items.filter(i => i.type === 'file').map(i => ({ path: i.path, delete: true }));
    return commitFiles(repo, branch, token, files, { message: message || `delete carpeta ${p}` });
  }
  if (!d) { const e = new Error('No encontrado'); e.status = 404; throw e; }
  await gh(`/repos/${repo}/contents/${encPath(p)}`, { method: 'DELETE', token, body: { message: message || `delete ${p}`, branch, sha: d.sha } });
  return { ok: true, deleted: p };
}
export async function renamePath(repo, branch, token, { from, to, message }) {
  const f = cleanPath(from), t = cleanPath(to);
  if (!safePath(f) || !safePath(t)) { const e = new Error('Ruta inválida'); e.status = 400; throw e; }
  const src = await gh(`/repos/${repo}/contents/${encPath(f)}?ref=${encodeURIComponent(branch)}`, { token });
  if (Array.isArray(src)) { const e = new Error('Renombra carpetas por sus archivos (usa move_tree)'); e.status = 400; throw e; }
  return commitFiles(repo, branch, token, [{ path: t, base64: (src.content || '').replace(/\n/g, '') }, { path: f, delete: true }], { message: message || `rename ${f} → ${t}` });
}
export async function branches(repo, token) {
  const list = await gh(`/repos/${repo}/branches?per_page=100`, { token });
  return { ok: true, branches: list.map(b => ({ name: b.name, sha: b.commit?.sha })) };
}

/* ============================================================================
   PUENTE VPS ↔ GitHub (seguro, sin force). Se importa dinámicamente para que
   Vercel/serverless no cargue módulos de fs/child_process innecesarios.
============================================================================ */
export async function vpsGit(args = {}) {
  const { isVps, envLabel } = await import('./vps-detect.js');
  if (!isVps()) return { ok: false, env: envLabel(), error: 'Esta acción corre en TU VPS (no en Vercel). Ábrela desde el dominio del VPS.' };
  const { spawn } = await import('node:child_process');
  const dir = args.dir || process.env.BYTGON_REPO_DIR || process.cwd();

  // v54 — Arreglos del volcado VPS→GitHub que fallaba:
  //  · identidad git explícita (-c user.name/email): sin ella `git commit`
  //    devuelve code 128 en VPS recién instalados y el sync moría en silencio.
  //  · safe.directory: git moderno aborta con "dubious ownership" cuando el
  //    servicio corre con otro usuario que el dueño de la carpeta.
  //  · push/pull AUTENTICADOS con GITHUB_TOKEN vía URL x-access-token — el
  //    motivo nº1 del "push rechazado" (el remoto https sin credenciales no
  //    puede pedir usuario/contraseña desde un servicio).
  //  · rama explícita (GITHUB_BRANCH o la actual) y ahead/behind reales
  //    contra FETCH_HEAD aunque no exista upstream configurado.
  //  · el token JAMÁS aparece en steps/errores (redact).
  const token = process.env.GITHUB_TOKEN || '';
  const repo = process.env.GITHUB_REPO || '';
  const authUrl = (token && repo && !/^local\//.test(repo)) ? `https://x-access-token:${token}@github.com/${repo}.git` : '';
  const redact = (s) => String(s || '').split(token || ' ').join('***');
  const idFlags = ['-c', 'user.name=Bytgon', '-c', 'user.email=bytgon@users.noreply.github.com', '-c', `safe.directory=${dir}`];
  const run = (cmdArgs) => new Promise((resolve) => {
    const p = spawn('git', ['-C', dir, ...idFlags, ...cmdArgs], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.on('close', code => resolve({ code, out: redact(out).trim(), err: redact(err).trim() }));
    p.on('error', e => resolve({ code: -1, out: '', err: redact(String(e)) }));
  });
  const curBranch = async () => {
    const br = await run(['rev-parse', '--abbrev-ref', 'HEAD']);
    return (process.env.GITHUB_BRANCH || br.out || 'main').trim() || 'main';
  };
  const remoteRef = authUrl || 'origin';

  const op = args.op || 'status';
  if (op === 'status') {
    const branch = await curBranch();
    const st = await run(['status', '--porcelain']);
    const dirty = st.out ? st.out.split('\n').filter(Boolean) : [];
    let ahead = '?', behind = '?', fetched = false;
    const f = await run(['fetch', '--quiet', remoteRef, branch]);
    if (f.code === 0) {
      fetched = true;
      const a = await run(['rev-list', '--count', 'FETCH_HEAD..HEAD']);
      const b = await run(['rev-list', '--count', 'HEAD..FETCH_HEAD']);
      if (a.code === 0) ahead = a.out; if (b.code === 0) behind = b.out;
    } else {
      // sin red/credenciales: al menos intenta el upstream configurado
      const a = await run(['rev-list', '--count', '@{u}..HEAD']);
      const b = await run(['rev-list', '--count', 'HEAD..@{u}']);
      if (a.code === 0) ahead = a.out; if (b.code === 0) behind = b.out;
    }
    return { ok: true, env: 'vps', dir, branch, dirty_count: dirty.length, dirty: dirty.slice(0, 200), ahead, behind, fetched, auth: !!authUrl };
  }
  if (op === 'sync') {
    // add → commit (si hay cambios) → pull --rebase → push AUTENTICADO. NUNCA --force.
    const branch = await curBranch();
    const steps = [];
    const add = await run(['add', '-A']); steps.push(['add', add.code, add.err]);
    const status = await run(['status', '--porcelain']);
    if (status.out) {
      const c = await run(['commit', '-m', (args.message || 'bytgon: sync desde VPS').slice(0, 300)]);
      steps.push(['commit', c.code, c.err || c.out]);
      if (c.code !== 0) return { ok: false, env: 'vps', steps, error: 'git commit falló: ' + (c.err || c.out || 'code ' + c.code) + '. Nada se ha perdido (los cambios siguen en el árbol).' };
    } else steps.push(['commit', 0, 'nada que commitear']);
    const pull = await run(['pull', '--rebase', '--autostash', remoteRef, branch]); steps.push(['pull --rebase', pull.code, pull.err || pull.out]);
    if (pull.code !== 0 && /conflict/i.test(pull.err + pull.out)) {
      await run(['rebase', '--abort']);
      return { ok: false, env: 'vps', conflict: true, steps, error: 'Conflicto al reconciliar con GitHub. Se abortó el rebase: NADA se perdió ni se pisó. Fusiona con el agente (files_diff + files_commit_merge) o revisa manualmente.' };
    }
    const push = await run(['push', remoteRef, `HEAD:${branch}`]); steps.push(['push', push.code, push.err || push.out]);
    const okPush = push.code === 0;
    return {
      ok: okPush, env: 'vps', dir, branch, pushed: okPush, steps, auth: !!authUrl,
      note: okPush
        ? 'VPS→GitHub sincronizado (push autenticado, sin force).'
        : (authUrl
          ? 'Push rechazado pese al token: comprueba permisos de escritura del GITHUB_TOKEN sobre el repo. No se forzó nada.'
          : 'Push rechazado: no hay GITHUB_TOKEN/GITHUB_REPO en el entorno del VPS para autenticar. Añádelos al .env y reintenta. No se forzó nada.')
    };
  }
  if (op === 'pull') {
    const branch = await curBranch();
    const r = await run(['pull', '--ff-only', remoteRef, branch]);
    return { ok: r.code === 0, env: 'vps', dir, branch, out: r.out, err: r.err, note: r.code === 0 ? 'GitHub→VPS al día (fast-forward).' : 'No fue fast-forward; usa op:"sync" para reconciliar sin perder cambios.' };
  }
  /* v67 — el VPS como "GitHub propio": historial y detalle de commits del git
     LOCAL de la central, sin necesidad de GitHub conectado. */
  if (op === 'log') {
    const branch = await curBranch();
    const n = Math.min(Math.max(parseInt(args.limit, 10) || 60, 1), 300);
    const skip = Math.max(parseInt(args.skip, 10) || 0, 0);
    const a = ['log', `-n${n}`, `--skip=${skip}`, '--date=iso-strict', '--pretty=format:%H%x1f%an%x1f%ad%x1f%s%x1e'];
    if (args.path) a.push('--', String(args.path));
    const r = await run(a);
    if (r.code !== 0) return { ok: false, env: 'vps', git_available: false, error: 'git log falló (¿hay repo git en la central?): ' + (r.err || 'code ' + r.code) };
    const commits = r.out.split('\x1e').map((s) => s.trim()).filter(Boolean).map((line) => {
      const [sha, an, ad, msg] = line.split('\x1f');
      return { sha: sha || '', short: (sha || '').slice(0, 7), author: an || '', date: ad || '', message: msg || '' };
    });
    return { ok: true, env: 'vps', git_available: true, branch, skip, commits, has_more: commits.length === n };
  }
  if (op === 'show') {
    const sha = String(args.sha || '').trim();
    if (!/^[a-f0-9]{7,40}$/i.test(sha)) return { ok: false, error: 'sha inválido' };
    const meta = await run(['show', '--no-patch', '--date=iso-strict', '--pretty=format:%H%x1f%an%x1f%ad%x1f%s%x1f%b', sha]);
    if (meta.code !== 0) return { ok: false, error: 'git show falló: ' + (meta.err || 'code ' + meta.code) };
    const [h, an, ad, s, bodyTxt] = meta.out.split('\x1f');
    const stat = await run(['show', '--name-status', '--pretty=format:', sha]);
    const files = (stat.out || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [st, ...rest] = l.split(/\t/);
      return { status: st === 'A' ? 'added' : st === 'D' ? 'removed' : st && st.startsWith('R') ? 'renamed' : 'modified', filename: rest.join('\t') };
    });
    let patch = null;
    if (args.patch) {
      const p = await run(['show', '--pretty=format:', '--unified=3', sha, ...(args.path ? ['--', String(args.path)] : [])]);
      if (p.code === 0) patch = p.out.slice(0, 200000);
    }
    return { ok: true, env: 'vps', commit: { sha: h || sha, short: (h || sha).slice(0, 7), author: an || '', date: ad || '', message: s || '', body: (bodyTxt || '').trim() || undefined, files }, patch };
  }
  return { ok: false, error: 'op VPS desconocida: ' + op };
}
