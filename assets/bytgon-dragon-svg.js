/* assets/bytgon-dragon-svg.js — v74 «🐉 DRAGÓN VIVO» (renderizador paramétrico)
   ============================================================================
   Dibuja al dragón de luz EN LOCAL, sin proveedores ni archivos: un SVG
   paramétrico precioso que cambia con la ETAPA (tamaño, cuernos, alas, aura),
   la POSTURA (base 😊 · thinking 🤔 · sleeping 😴), el TIPO (8 dragones con
   rasgos propios) y tu COLOR. Lo usan avatar-lab y el panel admin.

   API:
     BytgonDragon.svg({ type, color, stage, posture })  → string SVG
     BytgonDragon.url(opts)                             → data:image/svg+xml
     BytgonDragon.egg({ color })                        → SVG del huevo
     BytgonDragon.eggUrl(opts)
     BytgonDragon.stageKey(level)                       → cria|cachorro|joven|guardian|cristal|diamante|celestial|paraiso
   ============================================================================ */
(function () {
  'use strict';
  if (window.BytgonDragon) return;

  const STAGES = ['cria', 'cachorro', 'joven', 'guardian', 'cristal', 'diamante', 'celestial', 'paraiso'];
  function stageKey(level) {
    const L = Number(level) || 1;
    return L >= 30 ? 'paraiso' : L >= 22 ? 'celestial' : L >= 16 ? 'diamante' : L >= 12 ? 'cristal' : L >= 8 ? 'guardian' : L >= 5 ? 'joven' : L >= 3 ? 'cachorro' : 'cria';
  }
  const TYPE_TRAITS = {
    aurora:     { ear: 'fin',   tailTip: 'flame',  extra: 'aurora' },
    celeste:    { ear: 'round', tailTip: 'heart',  extra: 'clouds' },
    solaris:    { ear: 'spike', tailTip: 'sun',    extra: 'rays' },
    cristalino: { ear: 'crystal', tailTip: 'gem',  extra: 'facets' },
    esmeralda:  { ear: 'leaf',  tailTip: 'leaf',   extra: 'vines' },
    rosaluz:    { ear: 'round', tailTip: 'heart',  extra: 'petals' },
    amatista:   { ear: 'spike', tailTip: 'gem',    extra: 'stars' },
    nube:       { ear: 'round', tailTip: 'puff',   extra: 'clouds' },
  };

  /* ---------- color utils ---------- */
  function hexToRgb(h) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim());
    if (!m) return { r: 138, g: 182, b: 255 };
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  function shade(hex, f) { const { r, g, b } = hexToRgb(hex); return `rgb(${clamp(r * f)},${clamp(g * f)},${clamp(b * f)})`; }
  function mixWhite(hex, f) { const { r, g, b } = hexToRgb(hex); return `rgb(${clamp(r + (255 - r) * f)},${clamp(g + (255 - g) * f)},${clamp(b + (255 - b) * f)})`; }

  /* ---------- piezas ---------- */
  function ears(trait, dark) {
    if (trait === 'spike') return `<path d="M 78 52 L 70 26 L 90 44 Z M 122 52 L 130 26 L 110 44 Z" fill="${dark}"/>`;
    if (trait === 'fin') return `<path d="M 76 54 Q 60 30 72 20 Q 84 34 90 46 Z M 124 54 Q 140 30 128 20 Q 116 34 110 46 Z" fill="${dark}"/>`;
    if (trait === 'leaf') return `<path d="M 78 50 Q 66 30 78 22 Q 88 34 90 46 Z M 122 50 Q 134 30 122 22 Q 112 34 110 46 Z" fill="${dark}"/><path d="M 78 46 Q 74 34 80 28 M 122 46 Q 126 34 120 28" stroke="#ffffff55" stroke-width="2" fill="none"/>`;
    if (trait === 'crystal') return `<path d="M 76 52 L 72 26 L 84 34 L 88 48 Z M 124 52 L 128 26 L 116 34 L 112 48 Z" fill="${dark}"/><path d="M 76 40 L 84 34 M 124 40 L 116 34" stroke="#ffffff66" stroke-width="1.6"/>`;
    return `<circle cx="80" cy="42" r="12" fill="${dark}"/><circle cx="120" cy="42" r="12" fill="${dark}"/>`;
  }
  function horns(stageIdx, gold) {
    if (stageIdx < 3) return '';
    const h1 = `<path d="M 88 34 Q 86 18 94 12 Q 96 26 96 34 Z" fill="${gold}"/>`;
    const h2 = `<path d="M 112 34 Q 114 18 106 12 Q 104 26 104 34 Z" fill="${gold}"/>`;
    const h3 = stageIdx >= 5 ? `<path d="M 100 30 Q 100 12 100 8 Q 104 16 102 30 Z" fill="${gold}"/>` : '';
    return h1 + h2 + h3;
  }
  function wings(stageIdx, mid, dark) {
    if (stageIdx < 1) return '';
    const s = 0.7 + stageIdx * 0.12;
    return `
    <g transform="translate(100,108)">
      <g transform="scale(${s})">
        <path d="M -34 -6 Q -86 -44 -96 -12 Q -74 -14 -66 0 Q -80 2 -84 14 Q -62 12 -52 18 Q -58 26 -54 32 Q -40 22 -30 12 Z" fill="${mid}" stroke="${dark}" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="M 34 -6 Q 86 -44 96 -12 Q 74 -14 66 0 Q 80 2 84 14 Q 62 12 52 18 Q 58 26 54 32 Q 40 22 30 12 Z" fill="${mid}" stroke="${dark}" stroke-width="2.5" stroke-linejoin="round"/>
      </g>
    </g>`;
  }
  function tail(trait, mid, dark, gold) {
    const tip = trait === 'flame' ? `<path d="M 176 138 Q 188 126 184 112 Q 192 124 188 136 Q 196 132 198 124 Q 198 142 184 148 Z" fill="${gold}"/>`
      : trait === 'heart' ? `<path d="M 182 128 a 7 7 0 0 1 10 8 l -10 10 l -10 -10 a 7 7 0 0 1 10 -8 Z" fill="${gold}"/>`
      : trait === 'sun' ? `<circle cx="184" cy="132" r="9" fill="${gold}"/><g stroke="${gold}" stroke-width="2.4">${[0,45,90,135].map(a=>`<line x1="${184+13*Math.cos(a*Math.PI/180)}" y1="${132+13*Math.sin(a*Math.PI/180)}" x2="${184+18*Math.cos(a*Math.PI/180)}" y2="${132+18*Math.sin(a*Math.PI/180)}"/>`).join('')}</g>`
      : trait === 'gem' ? `<path d="M 184 120 L 194 132 L 184 146 L 174 132 Z" fill="${gold}"/><path d="M 179 126 L 189 138" stroke="#ffffff77" stroke-width="1.6"/>`
      : trait === 'leaf' ? `<path d="M 182 122 Q 198 128 192 146 Q 176 142 178 128 Z" fill="${gold}"/>`
      : `<circle cx="184" cy="132" r="9" fill="${gold}"/><circle cx="177" cy="126" r="5.5" fill="${gold}"/><circle cx="190" cy="125" r="5" fill="${gold}"/>`;
    return `<path d="M 138 148 Q 172 150 178 132" stroke="${mid}" stroke-width="13" fill="none" stroke-linecap="round"/><path d="M 138 148 Q 172 150 178 132" stroke="${dark}" stroke-width="13" fill="none" stroke-linecap="round" opacity="0" /> ${tip}`;
  }
  function aura(stageIdx, color, gold) {
    if (stageIdx < 4) return '';
    const rings = [];
    if (stageIdx >= 4) rings.push(`<circle cx="100" cy="104" r="88" fill="none" stroke="${mixWhite(color, .55)}" stroke-width="2" opacity=".5" stroke-dasharray="5 9"/>`);
    if (stageIdx >= 6) rings.push(`<circle cx="100" cy="104" r="97" fill="none" stroke="${gold}" stroke-width="2" opacity=".55" stroke-dasharray="2 7"/>`);
    if (stageIdx >= 7) rings.push(`${[[30,40],[170,44],[22,140],[178,150],[100,10]].map(p=>`<path d="M ${p[0]} ${p[1]} l 3 6 l 6 3 l -6 3 l -3 6 l -3 -6 l -6 -3 l 6 -3 Z" fill="${gold}" opacity=".85"/>`).join('')}`);
    return rings.join('');
  }
  function crown(stageIdx, gold) {
    if (stageIdx < 6) return '';
    return `<path d="M 84 18 L 90 6 L 97 15 L 100 2 L 103 15 L 110 6 L 116 18 Q 100 24 84 18 Z" fill="${gold}" stroke="#a87c12" stroke-width="1.4" stroke-linejoin="round"/>`;
  }
  function eyes(posture) {
    if (posture === 'sleeping') return `<path d="M 82 78 q 7 6 14 0 M 104 78 q 7 6 14 0" stroke="#231a3a" stroke-width="3.4" fill="none" stroke-linecap="round"/>`;
    if (posture === 'thinking') return `
      <g><circle cx="89" cy="76" r="7.5" fill="#fff"/><circle cx="91.5" cy="73.5" r="4" fill="#231a3a"/><circle cx="93" cy="72" r="1.4" fill="#fff"/></g>
      <g><circle cx="111" cy="76" r="7.5" fill="#fff"/><circle cx="113.5" cy="73.5" r="4" fill="#231a3a"/><circle cx="115" cy="72" r="1.4" fill="#fff"/></g>
      <path d="M 80 64 q 8 -5 16 -2" stroke="#231a3a" stroke-width="2.6" fill="none" stroke-linecap="round"/>`;
    return `
      <g><circle cx="89" cy="77" r="8" fill="#fff"/><circle cx="90" cy="78" r="4.6" fill="#231a3a"/><circle cx="92" cy="76" r="1.7" fill="#fff"/></g>
      <g><circle cx="111" cy="77" r="8" fill="#fff"/><circle cx="112" cy="78" r="4.6" fill="#231a3a"/><circle cx="114" cy="76" r="1.7" fill="#fff"/></g>`;
  }
  function mouth(posture) {
    if (posture === 'sleeping') return `<ellipse cx="100" cy="92" rx="4.4" ry="5.6" fill="#231a3a" opacity=".85"/>`;
    if (posture === 'thinking') return `<path d="M 92 93 q 8 -3 16 1" stroke="#231a3a" stroke-width="3" fill="none" stroke-linecap="round"/>`;
    return `<path d="M 88 90 q 12 10 24 0" stroke="#231a3a" stroke-width="3.2" fill="none" stroke-linecap="round"/><path d="M 95 96 q 5 3 10 0" stroke="#231a3a" stroke-width="0" fill="none"/>`;
  }
  function postureExtras(posture, gold) {
    if (posture === 'sleeping') return `
      <g font-family="Arial" font-weight="bold" fill="${gold}">
        <text x="140" y="52" font-size="15" opacity=".95">z</text>
        <text x="152" y="38" font-size="19" opacity=".8">z</text>
        <text x="166" y="22" font-size="23" opacity=".6">z</text>
      </g>`;
    if (posture === 'thinking') return `
      <g fill="#fffdf6" stroke="#d9d2f0" stroke-width="1">
        <circle cx="146" cy="52" r="5"/><circle cx="157" cy="40" r="7"/><circle cx="172" cy="24" r="10"/>
      </g><text x="164" y="30" font-size="12" font-family="Arial" fill="#6a5acd" font-weight="bold">?</text>
      <path d="M 128 118 Q 140 112 142 100" stroke="#231a3a" stroke-width="0" fill="none"/>`;
    return `<g fill="${gold}"><path d="M 30 30 l 2.4 4.8 l 4.8 2.4 l -4.8 2.4 l -2.4 4.8 l -2.4 -4.8 l -4.8 -2.4 l 4.8 -2.4 Z" opacity=".9"/><path d="M 168 64 l 2 4 l 4 2 l -4 2 l -2 4 l -2 -4 l -4 -2 l 4 -2 Z" opacity=".7"/></g>`;
  }

  /* ---------- dragón completo ---------- */
  function svg(opts = {}) {
    const type = TYPE_TRAITS[opts.type] ? opts.type : 'celeste';
    const trait = TYPE_TRAITS[type];
    const color = opts.color || { aurora:'#8ab6ff', celeste:'#7fd4ff', solaris:'#ffd36e', cristalino:'#e6f0ff', esmeralda:'#8ef0c0', rosaluz:'#ffb3c7', amatista:'#c9a4ff', nube:'#f3f6ff' }[type] || '#7fd4ff';
    const sIdx = Math.max(0, STAGES.indexOf(typeof opts.stage === 'number' ? stageKey(opts.stage) : (STAGES.includes(opts.stage) ? opts.stage : stageKey(1))));
    const posture = ['base', 'thinking', 'sleeping'].includes(opts.posture) ? opts.posture : 'base';
    const body = mixWhite(color, 0.12), belly = mixWhite(color, 0.62), dark = shade(color, 0.62), mid = mixWhite(color, 0.3);
    const gold = '#F6C948';
    const scale = 0.78 + sIdx * 0.05;

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 208">
  <defs>
    <radialGradient id="bd" cx="40%" cy="30%" r="80%">
      <stop offset="0%" stop-color="${mixWhite(color, .35)}"/><stop offset="100%" stop-color="${body}"/>
    </radialGradient>
  </defs>
  ${aura(sIdx, color, gold)}
  <g transform="translate(100,110) scale(${scale}) translate(-100,-110)">
    ${wings(sIdx, mid, dark)}
    ${tail(trait.tailTip, mid, dark, gold)}
    <!-- cuerpo -->
    <ellipse cx="100" cy="138" rx="46" ry="40" fill="url(#bd)" stroke="${dark}" stroke-width="3"/>
    <ellipse cx="100" cy="146" rx="30" ry="26" fill="${belly}"/>
    <!-- patitas -->
    <ellipse cx="72" cy="172" rx="13" ry="9" fill="${body}" stroke="${dark}" stroke-width="2.4"/>
    <ellipse cx="128" cy="172" rx="13" ry="9" fill="${body}" stroke="${dark}" stroke-width="2.4"/>
    <!-- bracitos -->
    ${posture === 'thinking'
      ? `<ellipse cx="66" cy="132" rx="10" ry="8" fill="${body}" stroke="${dark}" stroke-width="2.2"/><ellipse cx="128" cy="104" rx="9" ry="8" fill="${body}" stroke="${dark}" stroke-width="2.2"/>`
      : `<ellipse cx="64" cy="134" rx="10" ry="8" fill="${body}" stroke="${dark}" stroke-width="2.2"/><ellipse cx="136" cy="134" rx="10" ry="8" fill="${body}" stroke="${dark}" stroke-width="2.2"/>`}
    <!-- cabeza -->
    ${ears(trait.ear, dark)}
    ${horns(sIdx, gold)}
    ${crown(sIdx, gold)}
    <circle cx="100" cy="72" r="40" fill="url(#bd)" stroke="${dark}" stroke-width="3"/>
    <ellipse cx="100" cy="86" rx="21" ry="15" fill="${belly}"/>
    ${eyes(posture)}
    ${mouth(posture)}
    <circle cx="80" cy="88" r="4.6" fill="#ff9ec4" opacity=".55"/>
    <circle cx="120" cy="88" r="4.6" fill="#ff9ec4" opacity=".55"/>
    <!-- púas de la espalda según etapa -->
    ${sIdx >= 2 ? `<path d="M 62 116 Q 58 106 66 102 Q 70 110 70 116 Z M 138 116 Q 142 106 134 102 Q 130 110 130 116 Z" fill="${dark}"/>` : ''}
  </g>
  ${postureExtras(posture, gold)}
</svg>`;
  }

  function egg(opts = {}) {
    const color = opts.color || '#c9a4ff';
    const dark = shade(color, 0.62), lite = mixWhite(color, 0.5);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 208">
  <defs><radialGradient id="eg" cx="38%" cy="28%" r="85%"><stop offset="0%" stop-color="${mixWhite(color,.6)}"/><stop offset="100%" stop-color="${color}"/></radialGradient></defs>
  <ellipse cx="100" cy="176" rx="52" ry="12" fill="#00000033"/>
  <path d="M 100 34 C 140 34 156 92 152 128 C 148 164 128 180 100 180 C 72 180 52 164 48 128 C 44 92 60 34 100 34 Z" fill="url(#eg)" stroke="${dark}" stroke-width="3"/>
  <path d="M 66 110 l 12 10 l 12 -12 l 12 12 l 12 -12 l 12 12 l 12 -10" stroke="${lite}" stroke-width="4" fill="none" stroke-linecap="round"/>
  <circle cx="82" cy="76" r="7" fill="${lite}" opacity=".8"/><circle cx="118" cy="64" r="5" fill="${lite}" opacity=".7"/>
  <g fill="#F6C948"><path d="M 40 60 l 2.4 4.8 l 4.8 2.4 l -4.8 2.4 l -2.4 4.8 l -2.4 -4.8 l -4.8 -2.4 l 4.8 -2.4 Z"/><path d="M 160 90 l 2 4 l 4 2 l -4 2 l -2 4 l -2 -4 l -4 -2 l 4 -2 Z" opacity=".8"/></g>
</svg>`;
  }

  const toUrl = (s) => 'data:image/svg+xml;utf8,' + encodeURIComponent(s);
  window.BytgonDragon = {
    svg, egg, stageKey,
    url: (o) => toUrl(svg(o)),
    eggUrl: (o) => toUrl(egg(o)),
    STAGES,
    TYPES: Object.keys(TYPE_TRAITS),
  };
})();
