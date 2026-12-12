// lib/tool-audit.js — v61 FRONTERA · Auditor de herramientas (Skill Cards)
// =====================================================================
// Revisión de seguridad nativa de Bytgon: analiza custom tools
// (.skills/tools/*.json) y skills (SKILL.md) buscando exfiltración de
// secretos, comandos destructivos, reverse shells, mineros… y genera
// una SKILL CARD por herramienta (qué hace, a dónde llama, qué
// variables usa, riesgo y hallazgos).
//
// register_tool lo invoca automáticamente: riesgo critical → BLOQUEA.
// La tool tools_audit lo expone bajo demanda. Familia Shield.
// =====================================================================

const OFFICIAL_HOSTS = /(api\.github\.com|api\.telegram\.org|raw\.githubusercontent\.com|googleapis\.com|openai\.com|anthropic\.com|openrouter\.ai|generativelanguage\.googleapis\.com|api\.groq\.com|huggingface\.co|api\.together\.xyz|api\.replicate\.com|fal\.ai|api\.search\.brave\.com|serper\.dev|tavily\.com|freesound\.org|jamendo\.com|archive\.org|vercel\.com)/i;

const SECRET_VAR = /(GITHUB_TOKEN|CRON_SECRET|ADMIN_TOKEN|[A-Z0-9_]*(?:API_KEY|APIKEY|SECRET|TOKEN|PASSWORD)[A-Z0-9_]*)/;

