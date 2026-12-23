#!/usr/bin/env python3
"""
Generates lazy-loaded Tekken 8 guide & ranked-session translation packs
in public/i18n/guides/{en,es,ja,ko,ur,ru,pt}.json.

- Preserves ALL Tekken 8 move notation (df+2, f,F+2, WS+4, SWA.1+2, DPD.1, qcf+2, i15, -12, +8, T!, CH)
  and core FGC terminology (Heat Engager, Heat Smash, Power Crush, Tornado, Wall Splat, etc.)
  via sentinel placeholders before translation.
- Uses resumable disk cache (.cache/guide-i18n-cache.json) and parallel batched requests.
"""

from __future__ import annotations

import concurrent.futures
import glob
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GUIDES_DIR = ROOT / "data" / "generated" / "guides"
OUT_DIR = ROOT / "public" / "i18n" / "guides"
CACHE_PATH = ROOT / ".cache" / "guide-i18n-cache.json"

TARGET_LANGS = ["en", "es", "ja", "ko", "ur", "ru", "pt"]
BATCH_SEP = "\n=====\n"
MAX_BATCH_CHARS = 3200
MAX_BATCH_ITEMS = 28

# Heuristic patterns to detect Spanish template strings inside guides/sessions
SPANISH_MARKERS = [
    "Daño real", "Inicia el combo", "Conecta el relleno", "Remate final",
    "Practica cada enlace", "Repite de frente", "Ruta ", "Castigo ",
    "Dummy en ", "No metas botones", "Tu respuesta más", "Suelta abajo",
    "Confirma el ", "Bloquea ", "Ejecuta ", "Clava ", "Completa ",
    "Clase ", "Herramienta Base", "Presión ", "Control de ", "Control Anti-",
    "Remate ", "Trampa de frames", "Activa Heat", "Activa Counter Hit",
    "A partir de ", "Muro y ", "Sway Cancel", "Demolición", "Guía de ",
    "en bloque", "repeticiones limpias", "sin regalar", "rival ", "muro",
    "agachado", "Confirmación Garantizada", "Maestría de", "Ejecución",
    "Fundamentos", "Comunidad Tekken", "Saca provecho", "Frena el movimiento",
    "Abre la guardia", "Impón tu turno", "Elige a ", "Graba a ", "Espera al último",
    "Paso ", "Objetivo", "Nivel ", "Escenario", "baja", "pared",
]

# Protect Tekken commands, frame data, and core FGC terms verbatim
PROTECT_PATTERNS = [
    # Quoted commands or bracketed tags like [T!], (T!), T!
    r"\bT!\b",
    # Compound Tekken commands (e.g. f,F+2, df+2, ws+3,2, SWA.1+2, DPD.2,1, b+1,2, 3,2~b, qcf+1, f,f,f+2, FC df+4, 1+2)
    r"\b(?:(?:[A-Z]{2,5}[.\s+])?(?:(?:[ud]?[fb]|[udn]|qcf|qcb|i?ws|fc|wr|ss[rl]?|cd|uf|ub|df|db)[,.:~+]?)+[1-4](?:[+,:~](?:[ud]?[fb]|[udn]|[A-Z]{2,4}|[1-4]))*)\b",
    r"\b(?:[1-4](?:[+,:~][1-4])+(?:~[a-z]+)?)\b",
    r"\b(?:[A-Z]{2,4}\.[1-4](?:[+,][1-4])*)\b",
    # Standalone stance/frame notations: i10, i13~14, -12, -14c, +8, +15a, +17g
    r"\bi\d{1,2}(?:~\d{1,2})?\b",
    r"(?<!\w)[+-]\d{1,2}[acg]?(?:\s*\([+-]?\d+\))?(?!\w)",
    # Core FGC terms kept universal across regions
    r"\b(?:Heat Engager|Heat Smash|Heat Dash|Heat Burst|Power Crush|Wall Splat|Wall Break|Floor Break|Floor Blast|Balcony Break|Low Parry|Counter Hit|Frame Trap|Whiff Punish|KBD|EWGF|PEWGF|Wavu|TekkenDocs|Wavu Wiki|Tekken 8|Practice Mode|Tornado|Homing|Oki|Okizeme|BnB|WS|FC|CH|KND|NH|SSL|SSR|SWL|SWR|BT)\b",
]
PROTECT_RE = re.compile("|".join(PROTECT_PATTERNS))


