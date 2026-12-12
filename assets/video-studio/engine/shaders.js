// assets/video-studio/engine/shaders.js — GLSL (WebGL2) del compositor de Video Studio 2. Cada fórmula replica el filtro ffmpeg
// correspondiente (libavfilter 6.1): chromakey/despill, colortemperature, colorchannelmixer (tinte), curves (brillo/contraste,
// tonos, curvas de usuario y presets → LUT 256 compartida con curveLut), huesaturation (matriz 4×4 y selección por rango),
// hue (rotación U/V), vibrance, lut3d (tetraédrico), unsharp, vignette (cos⁴), gblur (gaussiana), modos de blend (vf_blend) y
// las 57 transiciones de xfade. Lo usa también el motor de exportación «navegador» y el banco de fidelidad.
export const VERT = `#version 300 es
precision highp float; layout(location=0) in vec2 aPos; uniform mat3 uMat; uniform mat3 uTexMat; out vec2 vUv; out vec2 vLocal;
void main(){ vec3 p = uMat * vec3(aPos, 1.0); gl_Position = vec4(p.xy, 0.0, 1.0); vUv = (uTexMat * vec3(aPos, 1.0)).xy; vLocal = aPos; }`;
/* ── utilidades comunes ── */
export const COMMON = `
const float EPS = 1e-6;
float sat1(float v){ return clamp(v, 0.0, 1.0); }
vec3 sat3(vec3 v){ return clamp(v, 0.0, 1.0); }
/* RGB (0..1) ↔ Y'CbCr BT.601 rango limitado (swscale por defecto al pasar rgba → yuva444p) */
vec3 rgb2yuv601(vec3 c){ float y = 16.0/255.0 + (219.0/255.0) * dot(c, vec3(0.299, 0.587, 0.114)); float u = 128.0/255.0 + (224.0/255.0) * (c.b - dot(c, vec3(0.299, 0.587, 0.114))) / 1.772; float v = 128.0/255.0 + (224.0/255.0) * (c.r - dot(c, vec3(0.299, 0.587, 0.114))) / 1.402; return vec3(y, u, v); }
vec3 yuv6012rgb(vec3 yuv){ float y = (yuv.x - 16.0/255.0) * (255.0/219.0); float u = (yuv.y - 128.0/255.0) * (255.0/224.0); float v = (yuv.z - 128.0/255.0) * (255.0/224.0); return vec3(y + 1.402 * v, y - 0.344136 * u - 0.714136 * v, y + 1.772 * u); }
`;
/* ── capa: muestreo con crop/fit, máscara SDF, croma, color, fx, opacidad ── */
const LAYER_SRC = (defs) => `#version 300 es
${defs}
precision highp float; precision highp sampler3D;
in vec2 vUv; in vec2 vLocal; out vec4 outColor;
uniform sampler2D uTex;          // fuente (vídeo/imagen/canvas)
uniform sampler2D uCurve;        // LUT 256×4: fila 0 = brillo/contraste, 1 = tonos, 2 = usuario master, 3 = preset master (identidad si no)
uniform sampler2D uCurveRGB;     // LUT 256×3: curvas por canal del usuario (r,g,b) ; fila 3 preset r/g/b empaquetado en otra textura
uniform sampler2D uCurvePresetRGB;
uniform sampler3D uLut;          // LUT 3D (.cube)
uniform int uHasLut; uniform float uLutMix; uniform float uLutSize;
uniform int uFlipY; uniform int uPremult;
uniform vec4 uCrop;              // left, top, right, bottom (0..0.95) en coordenadas de textura
uniform vec2 uBox;               // tamaño de la caja base en px (para máscara, viñeta y pixelado)
uniform int uMaskShape; uniform vec4 uMaskA; uniform vec4 uMaskB; uniform int uMaskInvert; // A: cx,cy,w,h · B: rot(rad), feather, round, inner
uniform int uMaskPenN; uniform vec2 uMaskPen[64];
uniform int uChroma; uniform vec3 uChromaKeyUV; uniform float uChromaSim; uniform float uChromaBlend; uniform float uDespill; uniform int uDespillBlue;
uniform float uExposure; uniform vec3 uTempRGB; uniform float uTempMix; uniform vec3 uTintRGB;
uniform int uHasBC; uniform int uHasTone; uniform int uHasUserMaster; uniform int uHasUserRGB; uniform int uHasPresetMaster; uniform int uHasPresetRGB;
uniform mat4 uSatMatrix; uniform int uHasSat;    // matriz de huesaturation (saturación global + hue si lightness=0)
uniform float uHue;                               // rotación de hue (grados) como vf_hue (U/V)
uniform int uHslN; uniform vec4 uHsl[6];          // por rango: x=h(deg) y=s z=l w=índice de color (0 r,1 y,2 g,3 c,4 b,5 m)
uniform mat4 uHslMat[6];
uniform float uVibrance;                          // intensidad vibrance (-2..2)
uniform float uSharpen;                           // unsharp luma_amount (0..1.5), 5x5
uniform float uVignette;                          // ángulo (0..PI/2)
uniform float uPixelate;                          // bloques (0 = no)
uniform float uNoise;                             // 0..100 (aprox: ffmpeg noise alls=N allf=t+u)
uniform float uSeed;
uniform float uOpacity; uniform int uGray;
` + COMMON + `
/* ── muestreo con crop ── */
vec4 sampleSrc(vec2 uv){ vec2 u = uv; if (uFlipY == 1) u.y = 1.0 - u.y; vec4 c = texture(uTex, u); if (uPremult == 1 && c.a > 0.0) c.rgb /= c.a; return c; }
vec2 cropUv(vec2 uv){ return vec2(uCrop.x + uv.x * (1.0 - uCrop.x - uCrop.z), uCrop.y + uv.y * (1.0 - uCrop.y - uCrop.w)); }
/* ── máscara SDF (misma geometría que model.js maskAlpha) ── */
float sdHeart(vec2 p){ p.x = abs(p.x); p.y = 1.0 - p.y * 1.2 - 0.4; if (p.y + p.x > 1.0) { vec2 d = p - vec2(0.25, 0.75); return length(d) - sqrt(2.0) / 4.0; } vec2 a = p - vec2(0.0, 1.0); float d1 = dot(a, a); float m = 0.5 * max(p.x + p.y, 0.0); vec2 b = p - vec2(m, m); float d2 = dot(b, b); return sqrt(min(d1, d2)) * sign(p.x - p.y); }
float sdStar(vec2 p, float n, float inner){ float an = 3.14159265 / n; float ang = atan(p.y, p.x) + 3.14159265 / 2.0; float r = length(p); float a = mod(mod(ang, 2.0 * an) + 2.0 * an, 2.0 * an); float frac = a < an ? a / an : (2.0 * an - a) / an; float edgeR = 1.0 + (inner - 1.0) * frac; return (r - edgeR) * 0.8; }
float maskAlpha(vec2 px){ // px: coordenadas en px relativas al centro de la caja base
  if (uMaskShape == 0) return 1.0; vec2 d = px - uMaskA.xy; float rot = uMaskB.x; if (abs(rot) > 0.0) { float c = cos(-rot), s = sin(-rot); d = vec2(d.x * c - d.y * s, d.x * s + d.y * c); } float w = max(1.0, uMaskA.z), h = max(1.0, uMaskA.w); float dist = 0.0;
  if (uMaskShape == 1) dist = d.y; else if (uMaskShape == 2) dist = abs(d.y) - h / 2.0; else if (uMaskShape == 3) { vec2 n = d / vec2(w / 2.0, h / 2.0); dist = (length(n) - 1.0) * min(w, h) / 2.0; } else if (uMaskShape == 4) { float rr = min(uMaskB.z, min(w, h) / 2.0); vec2 q = abs(d) - vec2(w / 2.0, h / 2.0) + rr; dist = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - rr; } else if (uMaskShape == 5) dist = sdHeart(d / vec2(w / 2.0, h / 2.0)) * min(w, h) / 2.0; else if (uMaskShape == 6) dist = sdStar(d / vec2(w / 2.0, h / 2.0), uMaskB.w, uMaskB.z) * min(w, h) / 2.0; else if (uMaskShape == 7) { if (uMaskPenN < 3) return 1.0; bool inside = false; float md = 1e9; for (int i = 0; i < 64; i++) { if (i >= uMaskPenN) break; int j = (i == 0) ? uMaskPenN - 1 : i - 1; vec2 pi = uMaskPen[i] * vec2(w, h), pj = uMaskPen[j] * vec2(w, h); if ((pi.y > d.y) != (pj.y > d.y) && d.x < (pj.x - pi.x) * (d.y - pi.y) / ((pj.y - pi.y) == 0.0 ? 1e-9 : (pj.y - pi.y)) + pi.x) inside = !inside; vec2 e = pj - pi; float t = clamp(dot(d - pi, e) / max(dot(e, e), 1e-9), 0.0, 1.0); md = min(md, length(d - (pi + e * t))); } dist = inside ? -md : md; }
  float feather = uMaskB.y; float a = feather > 0.0 ? clamp(0.5 - dist / feather, 0.0, 1.0) : (dist <= 0.0 ? 1.0 : 0.0); return uMaskInvert == 1 ? 1.0 - a : a; }
/* ── croma (vf_chromakey: media de 3×3 de la distancia UV normalizada) + despill ── */
float chromaDiff(vec2 uv){ vec3 yuv = rgb2yuv601(sat3(sampleSrc(cropUv(uv)).rgb)); vec2 d = (yuv.yz - uChromaKeyUV.yz) * 255.0; return sqrt((d.x * d.x + d.y * d.y) / (255.0 * 255.0 * 2.0)); }
float chromaAlpha(vec2 uv, vec2 texel){ float diff = 0.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) diff += chromaDiff(uv + vec2(float(x), float(y)) * texel); diff /= 9.0; if (uChromaBlend > 0.0001) return clamp((diff - uChromaSim) / uChromaBlend, 0.0, 1.0); return diff > uChromaSim ? 1.0 : 0.0; }
vec3 despill(vec3 c){ if (uDespill <= 0.0) return c; float mix_ = 0.5; float factor = (1.0 - mix_) * (1.0 - 0.0); float spill; if (uDespillBlue == 1) spill = max(c.b - (c.r * mix_ + c.g * factor), 0.0); else spill = max(c.g - (c.r * mix_ + c.b * factor), 0.0); if (uDespillBlue == 1) c.b = max(c.b - spill * uDespill, 0.0); else c.g = max(c.g - spill * uDespill, 0.0); return c; }
/* ── color ── */
float lutRow(sampler2D t, float x, float row){ return texture(t, vec2((floor(x * 255.0 + 0.5) + 0.5) / 256.0, (row + 0.5) / 4.0)).r; }
vec3 curve3(sampler2D t, vec3 c, float row){ return vec3(lutRow(t, c.r, row), lutRow(t, c.g, row), lutRow(t, c.b, row)); }
vec3 curveRGB(sampler2D t, vec3 c){ return vec3(texture(t, vec2((floor(c.r * 255.0 + 0.5) + 0.5) / 256.0, 0.125)).r, texture(t, vec2((floor(c.g * 255.0 + 0.5) + 0.5) / 256.0, 0.375)).r, texture(t, vec2((floor(c.b * 255.0 + 0.5) + 0.5) / 256.0, 0.625)).r); }
vec3 applyTemp(vec3 c){ if (uTempMix <= 0.0) return c; vec3 n = c * uTempRGB; n = mix(c, n, uTempMix); float l0 = (max(max(c.r, c.g), c.b) + min(min(c.r, c.g), c.b)) + 1.19209e-07; float l1 = (max(max(n.r, n.g), n.b) + min(min(n.r, n.g), n.b)) + 1.19209e-07; vec3 pl = n * (l0 / l1); return mix(n, pl, 0.0); }
vec3 applyMat(mat4 m, vec3 c){ vec4 r = vec4(c, 1.0) * m; /* fila-vector como get_triplet (ir*m[0][0]+ig*m[1][0]+ib*m[2][0]) */ return r.rgb; }
vec3 applyHslRange(vec3 c, vec4 p, mat4 m){ // huesaturation con colors=<uno>, strength 2 (selección suave por pureza)
  float mn = min(min(c.r, c.g), c.b), mx = max(max(c.r, c.g), c.b); int idx = int(p.w + 0.5); bool flag = false; float f = 0.0;
  if (idx == 0) { flag = (c.r == mx); f = c.r - max(c.g, c.b); } else if (idx == 1) { flag = (c.b == mn); f = min(c.r, c.g) - c.b; } else if (idx == 2) { flag = (c.g == mx); f = c.g - max(c.r, c.b); } else if (idx == 3) { flag = (c.r == mn); f = min(c.g, c.b) - c.r; } else if (idx == 4) { flag = (c.b == mx); f = c.b - max(c.r, c.g); } else { flag = (c.g == mn); f = min(c.r, c.b) - c.g; }
  if (!flag) return c; f = min(max(f, 0.0) * 2.0, 1.0); vec3 t = applyMat(m, c); return mix(c, t, f); }
vec3 applyHue(vec3 c){ if (abs(uHue) < 1e-6) return c; vec3 yuv = rgb2yuv601(c); float a = uHue * 3.14159265 / 180.0; float u = yuv.y - 128.0/255.0, v = yuv.z - 128.0/255.0; float nu = cos(a) * u - sin(a) * v, nv = sin(a) * u + cos(a) * v; return sat3(yuv6012rgb(vec3(yuv.x, nu + 128.0/255.0, nv + 128.0/255.0))); }
vec3 applyVibrance(vec3 c){ if (abs(uVibrance) < 1e-6) return c; float mx = max(max(c.r, c.g), c.b), mn = min(min(c.r, c.g), c.b); float cs = mx - mn; float luma = c.g * 0.715158 + c.r * 0.212656 + c.b * 0.072186; float sgn = -sign(uVibrance); float cg = 1.0 + uVibrance * (1.0 - sgn * cs); return sat3(vec3(mix(luma, c.r, cg), mix(luma, c.g, cg), mix(luma, c.b, cg))); }
vec3 applyLut3d(vec3 c){ if (uHasLut == 0) return c; float n = uLutSize; vec3 p = clamp(c, 0.0, 1.0) * (n - 1.0); vec3 prev = floor(p); vec3 nxt = min(prev + 1.0, n - 1.0); vec3 d = p - prev; vec3 o;
  #define L(r,g,b) texture(uLut, (vec3(b,g,r) + 0.5) / n).rgb
  vec3 c000 = L(prev.r, prev.g, prev.b); vec3 c111 = L(nxt.r, nxt.g, nxt.b);
  if (d.r > d.g) { if (d.g > d.b) { vec3 c100 = L(nxt.r, prev.g, prev.b), c110 = L(nxt.r, nxt.g, prev.b); o = (1.0 - d.r) * c000 + (d.r - d.g) * c100 + (d.g - d.b) * c110 + d.b * c111; } else if (d.r > d.b) { vec3 c100 = L(nxt.r, prev.g, prev.b), c101 = L(nxt.r, prev.g, nxt.b); o = (1.0 - d.r) * c000 + (d.r - d.b) * c100 + (d.b - d.g) * c101 + d.g * c111; } else { vec3 c001 = L(prev.r, prev.g, nxt.b), c101 = L(nxt.r, prev.g, nxt.b); o = (1.0 - d.b) * c000 + (d.b - d.r) * c001 + (d.r - d.g) * c101 + d.g * c111; } }
  else { if (d.b > d.g) { vec3 c001 = L(prev.r, prev.g, nxt.b), c011 = L(prev.r, nxt.g, nxt.b); o = (1.0 - d.b) * c000 + (d.b - d.g) * c001 + (d.g - d.r) * c011 + d.r * c111; } else if (d.b > d.r) { vec3 c010 = L(prev.r, nxt.g, prev.b), c011 = L(prev.r, nxt.g, nxt.b); o = (1.0 - d.g) * c000 + (d.g - d.b) * c010 + (d.b - d.r) * c011 + d.r * c111; } else { vec3 c010 = L(prev.r, nxt.g, prev.b), c110 = L(nxt.r, nxt.g, prev.b); o = (1.0 - d.g) * c000 + (d.g - d.r) * c010 + (d.r - d.b) * c110 + d.b * c111; } }
  return mix(c, sat3(o), uLutMix); }
float hashn(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed) * 43758.5453); }
vec4 shadeAt(vec2 uv, vec2 texel){
  vec4 s = sampleSrc(cropUv(uv)); vec3 c = sat3(s.rgb); float a = s.a;
#ifdef F_CHROMA
  if (uChroma == 1) { a *= chromaAlpha(uv, texel); c = despill(c); }
#endif
#ifdef F_COLOR
  if (abs(uExposure) > 1e-6) { float scale = 1.0 / (exp2(-uExposure) - 0.0); c = (c - 0.0) * scale; }
  c = applyTemp(c); c = c * uTintRGB;
  if (uHasBC == 1) c = curve3(uCurve, sat3(c), 0.0);
  if (uHasSat == 1) c = sat3(applyMat(uSatMatrix, sat3(c)));
  c = applyHue(sat3(c));
  for (int i = 0; i < 6; i++) { if (i >= uHslN) break; c = applyHslRange(sat3(c), uHsl[i], uHslMat[i]); }
  if (uHasTone == 1) c = curve3(uCurve, sat3(c), 1.0);
  if (uHasUserMaster == 1) c = curve3(uCurve, sat3(c), 2.0); if (uHasUserRGB == 1) c = curveRGB(uCurveRGB, sat3(c));
  if (uHasPresetMaster == 1) c = curve3(uCurve, sat3(c), 3.0); if (uHasPresetRGB == 1) c = curveRGB(uCurvePresetRGB, sat3(c));
  c = applyVibrance(sat3(c));
#endif
#ifdef F_LUT
  c = applyLut3d(sat3(c));
#endif
  return vec4(sat3(c), a); }
void main(){
  vec2 uv = vUv; vec2 texSize = vec2(textureSize(uTex, 0)); vec2 texel = 1.0 / texSize;
#ifdef F_PIXELATE
  if (uPixelate >= 2.0) { vec2 bpx = uBox / uPixelate; uv = (floor(uv * bpx) + 0.5) / bpx; }
#endif
  vec4 col = shadeAt(uv, texel);
#ifdef F_SHARPEN
  if (uSharpen > 0.0) { // unsharp 5×5 luma: out = in + (in - blur5x5) * amount (sobre RGB, aprox. luma)
    vec3 acc = vec3(0.0); for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) acc += shadeAt(uv + vec2(float(x), float(y)) * texel, texel).rgb; vec3 bl = acc / 25.0; col.rgb = sat3(col.rgb + (col.rgb - bl) * uSharpen); }
#endif
#ifdef F_VIGNETTE
  if (uVignette > 0.0) { vec2 pxc = (vLocal - 0.5) * uBox; float dn = length(pxc) / length(uBox * 0.5); float f = 0.0; if (dn <= 1.0) { float cc = cos(uVignette * dn); f = (cc * cc) * (cc * cc); } col.rgb *= f; }
#endif
#ifdef F_NOISE
  if (uNoise > 0.0) { float n = (hashn(vLocal * uBox + vec2(uSeed)) - 0.5) * (uNoise / 100.0) * 0.5; col.rgb = sat3(col.rgb + n); }
#endif
  if (uGray == 1) { float g = dot(col.rgb, vec3(0.299, 0.587, 0.114)); col.rgb = vec3(g); }
#ifdef F_MASK
  vec2 pxLocal = (vLocal - 0.5) * uBox; col.a *= maskAlpha(pxLocal);
#endif
  col.a *= uOpacity;
  outColor = vec4(col.rgb * col.a, col.a); // premultiplicado para la composición
}`;
/* v208 · variantes del shader de capa. El shader completo evalúa TODAS las funciones (croma 3×3, color, HSL, curvas, LUT 3D,
   nitidez 5×5, viñeta, ruido, máscara) aunque la capa no use ninguna: en una GPU real cuesta poco, pero en móviles modestos y,
   sobre todo, en Chromium sin GPU (exportación) eran ~880 ms por fotograma a 1080×1920. Cada capa usa ahora la variante con
   SOLO lo que necesita; el código de cada función es el mismo, así que el resultado es idéntico (lo mide el banco de fidelidad). */
