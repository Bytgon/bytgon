// scripts/build-sfz-from-notes.mjs — 🎹 SFZ automático desde una carpeta de NOTAS
// Detecta el tono de cada wav (autocorrelación sub-muestra) y escribe un
// instrumento multisampleado real. Uso:
//   node scripts/build-sfz-from-notes.mjs <dir> "<patrón>" <salida.sfz>
import fs from 'node:fs';
import path from 'node:path';
import { readWavMono, segmentPitchNotes } from '../lib/music-dsp.mjs';

const [dir, pattern, out] = process.argv.slice(2);
if (!dir || !pattern || !out) { console.error('uso: dir "patrón" salida.sfz'); process.exit(1); }
const rx = new RegExp(pattern, 'i');
const files = fs.readdirSync(dir).filter((f) => rx.test(f) && /\.wav$/i.test(f));
const notes = [];
for (const f of files) {
  try {
    const { data, sampleRate } = readWavMono(fs.readFileSync(path.join(dir, f)));
    const segs = segmentPitchNotes(data.slice(0, Math.min(data.length, sampleRate * 2)), sampleRate, { hop: 0.04, minDur: 0.12 });
    if (!segs.length) { console.log('  · sin tono claro:', f); continue; }
    // nota = la más larga del primer medio segundo
    const seg = segs.sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0))[0];
    notes.push({ f, midi: seg.midi, cents: seg.cents });
  } catch (e) { console.log('  · error', f, e.message); }
}
if (notes.length < 3) { console.error('❌ solo', notes.length, 'notas detectadas'); process.exit(1); }
notes.sort((a, b) => a.midi - b.midi);
// dedup por midi (si dos archivos = misma nota, gana el de menos cents)
const byMidi = new Map();
for (const n of notes) if (!byMidi.has(n.midi) || Math.abs(n.cents) < Math.abs(byMidi.get(n.midi).cents)) byMidi.set(n.midi, n);
const uniq = [...byMidi.values()].sort((a, b) => a.midi - b.midi);
let sfz = `// generado por Bytgon build-sfz-from-notes — ${uniq.length} regiones\n<group> ampeg_attack=0.002 ampeg_release=0.35\n`;
for (let i = 0; i < uniq.length; i++) {
  const n = uniq[i];
  const lo = i === 0 ? Math.max(0, n.midi - 6) : Math.floor((uniq[i - 1].midi + n.midi) / 2) + 1;
  const hi = i === uniq.length - 1 ? Math.min(127, n.midi + 6) : Math.floor((n.midi + uniq[i + 1].midi) / 2);
  sfz += `<region> sample=${n.f} lokey=${lo} hikey=${hi} pitch_keycenter=${n.midi} tune=${-n.cents}\n`;
}
fs.writeFileSync(out, sfz);
console.log(`✓ ${path.basename(out)}: ${uniq.length} regiones (${uniq[0].midi}→${uniq[uniq.length - 1].midi}) de ${files.length} wavs`);