SPANISH_WORD_RE = re.compile(
    r"\b(?:lanzamiento|recogida|recoge|contraataque|desvio|situacional|cancelacion|"
    r"gira|marca|avanza|manten|pulsa|suelta|termina|empieza|prepara|enlaza|enlazar|"
    r"conecta|confirma|bloquea|ejecuta|clava|completa|domina|espera|ajusta|revisa|"
    r"elige|graba|repite|activa|saca|frena|abre|impon|aisla|comprueba|"
    r"hacia|desde|tras|antes|despues|entre|para|sobre|hasta|cuando|donde|como|"
    r"abajo|adelante|atras|neutro|puño|punos|patada|golpe|golpes|pared|muro|"
    r"bloqueo|castigo|castigos|agachado|levantarte|siguiente|recuperacion|entrada|"
    r"paso|pasos|veces|limpias|limpio|rival|ataque|ataques|guardia|distancia|"
    r"inicio|relleno|remate|final|ruta|clase|escenario|herramienta|presion|"
    r"control|trampa|ventaja|comunidad|guia|dano|medido|vivo|por|con|sin|del|los|las|una)\b",
    re.IGNORECASE,
)


def is_spanish(text: str) -> bool:
    if any(ch in text for ch in "¿¡ñÑáéíóúÁÉÍÓÚ"):
        return True
    if any(m in text for m in SPANISH_MARKERS):
        return True
    # Two or more unambiguous Spanish words, or a clear Spanish lead word
    hits = SPANISH_WORD_RE.findall(text)
    if len(hits) >= 2:
        return True
    if len(hits) == 1 and re.match(
        r"^(?:Lanzamiento|Recogida|Contraataque|Cancelaci|Desv|Gira|Marca|Avanza|Mant|Pulsa|Suelta|Desde|Tras|Clase|Paso|Castigo|Remate|Ruta|Control|Presi|Herramienta|Heat situacional)\b",
        text,
        re.IGNORECASE,
    ):
        return True
    return False


def protect_terms(text: str) -> tuple[str, list[str]]:
    tokens: list[str] = []

    def repl(m: re.Match[str]) -> str:
        idx = len(tokens)
        tokens.append(m.group(0))
        return f"TK{idx}X"

    return PROTECT_RE.sub(repl, text), tokens


def restore_terms(text: str, tokens: list[str]) -> str:
    out = text
    for idx, tok in enumerate(tokens):
        # Handle occasional spacing Google Translate inserts around tokens
        out = re.sub(rf"TK\s*{idx}\s*X", lambda _: tok, out, flags=re.IGNORECASE)
    return out


def google_translate(text: str, sl: str, tl: str) -> str:
    url = "https://translate.googleapis.com/translate_a/single?" + urllib.parse.urlencode(
        {"client": "gtx", "sl": sl, "tl": tl, "dt": "t", "q": text}
    )
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                data = json.loads(r.read().decode("utf-8"))
            return "".join(seg[0] for seg in data[0] if seg and seg[0])
        except Exception:
            if attempt == 3:
                raise
            time.sleep(0.5 * (attempt + 1))
    return text


def translate_batch(items: list[str], sl: str, tl: str) -> list[str]:
    protected: list[tuple[str, list[str]]] = [protect_terms(s) for s in items]
    joined = BATCH_SEP.join(p[0] for p in protected)
    raw = google_translate(joined, sl, tl)
    parts = [p.strip() for p in re.split(r"\n?={4,}\n?", raw)]
    if len(parts) == len(items):
        return [restore_terms(parts[i], protected[i][1]) for i in range(len(items))]

    # Fallback: split in half or translate individually on mismatch
    if len(items) == 1:
        return [restore_terms(raw.strip(), protected[0][1])]
    mid = len(items) // 2
    return translate_batch(items[:mid], sl, tl) + translate_batch(items[mid:], sl, tl)