export const LAYER_FLAGS = ['CHROMA', 'COLOR', 'LUT', 'SHARPEN', 'VIGNETTE', 'NOISE', 'PIXELATE', 'MASK'];
export function layerFrag(mask = 255) { return LAYER_SRC(LAYER_FLAGS.filter((_, i) => mask & (1 << i)).map((f) => '#define F_' + f).join('\n')); }
export const LAYER_FRAG = layerFrag(255);
/* ── copia (textura premultiplicada → destino) ── */
export const COPY_FRAG = `#version 300 es
precision highp float; in vec2 vUv; out vec4 outColor; uniform sampler2D uTex; uniform int uFlipY; uniform float uOpacity;
void main(){ vec2 u = vUv; if (uFlipY == 1) u.y = 1.0 - u.y; vec4 c = texture(uTex, u); outColor = c * uOpacity; }`;
/* ── desenfoque gaussiano separable (gblur ≈ gaussiana de sigma) sobre RGBA premultiplicado ── */
export const BLUR_FRAG = `#version 300 es
precision highp float; in vec2 vUv; out vec4 outColor; uniform sampler2D uTex; uniform vec2 uDir; uniform float uSigma; uniform int uFlipY;
void main(){ vec2 u = vUv; if (uFlipY == 1) u.y = 1.0 - u.y; if (uSigma < 0.01) { outColor = texture(uTex, u); return; } float r = min(48.0, ceil(uSigma * 3.0)); float step = 1.0; if (uSigma > 16.0) step = uSigma / 16.0; vec4 acc = vec4(0.0); float wsum = 0.0; for (float i = -r; i <= r; i += step) { float w = exp(-(i * i) / (2.0 * uSigma * uSigma)); acc += texture(uTex, u + uDir * i) * w; wsum += w; } outColor = acc / wsum; }`;
/* ── fusión (vf_blend, A = capa superior, B = fondo) componiendo con el alfa de la capa ── */
export const BLEND_FRAG = `#version 300 es
precision highp float; in vec2 vUv; out vec4 outColor; uniform sampler2D uBottom; uniform sampler2D uTop; uniform int uMode; uniform int uFlipTop;
float MULTIPLY(float x, float a, float b){ return x * a * b; }
float SCREEN(float x, float a, float b){ return 1.0 - x * (1.0 - a) * (1.0 - b); }
float BURN(float a, float b){ return a <= 0.0 ? a : max(0.0, 1.0 - (1.0 - b) / a); }
float DODGE(float a, float b){ return a >= 1.0 ? a : min(1.0, b / (1.0 - a)); }
float blendCh(int m, float A, float B){
  if (m == 1) return MULTIPLY(1.0, A, B); if (m == 2) return SCREEN(1.0, A, B);
  if (m == 3) return (B < 0.5) ? MULTIPLY(2.0, B, A) : SCREEN(2.0, B, A);            /* overlay (el de los editores de vídeo) = hardlight de ffmpeg */
  if (m == 4) return clamp(A * A + 2.0 * B * (A * (1.0 - A)), 0.0, 1.0);             /* softlight */
  if (m == 5) return BURN(A, B); if (m == 6) return max(0.0, A + B - 1.0);           /* burn, linearburn */
  if (m == 7) return DODGE(A, B); if (m == 8) return min(1.0, A + B);                /* dodge, addition */
  if (m == 9) return (A < 0.5) ? BURN(2.0 * A, B) : DODGE(2.0 * (A - 0.5), B);       /* vividlight */
  if (m == 10) return clamp((B < 0.5) ? B + 2.0 * A - 1.0 : B + 2.0 * (A - 0.5), 0.0, 1.0); /* linearlight */
  if (m == 11) return (A < (1.0 - B)) ? 0.0 : 1.0;                                   /* hardmix */
  if (m == 12) return abs(A - B); if (m == 13) return min(A, B); if (m == 14) return max(A, B);
  if (m == 15) return A + B - 2.0 * A * B;                                           /* exclusion */
  if (m == 16) return (A < 0.5) ? MULTIPLY(2.0, A, B) : SCREEN(2.0, A, B);           /* hardlight (el de los editores de vídeo) = overlay de ffmpeg */
  if (m == 17) return 1.0 - abs(1.0 - A - B);                                        /* negation */
  if (m == 18) return max(0.0, A - B); if (m == 19) return clamp(B <= 0.0 ? 1.0 : A / B, 0.0, 1.0); /* subtract, divide */
  return A; }
void main(){ vec2 u = vec2(vUv.x, 1.0 - vUv.y); /* ambas entradas son FBO (fila 0 abajo) */ vec4 bot = texture(uBottom, u); vec4 top = texture(uTop, u);
  vec3 B = bot.a > 0.0 ? bot.rgb / bot.a : vec3(0.0); vec3 A = top.a > 0.0 ? top.rgb / top.a : vec3(0.0);
  vec3 bl = vec3(blendCh(uMode, A.r, B.r), blendCh(uMode, A.g, B.g), blendCh(uMode, A.b, B.b));
  /* ffmpeg: blend sobre el fondo opaco → color blended; donde el fondo es transparente, la capa manda */
  vec3 col = mix(A, bl, bot.a); float a = top.a;
  vec4 lay = vec4(col * a, a); outColor = lay + bot * (1.0 - a); }`;