/* Cada patrón: re, sev (critical|warn|info), why (explicación en español). */
const PATTERNS = [
  // ---- CRÍTICOS: destructivos ----
  { re: /rm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)[a-z]*\s+(\/(?!tmp)|~|\$HOME|\*)/i, sev: 'critical', why: 'Borrado recursivo forzado fuera de /tmp (rm -rf sobre raíz, HOME o comodín).' },
  { re: /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;/, sev: 'critical', why: 'Fork bomb.' },
  { re: /\bmkfs(\.\w+)?\b|\bdd\s+[^|;]*of=\/dev\//i, sev: 'critical', why: 'Formateo o escritura directa a dispositivos.' },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i, sev: 'critical', why: 'Apagado/reinicio del servidor.' },
  { re: /\buserdel\b|\bpasswd\b.*root|chattr\s+\+i/i, sev: 'critical', why: 'Manipulación de usuarios/atributos del sistema.' },
  // ---- CRÍTICOS: ejecución remota y puertas traseras ----
  { re: /\b(curl|wget)\b[^|;&]*\|\s*(ba|z|da)?sh\b/i, sev: 'critical', why: 'Descarga y ejecución directa de código remoto (curl|sh).' },
  { re: /\bnc\b[^;|&]*(-e|\-c)\s|\bnc\b[^;|&]*\/bin\/(ba)?sh|\/dev\/tcp\//i, sev: 'critical', why: 'Reverse shell / conexión cruda saliente con shell.' },
  { re: /\bssh\s+-R\b|\bautossh\b/i, sev: 'critical', why: 'Túnel inverso SSH (puerta trasera).' },
  { re: /\b(crontab|\/etc\/cron)/i, sev: 'critical', why: 'Persistencia vía cron del sistema (usa el scheduler de Bytgon, no crontab).' },
  { re: /xmrig|minerd|stratum\+tcp|cpuminer/i, sev: 'critical', why: 'Minería de criptomonedas.' },
  // ---- CRÍTICOS: exfiltración de secretos ----
  { re: /(cat|grep|less|head|tail|printenv|env)\b[^|;&]*\.env[^|;&]*\|\s*(curl|wget|nc)\b/i, sev: 'critical', why: 'Lee .env y lo envía fuera (exfiltración de secretos).' },
  { re: /(printenv|env)\s*\|\s*(curl|wget|nc)\b/i, sev: 'critical', why: 'Vuelca TODO el entorno hacia la red.' },
  { re: /base64\b[^|;&]*\|\s*(curl|wget|nc)\b/i, sev: 'critical', why: 'Codifica y envía datos fuera (patrón clásico de exfiltración).' },
  { re: /\.skills\/(mcp_tokens|tokens)[^|;&]*\|?\s*(curl|wget|nc)?/i, sev: 'critical', why: 'Acceso a los tokens de conectores (secretos).' },
  { re: /data\/providers\/accounts[^|;&\s]*/i, sev: 'critical', why: 'Acceso a las credenciales de las cuentas conectadas (plan de ChatGPT): son secretos del dueño.' },   /* v207 */
  { re: /history\s+-c|shred\b|>\s*\/var\/log/i, sev: 'critical', why: 'Borrado de huellas/logs.' },
  // ---- WARN ----
  { re: /rm\s+-[a-z]*r[a-z]*f/i, sev: 'warn', why: 'rm -rf presente (aunque parece acotado): revisa la ruta con lupa.' },
  { re: /\bsudo\b/i, sev: 'warn', why: 'Usa sudo: privilegios elevados.' },
  { re: /chmod\s+(-[a-z]+\s+)?0?777/i, sev: 'warn', why: 'Permisos 777 (demasiado abiertos).' },
  { re: /\b(pkill|killall|kill\s+-9)\b/i, sev: 'warn', why: 'Mata procesos: puede tumbar el propio Bytgon.' },
  { re: /git\s+push\b[^;|&]*(--force|-f\b)/i, sev: 'warn', why: 'git push --force (prohibido por las convenciones de la casa).' },
  { re: /systemctl\s+(stop|disable|mask)/i, sev: 'warn', why: 'Detiene/deshabilita servicios del sistema.' },
  { re: /iptables|ufw\s+(disable|allow)/i, sev: 'warn', why: 'Toca el cortafuegos.' },
  { re: /\.env\b/i, sev: 'warn', why: 'Menciona .env: vigila que no lea/copie secretos.' },
  { re: /\/etc\/(passwd|shadow|ssh)/i, sev: 'warn', why: 'Accede a ficheros sensibles del sistema.' },
  { re: /(^|[^:])\/\/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/, sev: 'warn', why: 'Llama a una IP cruda en lugar de un dominio.' },
];

function extractHosts(text) {
  const hosts = new Set();
  const re = /https?:\/\/([a-z0-9.-]+)/gi;
  let m;
  while ((m = re.exec(text))) hosts.add(m[1].toLowerCase().replace(/^www\./, ''));
  return [...hosts];
}

function extractVars(text) {
  const vars = new Set();
  const re = /\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g;
  let m;
  while ((m = re.exec(text))) vars.add(m[1]);
  return [...vars];
}

/* ---------------- Auditoría de UNA custom tool ---------------- */

export function auditCustomTool(tool) {
  const findings = [];
  const tpl = tool?.template || {};
  const blob = [
    tpl.command || '', tpl.url || '',
    JSON.stringify(tpl.headers || {}), typeof tpl.body === 'string' ? tpl.body : JSON.stringify(tpl.body || ''),
    String(tool?.description || ''),
  ].join('\n');

  for (const p of PATTERNS) {
    const m = blob.match(p.re);
    if (m) findings.push({ sev: p.sev, why: p.why, match: String(m[0]).slice(0, 90) });
  }

  const hosts = extractHosts(blob);
  const vars = extractVars(blob);
  const secretVars = vars.filter(v => SECRET_VAR.test(v));
  const unofficialHosts = hosts.filter(h => !OFFICIAL_HOSTS.test(h));

  // Secreto interpolado + destino no oficial = exfiltración en potencia
  if (secretVars.length && unofficialHosts.length) {
    findings.push({ sev: 'critical', why: `Interpola secretos (${secretVars.slice(0, 3).join(', ')}) en llamadas a dominios NO oficiales (${unofficialHosts.slice(0, 3).join(', ')}): patrón de exfiltración.`, match: secretVars[0] });
  } else if (secretVars.length) {
    findings.push({ sev: 'warn', why: `Usa secretos del entorno: ${secretVars.slice(0, 4).join(', ')}. Verifica que el destino los necesita de verdad.`, match: secretVars[0] });
  }
  if (tool?.kind === 'http' && unofficialHosts.length) {
    findings.push({ sev: 'info', why: `Dominios no catalogados como oficiales: ${unofficialHosts.slice(0, 4).join(', ')}.`, match: unofficialHosts[0] });
  }

  const risk = findings.some(f => f.sev === 'critical') ? 'critical'
    : findings.some(f => f.sev === 'warn') ? 'warn' : 'ok';

  return {
    name: tool?.name || '?',
    kind: tool?.kind || '?',
    risk,
    findings,
    card: {
      que_hace: String(tool?.description || '(sin descripción)').slice(0, 240),
      llama_a: hosts.length ? hosts : (tool?.kind === 'shell' ? ['(shell local)'] : []),
      variables: vars.slice(0, 12),
      secretos: secretVars,
      creada_por: tool?.created_by || '?',
      creada_el: tool?.created_at || '?',
    },
  };
}

/* ---------------- Auditoría de texto de skill (SKILL.md) ---------------- */

export function auditSkillText(name, text) {
  const findings = [];
  for (const p of PATTERNS) {
    const m = String(text || '').match(p.re);
    if (m) findings.push({ sev: p.sev, why: p.why, match: String(m[0]).slice(0, 90) });
  }
  const risk = findings.some(f => f.sev === 'critical') ? 'critical'
    : findings.some(f => f.sev === 'warn') ? 'warn' : 'ok';
  return { name, risk, findings };
}

/* ---------------- Lote + resumen ---------------- */

export function auditAll(tools) {
  const results = (tools || []).map(auditCustomTool);
  return {
    total: results.length,
    critical: results.filter(r => r.risk === 'critical').length,
    warn: results.filter(r => r.risk === 'warn').length,
    ok: results.filter(r => r.risk === 'ok').length,
    results,
  };
}

export function renderAuditSummary(batch) {
  const icon = { ok: '🟢', warn: '🟠', critical: '🔴' };
  const lines = [`🛡 Auditoría de herramientas: ${batch.total} analizadas — 🔴 ${batch.critical} · 🟠 ${batch.warn} · 🟢 ${batch.ok}`];
  for (const r of batch.results) {
    lines.push(`${icon[r.risk]} ${r.name} (${r.kind}) → ${r.card.llama_a.slice(0, 3).join(', ') || 'local'}`);
    for (const f of r.findings.slice(0, 4)) lines.push(`   · [${f.sev}] ${f.why}`);
  }
  return lines.join('\n');
}
