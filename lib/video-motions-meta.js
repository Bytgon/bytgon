// lib/video-motions-meta.js — fichas de los motion graphics INTEGRADOS del motor de vídeo opcional.
// Viven junto a ese motor (remotion-engine/motions-meta.json, que no viaja con Bytgon): una instalación sin él no tiene motions
// integrados y el editor no enseña la pestaña. `enums` alimenta el formulario automático de props del editor. Los personalizados
// del usuario se listan aparte (api/video-motions.js).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function load() {
  const f = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'remotion-engine', 'motions-meta.json');
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(j) ? j : []; } catch { return []; }
}
export const BUILTIN_MOTIONS_META = load();