/* ── transiciones xfade (progress 1 → 0 como vf_xfade; A = clip que sale, B = clip que entra) ── */
export const XFADE_NAMES = ['fade', 'wipeleft', 'wiperight', 'wipeup', 'wipedown', 'slideleft', 'slideright', 'slideup', 'slidedown', 'circlecrop', 'rectcrop', 'distance', 'fadeblack', 'fadewhite', 'radial', 'smoothleft', 'smoothright', 'smoothup', 'smoothdown', 'circleopen', 'circleclose', 'vertopen', 'vertclose', 'horzopen', 'horzclose', 'dissolve', 'pixelize', 'diagtl', 'diagtr', 'diagbl', 'diagbr', 'hlslice', 'hrslice', 'vuslice', 'vdslice', 'hblur', 'fadegrays', 'wipetl', 'wipetr', 'wipebl', 'wipebr', 'squeezeh', 'squeezev', 'zoomin', 'fadefast', 'fadeslow', 'hlwind', 'hrwind', 'vuwind', 'vdwind', 'coverleft', 'coverright', 'coverup', 'coverdown', 'revealleft', 'revealright', 'revealup', 'revealdown'];
export const XFADE_FRAG = `#version 300 es
precision highp float; in vec2 vUv; out vec4 outColor; uniform sampler2D uA; uniform sampler2D uB; uniform int uMode; uniform float uP; uniform vec2 uSize;
vec4 A(vec2 px){ return texture(uA, vec2((px.x + 0.5) / uSize.x, 1.0 - (px.y + 0.5) / uSize.y)); } vec4 B(vec2 px){ return texture(uB, vec2((px.x + 0.5) / uSize.x, 1.0 - (px.y + 0.5) / uSize.y)); }
vec4 mix_(vec4 a, vec4 b, float m){ return a * m + b * (1.0 - m); }
float smoothstep_(float e0, float e1, float x){ float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
uniform sampler2D uNoise; // frand(x,y) de vf_xfade.c precalculado en CPU con aritmética float32 (sinf·43758.545f)
float frand(float x, float y){ return texelFetch(uNoise, ivec2(int(x), int(y)), 0).r; }
float fract_(float a){ return a - floor(a); }
void main(){
  float W = uSize.x, H = uSize.y; vec2 px = floor(vUv * uSize); float x = px.x, y = px.y; float P = uP; /* uP = ffmpeg progress = fround(1 - fround(tau/d)) computed on the CPU in float32: same ulp as vf_xfade.c, and no 1-(1-x) for the GLSL compiler to fold */ vec4 a = A(px), b = B(px); vec4 o = a;
  vec4 black = vec4(0.0, 0.0, 0.0, 1.0), white = vec4(1.0);
  if (uMode == 0) o = mix_(a, b, P);
  else if (uMode == 1) { float z = floor(W * P); o = x > z ? b : a; }
  else if (uMode == 2) { float z = floor(W * (1.0 - P)); o = x > z ? a : b; }
  else if (uMode == 3) { float z = floor(H * P); o = y > z ? b : a; }
  else if (uMode == 4) { float z = floor(H * (1.0 - P)); o = y > z ? a : b; }
  else if (uMode == 5 || uMode == 6) { float z = uMode == 5 ? trunc(-P * W) : floor(P * W); float zx = z + x; float zz = mod(zx, W); if (zx < 0.0) zz = mod(zx, W); o = (zx >= 0.0 && zx < W) ? B(vec2(zz, y)) : A(vec2(zz, y)); }
  else if (uMode == 7 || uMode == 8) { float z = uMode == 7 ? trunc(-P * H) : floor(P * H); float zy = z + y; float zz = mod(zy, H); o = (zy >= 0.0 && zy < H) ? B(vec2(x, zz)) : A(vec2(x, zz)); }
  else if (uMode == 9) { float z = pow(2.0 * abs(P - 0.5), 3.0) * length(vec2(W / 2.0, H / 2.0)); float dist = length(vec2(x - W / 2.0, y - H / 2.0)); vec4 val = P < 0.5 ? b : a; o = (z < dist) ? black : val; }
  else if (uMode == 10) { float zh = floor(abs(P - 0.5) * H), zw = floor(abs(P - 0.5) * W); bool inside = abs(x - floor(W / 2.0)) < zw && abs(y - floor(H / 2.0)) < zh; vec4 val = P < 0.5 ? b : a; o = !inside ? black : val; }
  else if (uMode == 11) { vec4 d = a - b; float dist = sqrt(dot(d, d)); float m = dist <= P ? 1.0 : 0.0; o = mix_(mix_(a, b, m), b, P); }
  else if (uMode == 12 || uMode == 13) { vec4 bg = uMode == 12 ? black : white; float phase = 0.2; o = mix_(mix_(a, bg, smoothstep_(1.0 - phase, 1.0, P)), mix_(bg, b, smoothstep_(phase, 1.0, P)), P); }
  else if (uMode == 14) { float sm = atan(x - W / 2.0, y - H / 2.0) - (P - 0.5) * (3.14159265 * 2.5); o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 15) { float sm = 1.0 + x / W - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 16) { float sm = 1.0 + (W - 1.0 - x) / W - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 17) { float sm = 1.0 + y / H - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 18) { float sm = 1.0 + (H - 1.0 - y) / H - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 19) { float z = length(vec2(W / 2.0, H / 2.0)); float p = (P - 0.5) * 3.0; float sm = length(vec2(x - W / 2.0, y - H / 2.0)) / z + p; o = mix_(a, b, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 20) { float z = length(vec2(W / 2.0, H / 2.0)); float p = (1.0 - P - 0.5) * 3.0; float sm = length(vec2(x - W / 2.0, y - H / 2.0)) / z + p; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 21) { float w2 = W / 2.0; float sm = 2.0 - abs((x - w2) / w2) - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 22) { float w2 = W / 2.0; float sm = 1.0 + abs((x - w2) / w2) - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 23) { float h2 = H / 2.0; float sm = 2.0 - abs((y - h2) / h2) - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 24) { float h2 = H / 2.0; float sm = 1.0 + abs((y - h2) / h2) - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 25) { float sm = frand(x, y) * 2.0 + P * 2.0 - 1.5; o = sm >= 0.5 ? a : b; }
  else if (uMode == 26) { float d = min(P, 1.0 - P); float dist = ceil(d * 50.0) / 50.0; float sq = 2.0 * dist * min(W, H) / 20.0; float sx = dist > 0.0 ? min((floor(x / sq) + 0.5) * sq, W - 1.0) : x; float sy = dist > 0.0 ? min((floor(y / sq) + 0.5) * sq, H - 1.0) : y; vec2 s = vec2(floor(sx), floor(sy)); o = mix_(A(s), B(s), P); }
  else if (uMode == 27) { float sm = 1.0 + x / W * y / H - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 28) { float sm = 1.0 + (W - 1.0 - x) / W * y / H - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 29) { float sm = 1.0 + x / W * (H - 1.0 - y) / H - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 30) { float sm = 1.0 + (W - 1.0 - x) / W * (H - 1.0 - y) / H - P * 2.0; o = mix_(b, a, smoothstep_(0.0, 1.0, sm)); }
  else if (uMode == 31) { float sm = smoothstep_(-0.5, 0.0, x / W - P * 1.5); float ss = sm <= fract_(10.0 * x / W) ? 0.0 : 1.0; o = mix_(b, a, ss); }
  else if (uMode == 32) { float xx = (W - 1.0 - x) / W; float sm = smoothstep_(-0.5, 0.0, xx - P * 1.5); float ss = sm <= fract_(10.0 * xx) ? 0.0 : 1.0; o = mix_(b, a, ss); }
  else if (uMode == 33) { float sm = smoothstep_(-0.5, 0.0, y / H - P * 1.5); float ss = sm <= fract_(10.0 * y / H) ? 0.0 : 1.0; o = mix_(b, a, ss); }
  else if (uMode == 34) { float yy = (H - 1.0 - y) / H; float sm = smoothstep_(-0.5, 0.0, yy - P * 1.5); float ss = sm <= fract_(10.0 * yy) ? 0.0 : 1.0; o = mix_(b, a, ss); }
  else if (uMode == 35) { float prog = P <= 0.5 ? P * 2.0 : (1.0 - P) * 2.0; float size = 1.0 + floor(W / 2.0) * prog; float stp = max(1.0, floor(size / 32.0)); vec4 s0 = vec4(0.0), s1 = vec4(0.0); float cnt = 0.0; for (float i = 0.0; i < size; i += stp) { float xx = x + i; if (xx >= W) break; s0 += A(vec2(xx, y)); s1 += B(vec2(xx, y)); cnt += 1.0; } o = mix_(s0 / max(cnt, 1.0), s1 / max(cnt, 1.0), P); }
  else if (uMode == 36) { float phase = 0.2; float ga = (a.r + a.g + a.b) / 3.0, gb = (b.r + b.g + b.b) / 3.0; vec4 bga = vec4(ga, ga, ga, a.a), bgb = vec4(gb, gb, gb, b.a); o = mix_(mix_(a, bga, smoothstep_(1.0 - phase, 1.0, P)), mix_(bgb, b, smoothstep_(phase, 1.0, P)), P); }
  else if (uMode == 37) { float zw = floor(W * P), zh = floor(H * P); o = (y <= zh && x <= zw) ? a : b; }
  else if (uMode == 38) { float zw = floor(W * (1.0 - P)), zh = floor(H * P); o = (y <= zh && x > zw) ? a : b; }
  else if (uMode == 39) { float zw = floor(W * P), zh = floor(H * (1.0 - P)); o = (y > zh && x <= zw) ? a : b; }
  else if (uMode == 40) { float zw = floor(W * (1.0 - P)), zh = floor(H * (1.0 - P)); o = (y > zh && x > zw) ? a : b; }
  else if (uMode == 41) { float z = 0.5 + (y / H - 0.5) / P; if (z < 0.0 || z > 1.0) o = b; else { float yy = floor(z * (H - 1.0) + 0.5); o = A(vec2(x, yy)); } }
  else if (uMode == 42) { float z = 0.5 + (x / W - 0.5) / P; if (z < 0.0 || z > 1.0) o = b; else { float xx = floor(z * (W - 1.0) + 0.5); o = A(vec2(xx, y)); } }
  else if (uMode == 43) { float zf = smoothstep_(0.5, 1.0, P); float u = 0.5 + ((x / W - 0.5) * zf), v = 0.5 + ((y / H - 0.5) * zf); float iu = ceil(u * (W - 1.0)), iv = ceil(v * (H - 1.0)); vec4 zv = A(vec2(iu, iv)); o = mix_(zv, b, smoothstep_(0.0, 0.5, P)); }
  else if (uMode == 44) { vec4 d = abs(a - b); o = vec4(mix_(a, b, pow(P, 1.0 + log(1.0 + d.r))).r, mix_(a, b, pow(P, 1.0 + log(1.0 + d.g))).g, mix_(a, b, pow(P, 1.0 + log(1.0 + d.b))).b, mix_(a, b, pow(P, 1.0 + log(1.0 + d.a))).a); }
  else if (uMode == 45) { vec4 d = abs(a - b); o = vec4(mix_(a, b, pow(P, 1.0 + log(2.0 - d.r))).r, mix_(a, b, pow(P, 1.0 + log(2.0 - d.g))).g, mix_(a, b, pow(P, 1.0 + log(2.0 - d.b))).b, mix_(a, b, pow(P, 1.0 + log(2.0 - d.a))).a); }
  else if (uMode == 46 || uMode == 47) { float r = frand(0.0, y); float fx = uMode == 46 ? 1.0 - x / W : x / W; o = mix_(b, a, smoothstep_(0.0, -0.2, fx * (1.0 - 0.2) + 0.2 * r - (1.0 - P) * (1.0 + 0.2))); }
  else if (uMode == 48 || uMode == 49) { float r = frand(x, 0.0); float fy = uMode == 48 ? 1.0 - y / H : y / H; o = mix_(b, a, smoothstep_(0.0, -0.2, fy * (1.0 - 0.2) + 0.2 * r - (1.0 - P) * (1.0 + 0.2))); }
  else if (uMode == 50 || uMode == 51) { float z = uMode == 50 ? trunc(-P * W) : floor(P * W); float zx = z + x; float zz = mod(zx, W); o = (zx >= 0.0 && zx < W) ? B(vec2(zz, y)) : a; }
  else if (uMode == 52 || uMode == 53) { float z = uMode == 52 ? trunc(-P * H) : floor(P * H); float zy = z + y; float zz = mod(zy, H); o = (zy >= 0.0 && zy < H) ? B(vec2(x, zz)) : a; }
  else if (uMode == 54 || uMode == 55) { float z = uMode == 54 ? trunc(-P * W) : floor(P * W); float zx = z + x; float zz = mod(zx, W); o = (zx >= 0.0 && zx < W) ? b : A(vec2(zz, y)); }
  else if (uMode == 56 || uMode == 57) { float z = uMode == 56 ? trunc(-P * H) : floor(P * H); float zy = z + y; float zz = mod(zy, H); o = (zy >= 0.0 && zy < H) ? b : A(vec2(x, zz)); }
  outColor = o; }`;
export const BLEND_INDEX = { normal: 0, multiply: 1, screen: 2, overlay: 3, softlight: 4, burn: 5, linearburn: 6, dodge: 7, addition: 8, vividlight: 9, linearlight: 10, hardmix: 11, difference: 12, darken: 13, lighten: 14, exclusion: 15, hardlight: 16, negation: 17, subtract: 18, divide: 19 };
export const MASK_INDEX = { none: 0, linear: 1, mirror: 2, circle: 3, rect: 4, heart: 5, star: 6, pen: 7 };
