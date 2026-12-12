/* assets/llamada/call-worklet.js — v235 «LLAMADA» · captura de audio (AudioWorklet)
   Entrega al hilo principal tramas de 20 ms del micrófono, tal cual, para que la llamada detecte la voz y guarde siempre lo anterior
   al arranque de cada frase (pre-grabación). La salida del nodo es silencio. (La misma pieza que usa la llamada del chat de soporte.) */
class ByCapture extends AudioWorkletProcessor {
  constructor() { super(); this.size = Math.max(128, Math.round(sampleRate * 0.02)); this.buf = new Float32Array(this.size); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) { let i = 0; while (i < ch.length) { const take = Math.min(ch.length - i, this.size - this.n); this.buf.set(ch.subarray(i, i + take), this.n); this.n += take; i += take; if (this.n >= this.size) { this.port.postMessage(this.buf.slice(0)); this.n = 0; } } }
    return true;
  }
}
registerProcessor('by-capture', ByCapture);
