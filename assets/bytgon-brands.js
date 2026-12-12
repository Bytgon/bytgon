/* assets/bytgon-brands.js — 🐲 Bytgon · v190 · LOGOS DE FABRICANTES DE IA (los mismos de api.bytgon.com)
 * Hoja: assets/bytgon-brands.svg (símbolos «bb-<nombre>», fuente @lobehub/icons-static-svg · MIT; las marcas son de sus dueños).
 * window.BytgonBrands: of(providerId) · ofModel(modelId, providerId) · icon(brandId, size) · label(brandId)
 * Los logos monocromos heredan currentColor (se ven en día y noche); los de color llevan su color de marca. */
(function () {
  var V = '200';   /* versión de la HOJA de logos (no ha cambiado en la v207) */
  var SHEET = '/assets/bytgon-brands.svg?v=' + V;
  /* proveedores del panel → símbolo de la hoja + color de marca (respaldo con inicial) */
  var PROVIDERS = {
    bytgon_router: { icon: 'bytgon', label: 'Bytgon API Router', color: '#3b6df0' },
    bytgon_local: { icon: 'bytgon', label: 'Byt local', color: '#3b6df0' },
    bytgon_genesis: { icon: 'bytgon', label: 'Byt Genesis', color: '#3b6df0' },
    webllm: { icon: 'bytgon', label: 'WebLLM', color: '#3b6df0' },
    openrouter: { icon: 'openrouter-color', label: 'OpenRouter', color: '#6467f2' },
    gemini: { icon: 'gemini-color', label: 'Google Gemini', color: '#4285f4' },
    google: { icon: 'google-color', label: 'Google', color: '#4285f4' },
    groq: { icon: 'groq', label: 'Groq', color: '#f55036' },
    openai: { icon: 'openai', label: 'OpenAI', color: '#10a37f' },
    chatgpt_plan: { icon: 'openai', label: 'ChatGPT · tu plan', color: '#10a37f' },   /* v207 */
    poe: { icon: '', label: 'Poe', color: '#5b5bd6' }, ollama_cloud: { icon: 'ollama', label: 'Ollama Cloud', color: '#000000' },   /* v207 */
    /* v209 · sin logotipo en la hoja: se pintan con su inicial sobre su color (como Poe) */
    minimax: { icon: '', label: 'MiniMax', color: '#e2542d' }, nanogpt: { icon: '', label: 'NanoGPT', color: '#0e9f6e' }, zai: { icon: '', label: 'Z.ai (GLM)', color: '#2563eb' },
    byteplus: { icon: '', label: 'BytePlus (ByteDance)', color: '#325ab4' }, bigmodel: { icon: '', label: 'BigModel', color: '#3859ff' }, aihorde: { icon: '', label: 'AI Horde', color: '#7c3aed' },
    pollinations: { icon: '', label: 'Pollinations', color: '#d6336c' }, pollinations_key: { icon: '', label: 'Pollinations', color: '#d6336c' }, local_image: { icon: 'ollama', label: 'Tu servidor de imágenes', color: '#475569' },
    dreamina: { icon: '', label: 'Dreamina', color: '#111827' }, runway: { icon: '', label: 'Runway', color: '#0f172a' }, luma: { icon: '', label: 'Luma', color: '#4f46e5' }, pika: { icon: '', label: 'Pika', color: '#f59e0b' },
    krea: { icon: '', label: 'Krea', color: '#ca8a04' }, magnific: { icon: '', label: 'Magnific', color: '#1d4ed8' }, suno: { icon: '', label: 'Suno', color: '#ea580c' },
    anthropic: { icon: 'claude-color', label: 'Anthropic Claude', color: '#d97757' },
    claude: { icon: 'claude-color', label: 'Anthropic Claude', color: '#d97757' },
    mistral: { icon: 'mistral-color', label: 'Mistral', color: '#fa520f' },
    deepseek: { icon: 'deepseek-color', label: 'DeepSeek', color: '#4d6bfe' },
    together: { icon: 'together-color', label: 'Together.ai', color: '#0f6fff' },
    fireworks: { icon: 'fireworks-color', label: 'Fireworks.ai', color: '#5019c5' },
    cerebras: { icon: 'cerebras-color', label: 'Cerebras', color: '#f15a22' },
    sambanova: { icon: 'sambanova-color', label: 'SambaNova', color: '#ee7624' },
    xai: { icon: 'xai', label: 'xAI Grok', color: '#000000' },
    perplexity: { icon: 'perplexity-color', label: 'Perplexity', color: '#22b8cd' },
    nvidia: { icon: 'nvidia-color', label: 'NVIDIA NIM', color: '#76b900' },
    hf: { icon: 'huggingface-color', label: 'Hugging Face', color: '#ff9d0b' },
    huggingface: { icon: 'huggingface-color', label: 'Hugging Face', color: '#ff9d0b' },
    github: { icon: 'github', label: 'GitHub Models (retirado)', color: '#24292f' },
    vercelai: { icon: 'vercel', label: 'Vercel AI Gateway', color: '#000000' },
    vercel: { icon: 'vercel', label: 'Vercel', color: '#000000' },
    cloudflare: { icon: 'cloudflare-color', label: 'Cloudflare Workers AI', color: '#f38020' },
    ollama: { icon: 'ollama', label: 'Ollama', color: '#000000' },
    custom: { icon: '', label: 'Endpoint propio', color: '#64748b' },
    manus: { icon: '', label: 'Manus AI', color: '#111827' },
    brave: { icon: '', label: 'Brave Search', color: '#fb542b' },
    serper: { icon: '', label: 'Serper', color: '#2563eb' },
    tavily: { icon: '', label: 'Tavily', color: '#0ea5e9' },
    replicate: { icon: 'replicate', label: 'Replicate', color: '#000000' },
    fal: { icon: 'fal-color', label: 'fal.ai', color: '#ec0648' },
    stability: { icon: 'stability-color', label: 'Stability AI', color: '#7c3aed' },
    recraft: { icon: 'recraft', label: 'Recraft', color: '#000000' },
    bfl: { icon: 'bfl', label: 'Black Forest Labs', color: '#000000' },
    elevenlabs: { icon: 'elevenlabs', label: 'ElevenLabs', color: '#000000' },
    poyo: { icon: '', label: 'Pasarela de trabajos', color: '#64748b' }
  };
  /* familias de modelos (id del modelo → fabricante); el primer patrón que casa manda */
  var MODELS = [
    [/^(openai\/)?(gpt|o[1-9]|chatgpt|codex|dall-e|sora|whisper|tts-|text-embedding)/i, 'openai'],
    [/^(anthropic\/)?claude/i, 'anthropic'],
    [/^(google\/)?(gemini|imagen|veo|lyria|gemma|nano-banana|learnlm)/i, 'gemini'],
    [/^(deepseek\/)?deepseek/i, 'deepseek'],
    [/^(z-ai\/|zhipu\/|thudm\/)?(glm|cogview|cogvideo)/i, 'zhipu'],
    [/^(moonshotai\/|moonshot\/)?kimi/i, 'moonshot'],
    [/^(qwen\/|alibaba\/)?(qwen|qwq|wan)/i, 'alibaba'],
    [/^(x-ai\/|xai\/)?grok/i, 'xai'],
    [/^(minimax\/)?(minimax|hailuo|abab|speech-|music-)/i, 'minimax'],
    [/^(mistralai\/|mistral\/)?(mistral|mixtral|codestral|magistral|pixtral|devstral|ministral|voxtral)/i, 'mistral'],
    [/^(meta-llama\/|meta\/)?llama/i, 'meta'],
    [/^(microsoft\/)?phi/i, 'microsoft'],
    [/^(bytedance\/|bytedance-seed\/)?(seedance|seedream|seed-|doubao|dreamina)/i, 'bytedance'],
    [/^(kwai\/|kuaishou\/)?kling/i, 'kling'],
    [/^(tencent\/)?hunyuan/i, 'hunyuan'],
    [/^(xiaomi\/)?mimo/i, 'xiaomi'],
    [/^(black-forest-labs\/|bfl\/)?flux/i, 'bfl'],
    [/^(stabilityai\/|stability\/)?(stable-|sd3|sdxl|sd-)/i, 'stability'],
    [/^recraft/i, 'recraft'], [/^ideogram/i, 'ideogram'], [/^midjourney/i, 'midjourney'],
    [/^(suno|generate-music|chirp)/i, 'suno'], [/^udio/i, 'udio'], [/^eleven/i, 'elevenlabs'],
    [/^tripo/i, 'tripo'], [/^meshy/i, 'meshy'], [/^(hyper3d|rodin)/i, 'hyper3d'],
    [/^(runway|gen-?[34])/i, 'runway'], [/^(luma|ray-?[23]|dream-machine)/i, 'luma'], [/^pika/i, 'pika'],
    [/^(perplexity\/)?sonar/i, 'perplexity'],
    [/^(amazon\/|aws\/)?(nova|titan)/i, 'aws'], [/^(cohere\/)?command/i, 'cohere'],
    [/^(stepfun\/)?step/i, 'stepfun'], [/^(01-ai\/)?yi-/i, 'yi'], [/^(baidu\/)?(ernie|wenxin)/i, 'wenxin'],
    [/^(nousresearch\/)?hermes/i, 'nousresearch'], [/^(liquid\/)?lfm/i, 'liquid'], [/^(upstage\/)?solar/i, 'upstage'],
    [/^(jina)/i, 'jina'], [/^voyage/i, 'voyage'], [/^(reka)/i, 'reka'], [/^(inflection)/i, 'inflection'],
    [/^(ai21\/)?jamba/i, 'ai21'], [/^(nvidia\/)?nemotron/i, 'nvidia']
  ];
  var VENDORS = {
    zhipu: { icon: 'zhipu-color', label: 'Zhipu (GLM)', color: '#3859ff' },
    moonshot: { icon: 'kimi-color', label: 'Moonshot (Kimi)', color: '#16191e' },
    alibaba: { icon: 'qwen-color', label: 'Alibaba (Qwen)', color: '#ff6a00' },
    minimax: { icon: 'minimax-color', label: 'MiniMax', color: '#f23f5d' },
    meta: { icon: 'meta-color', label: 'Meta (Llama)', color: '#0866ff' },
    microsoft: { icon: 'microsoft-color', label: 'Microsoft', color: '#0078d4' },
    bytedance: { icon: 'bytedance-color', label: 'ByteDance', color: '#325ab4' },
    kling: { icon: 'kling-color', label: 'Kling', color: '#ff4906' },
    hunyuan: { icon: 'hunyuan-color', label: 'Tencent (Hunyuan)', color: '#0052d9' },
    xiaomi: { icon: 'xiaomimimo', label: 'Xiaomi (MiMo)', color: '#ff6900' },
    ideogram: { icon: 'ideogram', label: 'Ideogram', color: '#000000' },
    midjourney: { icon: 'midjourney', label: 'Midjourney', color: '#000000' },
    suno: { icon: 'suno', label: 'Suno', color: '#000000' }, udio: { icon: '', label: 'Udio', color: '#e11d48' },
    tripo: { icon: 'tripo-color', label: 'Tripo', color: '#000000' }, meshy: { icon: 'meshy-color', label: 'Meshy', color: '#6d28d9' }, hyper3d: { icon: '', label: 'Hyper3D', color: '#0ea5e9' },
    runway: { icon: 'runway', label: 'Runway', color: '#000000' }, luma: { icon: 'luma-color', label: 'Luma', color: '#000000' }, pika: { icon: 'pika', label: 'Pika', color: '#000000' },
    aws: { icon: 'aws-color', label: 'Amazon', color: '#ff9900' }, cohere: { icon: 'cohere-color', label: 'Cohere', color: '#39594d' },
    stepfun: { icon: 'stepfun-color', label: 'StepFun', color: '#005aff' }, yi: { icon: 'yi-color', label: '01.AI (Yi)', color: '#003425' }, wenxin: { icon: 'wenxin-color', label: 'Baidu (ERNIE)', color: '#2932e1' },
    nousresearch: { icon: 'nousresearch', label: 'Nous Research', color: '#000000' }, liquid: { icon: 'liquid', label: 'Liquid AI', color: '#000000' }, upstage: { icon: 'upstage-color', label: 'Upstage', color: '#805cff' },
    jina: { icon: 'jina', label: 'Jina AI', color: '#000000' }, voyage: { icon: 'voyage-color', label: 'Voyage AI', color: '#2563eb' }, reka: { icon: 'reka', label: 'Reka', color: '#000000' }, inflection: { icon: 'inflection', label: 'Inflection', color: '#000000' }, ai21: { icon: '', label: 'AI21', color: '#e4452c' }
  };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function of(id) { var k = String(id || '').toLowerCase().replace(/-/g, '_'); return PROVIDERS[k] ? Object.assign({ id: k }, PROVIDERS[k]) : (VENDORS[k] ? Object.assign({ id: k }, VENDORS[k]) : null); }
  function ofModel(model, providerId) {
    var m = String(model || ''); var bare = m.indexOf('|') >= 0 ? m.slice(m.indexOf('|') + 1) : m;   /* custom: BASEURL|modelo */
    for (var i = 0; i < MODELS.length; i++) if (MODELS[i][0].test(bare)) return of(MODELS[i][1]);
    var p = of(providerId); if (p && p.id !== 'bytgon_router' && p.id !== 'openrouter' && p.id !== 'custom' && p.id !== 'vercelai') return p;
    if (m.indexOf('|') >= 0) { try { var h = new URL(m.slice(0, m.indexOf('|'))).host; if (/anthropic/.test(h)) return of('anthropic'); if (/openai/.test(h)) return of('openai'); if (/x\.ai/.test(h)) return of('xai'); if (/googleapis/.test(h)) return of('gemini'); } catch (e) {} }
    return p || null;
  }
  /** <span class="bb"> con el logo (o la inicial sobre el color de marca) */
  function icon(brand, size, opts) {
    var b = typeof brand === 'string' ? of(brand) : brand; var s = size || 18; var o = opts || {};
    var title = b ? esc(b.label) : '';
    if (!b) return '<span class="bb bb-x" style="width:' + s + 'px;height:' + s + 'px"></span>';
    if (!b.icon) { var letter = esc((b.label || '?').trim().charAt(0).toUpperCase()); return '<span class="bb bb-l" title="' + title + '" style="width:' + s + 'px;height:' + s + 'px;background:' + esc(b.color) + ';font-size:' + Math.round(s * 0.58) + 'px">' + letter + '</span>'; }
    return '<span class="bb" title="' + title + '" style="width:' + s + 'px;height:' + s + 'px"><svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" aria-hidden="true" focusable="false"><use href="' + SHEET + '#bb-' + esc(b.icon) + '"/></svg></span>' + (o.text ? '<span class="bb-t">' + title + '</span>' : '');
  }
  function label(id) { var b = of(id); return b ? b.label : String(id || ''); }
  window.BytgonBrands = { of: of, ofModel: ofModel, icon: icon, label: label, PROVIDERS: PROVIDERS, VENDORS: VENDORS, sheet: SHEET };
})();
