// lib/video-model.js — puente del servidor al modelo bvs-3 isomorfo (assets/video-studio/model.js). Todo lo que necesite el
// backend (API, worker de render, análisis, agente) importa desde aquí para no repetir la ruta relativa al árbol de assets.
export * from '../assets/video-studio/model.js';
export { default } from '../assets/video-studio/model.js';