def extract_session_strings_via_node() -> list[str]:
    js = r"""
import { CHARACTER_GUIDES } from './data/characters/index.ts';
import { buildRankedSessionsForCharacter, buildSessionFromCombo } from './data/sessions/builder.ts';
const out = new Set();
const add = (v) => { if (typeof v === 'string' && v.trim().length >= 2) out.add(v.trim()); };
for (const g of CHARACTER_GUIDES) {
  for (const s of buildRankedSessionsForCharacter(g)) {
    add(s.title); add(s.focusTag); add(s.briefing); add(s.winCondition); add(s.rankRangeLabel);
    for (const sc of s.scenarios) {
      add(sc.title); add(sc.objective); add(sc.coachTip);
      add(sc.dummySetup.action); add(sc.dummySetup.guard); add(sc.dummySetup.position);
    }
  }
  for (const c of g.combos.slice(0, 4)) {
    const plan = buildSessionFromCombo(g, c, 1);
    add(plan.title); add(plan.focusTag); add(plan.briefing); add(plan.winCondition);
    for (const sc of plan.scenarios) {
      add(sc.title); add(sc.objective); add(sc.coachTip);
      add(sc.dummySetup.action); add(sc.dummySetup.guard); add(sc.dummySetup.position);
    }
  }
}
process.stdout.write(JSON.stringify([...out]));
"""
    res = subprocess.run(
        ["node", "--import", "tsx", "--input-type=module", "-e", js],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    return json.loads(res.stdout)


def collect_all_strings() -> tuple[list[str], list[str]]:
    en_set: set[str] = set()
    es_set: set[str] = set()

    def add(v: object) -> None:
        if not isinstance(v, str):
            return
        s = v.strip()
        if len(s) < 2:
            return
        # Skip pure notations with no prose words
        if not re.search(r"[A-Za-zÁÉÍÓÚáéíóúñÑ]{3,}", s):
            return
        if is_spanish(s):
            es_set.add(s)
        else:
            en_set.add(s)

    for path in sorted(glob.glob(str(GUIDES_DIR / "*.json"))):
        with open(path, encoding="utf-8") as f:
            g = json.load(f)
        for k in ("archetype", "summary", "sidestepHint"):
            add(g.get(k))
        for k in ("strengths", "weaknesses", "heatTips", "gameplan"):
            for item in g.get(k) or []:
                add(item)
        for d in g.get("defensiveTips") or []:
            add(d.get("title"))
            add(d.get("description"))
        for d in (g.get("knowledgeChecks") or []) + (g.get("defensiveMoves") or []):
            add(d.get("description"))
        for m in g.get("keyMoves") or []:
            add(m.get("purpose"))
            add(m.get("tip"))
        for p in g.get("punishers") or []:
            add(p.get("notes"))
        for c in g.get("combos") or []:
            add(c.get("name"))
            add(c.get("damageNote"))
            add(c.get("whyUseIt"))
            for cm in c.get("commonMistakes") or []:
                add(cm)
            for seg in c.get("segments") or []:
                add(seg.get("label"))
                add(seg.get("tip"))
        for t in g.get("tutorial") or []:
            for k in ("title", "explanation", "whyItMatters", "practiceSetup", "commonMistake"):
                add(t.get(k))

    for s in extract_session_strings_via_node():
        add(s)

    return sorted(en_set), sorted(es_set)


def make_batches(strings: list[str]) -> list[list[str]]:
    batches: list[list[str]] = []
    cur: list[str] = []
    cur_len = 0
    for s in strings:
        if cur and (len(cur) >= MAX_BATCH_ITEMS or cur_len + len(s) + 10 > MAX_BATCH_CHARS):
            batches.append(cur)
            cur = []
            cur_len = 0
        cur.append(s)
        cur_len += len(s) + 10
    if cur:
        batches.append(cur)
    return batches


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)

    cache: dict[str, dict[str, str]] = {}
    if CACHE_PATH.exists():
        try:
            cache = json.loads(CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            cache = {}

    en_strings, es_strings = collect_all_strings()
    print(f"[translate-guides] Collected {len(en_strings)} EN strings + {len(es_strings)} ES strings", flush=True)

    for tl in TARGET_LANGS:
        lang_cache = cache.setdefault(tl, {})
        jobs: list[tuple[str, list[str]]] = []

        if tl != "en":
            missing_en = [s for s in en_strings if s not in lang_cache]
            for b in make_batches(missing_en):
                jobs.append(("en", b))
        if tl != "es":
            missing_es = [s for s in es_strings if s not in lang_cache]
            for b in make_batches(missing_es):
                jobs.append(("es", b))

        print(f"[translate-guides] {tl}: {len(jobs)} batches to translate ({len(lang_cache)} cached)", flush=True)
        done = 0

        def run_job(job: tuple[str, list[str]]) -> tuple[list[str], list[str]]:
            sl, batch = job
            return batch, translate_batch(batch, sl, tl)

        if jobs:
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
                for batch, translated in ex.map(run_job, jobs):
                    for src, dst in zip(batch, translated):
                        if dst and dst != src:
                            lang_cache[src] = dst
                        else:
                            lang_cache[src] = src
                    done += 1
                    if done % 25 == 0 or done == len(jobs):
                        print(f"[translate-guides] {tl}: {done}/{len(jobs)} batches done", flush=True)

            CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")

        # Write compact JSON pack for this locale (only entries that differ from source)
        pack = {k: v for k, v in lang_cache.items() if v and v != k}
        out_file = OUT_DIR / f"{tl}.json"
        out_file.write_text(json.dumps(pack, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"[translate-guides] Wrote {out_file.name}: {len(pack)} translated entries ({out_file.stat().st_size // 1024} KB)", flush=True)


if __name__ == "__main__":
    main()
