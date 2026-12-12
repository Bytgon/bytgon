// lib/video-ops.js — COMPATIBILIDAD (v198): las operaciones viven ahora en el modelo bvs-3 isomorfo
// (assets/video-studio/model.js). Este módulo conserva los nombres que importaban api/video-projects.js,
// api/video-subtitles.js y la skill del agente: applyOps, OP_NAMES, describeProject, fábricas y defaults.
export { OPS, OP_NAMES, OPS_HELP, applyOps, describeProject, makeMediaClip, makeTextClip, makeShapeClip, makeStickerClip, makeAdjustmentClip, makeCompoundClip, makeMotionClip, defaultTransform, defaultFilters, defaultColor, defaultFx, defaultAudio, remapWords, WORD_ANIMS, TEXT_ANIMS, XFADES, BLENDS, MASK_SHAPES, KF_PROPS } from '../assets/video-studio/model.js';
