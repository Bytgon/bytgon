#!/usr/bin/env python3
# scripts/flp2bytgon.py — convierte un .flp de FL Studio a JSON intermedio Bytgon
# Uso: python3 flp2bytgon.py proyecto.flp  →  JSON por stdout
import json, sys, warnings, re
_NN = {"C":0,"C#":1,"DB":1,"D":2,"D#":3,"EB":3,"E":4,"F":5,"F#":6,"GB":6,"G":7,"G#":8,"AB":8,"A":9,"A#":10,"BB":10,"B":11}
def _midi(v):
    if isinstance(v, (int, float)): return int(v)
    m = re.fullmatch(r"([A-Ga-g][#b]?)(-?\d+)", str(v).strip())
    if not m: return 60
    return _NN.get(m.group(1).upper(), 0) + int(m.group(2)) * 12   # FL: C5 = 60
warnings.filterwarnings("ignore")
import pyflp
# ── shim py3.12: enum vacío no acepta __call__ antes de _missing_ ──
import enum as _enum
from pyflp._events import EventEnum as _EE, _EventEnumMeta as _EM
_orig_call = _EM.__call__
def _call(cls, value=None, *a, **k):
    if cls is _EE and isinstance(value, int) and not a and not k:
        m = _EE._missing_(value)
        if m is not None: return m
    return _orig_call(cls, value, *a, **k)
_EM.__call__ = _call

def main():
    path = sys.argv[1]
    p = pyflp.parse(path)
    out = {"ok": True, "title": None, "tempo": 120.0, "ppq": 96,
           "channels": [], "patterns": [], "playlist": [], "avisos": []}
    try: out["title"] = str(p.title or "")
    except Exception: pass
    try: out["tempo"] = float(p.tempo)
    except Exception: out["avisos"].append("tempo ilegible: 120 por defecto")
    try: out["ppq"] = int(p.ppq)
    except Exception: pass

    # ── canales (instrumentos) ──
    try:
        for ch in p.channels:
            c = {"iid": getattr(ch, "iid", None), "name": None, "type": type(ch).__name__,
                 "sample": None, "enabled": True}
            for attr in ("display_name", "name", "internal_name"):
                try:
                    v = getattr(ch, attr, None)
                    if v: c["name"] = str(v); break
                except Exception: pass
            try:
                sp = getattr(ch, "sample_path", None)
                if sp: c["sample"] = str(sp).replace("\\", "/")
            except Exception: pass
            try: c["enabled"] = bool(getattr(ch, "enabled", True))
            except Exception: pass
            if c["type"] not in ("Sampler", "Instrument", "Layer", "Automation"):
                pass
            if c["type"] == "Instrument":
                out["avisos"].append(f"canal '{c['name']}': plugin nativo/VST de FL — no ejecutable en web; se importa como sintetizador Bytgon")
            out["channels"].append(c)
    except Exception as e:
        out["avisos"].append("canales: " + str(e)[:120])

    # ── patrones + notas ──
    try:
        for pat in p.patterns:
            idx = getattr(pat, "iid", None); idx = getattr(pat, "index", None) if idx is None else idx
            item = {"index": idx, "name": None, "notes": []}
            try: item["name"] = str(pat.name or "")
            except Exception: pass
            try:
                for n in pat.notes:
                    item["notes"].append({
                        "pos": int(n.position), "len": int(n.length) or int(out["ppq"] // 4),
                        "key": _midi(n.key), "vel": int(getattr(n, "velocity", 100)),
                        "rack": int(getattr(n, "rack_channel", 0)),
                        "pan": int(getattr(n, "pan", 64)),
                    })
            except Exception as e:
                out["avisos"].append(f"notas patrón {item['index']}: {str(e)[:90]}")
            if item["notes"] or item["name"]:
                out["patterns"].append(item)
    except Exception as e:
        out["avisos"].append("patrones: " + str(e)[:120])

    # ── playlist (arrangement activo) ──
    try:
        arrs = list(p.arrangements)
        arr = None
        try: arr = p.arrangements.current
        except Exception: arr = arrs[0] if arrs else None
        if arr is not None:
            ti = 0
            for tr in arr.tracks:
                ti += 1
                try:
                    for it in tr:
                        entry = {"track": ti, "pos": int(getattr(it, "position", 0)),
                                 "len": int(getattr(it, "length", 0))}
                        patt = getattr(it, "pattern", None)
                        if patt is not None:
                            entry["pattern"] = getattr(patt, "index", None) or getattr(patt, "iid", None)
                        chn = getattr(it, "channel", None)
                        if chn is not None:
                            entry["channel"] = getattr(chn, "iid", None)
                        out["playlist"].append(entry)
                except Exception:
                    continue
    except Exception as e:
        msg = str(e)[:120]
        if msg: out["avisos"].append("playlist: " + msg)

    print(json.dumps(out))

if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)[:300]}))
        sys.exit(1)
