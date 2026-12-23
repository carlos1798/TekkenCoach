"""
TekkenCoach Real Community Data Sync (All 43 Tekken 8 Characters)
Sources:
  1. Official Latest-Patch Frame Data: https://tekkendocs.com/api/t8/<char>/framedata (43/43 fighters)
  2. Competitive Community Guides:     https://tekkendocs.com/t8/<char>/guide.data  (38/43 fighters)
  3. Wavu Wiki Community Combos/Strat: https://wavu.wiki/w/api.php (all characters)

Pass --guides-only to refresh guides and manifest without replacing frame data files.

Outputs:
  - data/generated/framedata/<char>.json   (Official latest-patch move tables)
  - data/generated/guides/<char>.json      (Verified CharacterGuide JSON with 0 invented stats)
  - data/generated/manifest.json           (Audit summary across all 43 fighters)
"""

import concurrent.futures
import html
import sys
import json
import os
import re
import time
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_FD = os.path.join(ROOT, "data", "generated", "framedata")
OUT_GUIDES = os.path.join(ROOT, "data", "generated", "guides")
CACHE_FD = os.path.join(ROOT, ".cache", "framedata")

ROSTER_META: List[Dict[str, Any]] = [
    {"id": "paul", "name": "Paul Phoenix", "wavu": "Paul", "archetype": "Explosive Punisher / 50-50 Wall Monster", "difficulty": "Beginner Friendly", "accentColor": "#dc2626"},
    {"id": "jin", "name": "Jin Kazama", "wavu": "Jin", "archetype": "Complete All-Rounder / Counter-Hit & Heat", "difficulty": "Intermediate", "accentColor": "#ef4444"},
    {"id": "kazuya", "name": "Kazuya Mishima", "wavu": "Kazuya", "archetype": "Mishima 50/50 Vortex / Electric Execution", "difficulty": "Execution Heavy", "accentColor": "#7c3aed"},
    {"id": "reina", "name": "Reina", "wavu": "Reina", "archetype": "High-Speed Mishima Rushdown / Sentai Stance", "difficulty": "Execution Heavy", "accentColor": "#a855f7"},
    {"id": "king", "name": "King", "wavu": "King", "archetype": "Grappler / Throws, Counter-Hit & Armor", "difficulty": "Intermediate", "accentColor": "#f59e0b"},
    {"id": "alisa", "name": "Alisa Bosconovitch", "wavu": "Alisa", "archetype": "Movement / Chainsaw Chip Pressure", "difficulty": "Beginner Friendly", "accentColor": "#ec4899"},
    {"id": "anna", "name": "Anna Williams", "wavu": "Anna", "archetype": "High-Risk 50/50 / Stance Mixup", "difficulty": "Intermediate", "accentColor": "#dc2626"},
    {"id": "armor-king", "name": "Armor King", "wavu": "Armor King", "archetype": "Mishima-Grappler Hybrid / Whiff Punish", "difficulty": "Intermediate", "accentColor": "#9ca3af"},
    {"id": "asuka", "name": "Asuka Kazama", "wavu": "Asuka", "archetype": "Defensive Keepout / Parries & Panic Moves", "difficulty": "Beginner Friendly", "accentColor": "#2563eb"},
    {"id": "azucena", "name": "Azucena", "wavu": "Azucena", "archetype": "Counter-Hit Rushdown / Libertador Stance", "difficulty": "Beginner Friendly", "accentColor": "#f59e0b"},
    {"id": "bob", "name": "Bob", "wavu": "Bob", "archetype": "Speed & Weight All-Rounder", "difficulty": "Beginner Friendly", "accentColor": "#eab308"},
    {"id": "bryan", "name": "Bryan Fury", "wavu": "Bryan", "archetype": "Counter-Hit Keepout / Wall Taunt Monster", "difficulty": "Execution Heavy", "accentColor": "#0ea5e9"},
    {"id": "claudio", "name": "Claudio Serafino", "wavu": "Claudio", "archetype": "Compact Toolkit / Starburst Pressure", "difficulty": "Beginner Friendly", "accentColor": "#38bdf8"},
    {"id": "clive", "name": "Clive Rosfield", "wavu": "Clive", "archetype": "Long-Range Sword Zoning / Eikon Heat", "difficulty": "Beginner Friendly", "accentColor": "#ef4444"},
    {"id": "devil-jin", "name": "Devil Jin", "wavu": "Devil Jin", "archetype": "Mishima Vortex / Evasive Panic & Heat", "difficulty": "Execution Heavy", "accentColor": "#991b1b"},
    {"id": "dragunov", "name": "Sergei Dragunov", "wavu": "Dragunov", "archetype": "Rushdown Pressure / Plus Frames & Throws", "difficulty": "Beginner Friendly", "accentColor": "#64748b"},
    {"id": "eddy", "name": "Eddy Gordo", "wavu": "Eddy", "archetype": "Capoeira Stance Mixup / Long-Range Keepout", "difficulty": "Beginner Friendly", "accentColor": "#16a34a"},
    {"id": "fahkumram", "name": "Fahkumram", "wavu": "Fahkumram", "archetype": "Muay Thai Range / Guard Break & Mixups", "difficulty": "Intermediate", "accentColor": "#b91c1c"},
    {"id": "feng", "name": "Feng Wei", "wavu": "Feng", "archetype": "Evasive Poking / Complete Close-Range Toolkit", "difficulty": "Intermediate", "accentColor": "#ca8a04"},
    {"id": "heihachi", "name": "Heihachi Mishima", "wavu": "Heihachi", "archetype": "Aggressive Mid-Heavy Mishima / Warrior Instinct", "difficulty": "Execution Heavy", "accentColor": "#d97706"},
    {"id": "hwoarang", "name": "Hwoarang", "wavu": "Hwoarang", "archetype": "Relentless Flamingo Rushdown / Plus Frames", "difficulty": "Execution Heavy", "accentColor": "#ea580c"},
    {"id": "jack-8", "name": "Jack-8", "wavu": "Jack-8", "archetype": "Long-Range Poking / Gamma Howl Stance", "difficulty": "Beginner Friendly", "accentColor": "#0284c7"},
    {"id": "jun", "name": "Jun Kazama", "wavu": "Jun", "archetype": "Defensive Keepout / High-Damage Punishment", "difficulty": "Beginner Friendly", "accentColor": "#e2e8f0"},
    {"id": "kuma", "name": "Kuma", "wavu": "Kuma", "archetype": "Bear Keepout / Explosive Heat Chip", "difficulty": "Beginner Friendly", "accentColor": "#92400e"},
    {"id": "kunimitsu", "name": "Kunimitsu", "wavu": "Kunimitsu", "archetype": "Ninja Space Control / Full-Screen Gap Closer", "difficulty": "Intermediate", "accentColor": "#f43f5e"},
    {"id": "lars", "name": "Lars Alexandersson", "wavu": "Lars", "archetype": "High-Speed Stance Rushdown / Wall Carry", "difficulty": "Beginner Friendly", "accentColor": "#dc2626"},
    {"id": "law", "name": "Marshall Law", "wavu": "Law", "archetype": "Fast Poking / DSS Pressure & Slide Mixup", "difficulty": "Intermediate", "accentColor": "#facc15"},
    {"id": "lee", "name": "Lee Chaolan", "wavu": "Lee", "archetype": "Counter-Hit Keepout / Precision Execution", "difficulty": "Execution Heavy", "accentColor": "#8b5cf6"},
    {"id": "leo", "name": "Leo", "wavu": "Leo", "archetype": "Balanced All-Rounder / KNK & BOK Stances", "difficulty": "Intermediate", "accentColor": "#0d9488"},
    {"id": "leroy", "name": "Leroy Smith", "wavu": "Leroy", "archetype": "Wing Chun Parries / Close-Range Poking", "difficulty": "Beginner Friendly", "accentColor": "#eab308"},
    {"id": "lidia", "name": "Lidia Sobieska", "wavu": "Lidia", "archetype": "Karate Stance Rushdown / Heaven & Earth Heat", "difficulty": "Intermediate", "accentColor": "#e11d48"},
    {"id": "lili", "name": "Lili", "wavu": "Lili", "archetype": "Best Sidestep / Long-Range Poking & Dew Glide", "difficulty": "Beginner Friendly", "accentColor": "#f472b6"},
    {"id": "miary-zo", "name": "Miary Zo", "wavu": "Miary Zo", "archetype": "Tekken 8 DLC Specialist / Dynamic Offense", "difficulty": "Intermediate", "accentColor": "#14b8a6"},
    {"id": "nina", "name": "Nina Williams", "wavu": "Nina", "archetype": "Relentless Rushdown / Strings & Chip Pressure", "difficulty": "Execution Heavy", "accentColor": "#c026d3"},
    {"id": "panda", "name": "Panda", "wavu": "Panda", "archetype": "Bear Keepout / Tricky Range & Unblockables", "difficulty": "Beginner Friendly", "accentColor": "#22c55e"},
    {"id": "raven", "name": "Raven", "wavu": "Raven", "archetype": "Clone Mixups / Backturn & Soulzone Pressure", "difficulty": "Intermediate", "accentColor": "#6366f1"},
    {"id": "roger-jr", "name": "Roger Jr.", "wavu": "Roger Jr.", "archetype": "Brawler Grappler / Tricky Movement & Mixups", "difficulty": "Intermediate", "accentColor": "#d97706"},
    {"id": "shaheen", "name": "Shaheen", "wavu": "Shaheen", "archetype": "Fundamental All-Rounder / Slide & Guard Break", "difficulty": "Beginner Friendly", "accentColor": "#10b981"},
    {"id": "steve", "name": "Steve Fox", "wavu": "Steve", "archetype": "Counter-Hit Boxing / Peakaboo & Flicker Stances", "difficulty": "Execution Heavy", "accentColor": "#2563eb"},
    {"id": "victor", "name": "Victor Chevalier", "wavu": "Victor", "archetype": "Weapon Space Control / Iai Stance & Chip", "difficulty": "Beginner Friendly", "accentColor": "#f59e0b"},
    {"id": "xiaoyu", "name": "Ling Xiaoyu", "wavu": "Xiaoyu", "archetype": "Evasive Stance Mixup / Art of Phoenix & Hypnotist", "difficulty": "Execution Heavy", "accentColor": "#f97316"},
    {"id": "yoshimitsu", "name": "Yoshimitsu", "wavu": "Yoshimitsu", "archetype": "Unorthodox Trickster / Flash Interrupt & Stances", "difficulty": "Execution Heavy", "accentColor": "#06b6d4"},
    {"id": "zafina", "name": "Zafina", "wavu": "Zafina", "archetype": "Evasive Stances / Scarecrow, Mantis & Tarantula", "difficulty": "Intermediate", "accentColor": "#9333ea"},
]

TAG_TO_PROPERTY = {
    "he": "Heat Engager",
    "hs": "Heat Smash",
    "trn": "Tornado",
    "hom": "Homing",
    "pc": "Power Crush",
    "chp": "Chip Damage",
    "js": "Low Crush",
    "cs": "High Crush",
    "fbr": "Floor Break",
    "spk": "Spike",
}


def http_get(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "TekkenCoach/2.0 (+local-practice-sync)"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def decode_rr_data(raw_text: str) -> Any:
    arr = json.loads(raw_text)
    memo: Dict[int, Any] = {}

    def resolve(val: Any) -> Any:
        if isinstance(val, int):
            if val < 0:
                return None
            if val in memo:
                return memo[val]
            return resolve_item(arr[val], val)
        return resolve_item(val, None)

    def resolve_item(item: Any, idx: Optional[int] = None) -> Any:
        if isinstance(item, dict):
            out: Dict[str, Any] = {}
            if idx is not None:
                memo[idx] = out
            for k, v in item.items():
                if k.startswith("_"):
                    out[arr[int(k[1:])]] = resolve(v)
                else:
                    out[k] = resolve(v)
            return out
        if isinstance(item, list):
            if len(item) == 2 and item[0] == "D":
                return item[1]
            out_list: List[Any] = []
            if idx is not None:
                memo[idx] = out_list
            for v in item:
                out_list.append(resolve(v))
            return out_list
        return item

    return resolve(0)


def parse_total_damage(damage_text: str) -> Optional[int]:
    if not damage_text or not damage_text.strip():
        return None
    primary = damage_text.split("/")[0]
    nums = re.findall(r"\d+", primary)
    if not nums:
        return None
    total = sum(int(n) for n in nums)
    return total if total > 0 else None


def clean_prose(text: str, max_len: int = 260) -> str:
    s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", lambda m: f"{m.group(1)} ({m.group(2)})", text or "")
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) <= max_len:
        return s
    cut = s[:max_len]
    # Trim cleanly at last sentence or word boundary
    last_dot = cut.rfind(". ")
    if last_dot > max_len * 0.55:
        return cut[: last_dot + 1]
    last_sp = cut.rfind(" ")
    return (cut[:last_sp] if last_sp > 40 else cut).rstrip(",;:") + "…"


def clean_notation(cmd: str) -> str:
    """Normalize one command without discarding hit conditions or stance inputs."""
    s = re.sub(r"([du])/([fb])", r"\1\2", cmd.strip(), flags=re.I)
    s = re.sub(r"\s*\(T!\)", " T!", s, flags=re.I)
    s = re.sub(r"\s*\((?!low parry)[a-z][^)]*\)\s*$", "", s, flags=re.I)
    s = re.split(r"\s+or\s+", s, flags=re.I)[0]
    s = re.sub(r"\bbacksway\s+up\s+cancel\b", "~b~u", s, flags=re.I)
    s = re.sub(r"\bbacksway\s+deep\s+dive\b", "~b~df DPD", s, flags=re.I)
    s = re.sub(r"^backsway(?=\s+[1-4])", "SWA", s, flags=re.I)
    s = re.sub(r"\bbacksway(?=\s+[1-4])", "~b SWA", s, flags=re.I)
    s = re.sub(r"\bbacksway\b", "~b", s, flags=re.I)
    s = re.sub(r"\bdeep\s+dive\b", "DPD", s, flags=re.I)
    s = re.sub(r"\bcrouch\s+dash\b", "CD", s, flags=re.I)
    s = re.sub(r"\b(DPD|SWA|CD)\s+(?=[1-4])", lambda m: m[1].upper() + ".", s, flags=re.I)
    s = re.sub(r"\s*\+\s*", "+", s)
    s = re.sub(r"\b(qcf|qcb|hcf|hcb|fff|ff|wr|i?ws|fc|df|db|uf|ub|f|b|d|u)[.+]?(?=[1-4])",
               lambda m: m[1].lower() + "+", s, flags=re.I)
    s = re.sub(r"\b(qcf|qcb|i?ws|wr|ff)\s+(?=[1-4])", lambda m: m[1].lower() + "+", s, flags=re.I)
    s = re.sub(r"\b(?:wr|fff)\+", "f,f,f+", s, flags=re.I)
    s = re.sub(r"\bff\+", "f,f+", s, flags=re.I)
    s = re.sub(r"\s+~", "~", s)
    return re.sub(r"\s+", " ", s).strip()


# One playable command: optional hit condition and stance, then strings of buttons.
# Keep in step with firstAttackNotation() in data/sessions/builder.ts.
_DIR = r"(?:qc[fb]|hc[fb]|i?ws|fc|wr|ss[lr]?|cd|[ud]?[fb]|[udn])"
_HIT = r"[1-4](?:\+?[1-4])*\*?"
_ATOM = rf"(?:{_DIR}(?:\s*[,+~:.]\s*|\s+|(?=[1-4])))*{_HIT}"
_COMMAND = re.compile(
    rf"(?:CH\s+)?(?:P?E?WGF\b|(?:(?!on\b|or\b)[a-z]{{2,3}}[ .+]?|H\.)?{_ATOM}"
    rf"(?:\s*[,~:]\s*{_ATOM})*(?:[~,]{_DIR}\b)?)",
    re.I,
)
# What may follow a command: nothing, punctuation, another input or a note about it.
_AFTER_COMMAND = re.compile(r"\s*(?:$|[,.;(\"-]|(?:on|into|in|or|then)\b|[A-Z]{2,4}\b|(?i:[fbdu]{1,2}\b|bt\b)|[1-4])")


def attack_options(raw: str) -> List[str]:
    """Playable commands of a community cell such as 'EWGF | 2~1'. Empty when the cell is only prose."""
    options = []
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", raw or "")
    for option in text.split("|"):
        option = option.strip(" \"'")
        match = _COMMAND.match(option)
        if not match or not _AFTER_COMMAND.match(option[match.end():]):
            continue
        # "112" is shorthand for the string 1,1,2
        command = re.sub(r"(?<![\w+])[1-4]{2,}(?!\w)", lambda m: ",".join(m[0]), match[0])
        command = re.sub(r"\s*,\s*", ",", clean_notation(command))
        options.append(re.sub(r"^(?:bt|fc|ch)\b", lambda m: m[0].upper(), command, flags=re.I))
    return options


def first_attack(raw: str, taken: Any = ()) -> str:
    return next((option for option in attack_options(raw) if option not in taken), "")


def damage_label(row: Dict[str, Any]) -> str:
    """Damage as shown to the player, or nothing when no source confirms it."""
    text = row.get("damageText") or ""
    return text if row.get("damage") and re.search(r"\d", text) else ""


def frames_and_damage(pun: Dict[str, Any]) -> str:
    dmg = damage_label(pun)
    return f"(i{pun['frames']}, {dmg} dmg)" if dmg else f"(i{pun['frames']})"


def norm_lookup_key(cmd: str) -> str:
    s = clean_notation(cmd).lower()
    s = re.sub(r"\s+", "", s)
    s = s.replace("ff+", "f,f+").replace("fff+", "f,f,f+").replace("wr+", "f,f,f+")
    s = s.replace("ws+", "ws").replace("fc+", "fc")
    s = s.replace("+", "")
    return s


def map_properties(tags: List[str], on_block: str, on_hit: str, counter_hit: str) -> List[str]:
    props: List[str] = []
    seen = set()

    def add(p: str):
        if p not in seen:
            seen.add(p)
            props.append(p)

    for t in tags:
        m = TAG_TO_PROPERTY.get(t.lower())
        if m:
            add(m)
    m_blk = re.match(r"^[+-]?\d+", on_block.strip())
    if m_blk:
        blk = int(m_blk.group(0))
        if blk >= 1:
            add("Plus on Block")
        if blk >= -9:
            add("Safe")
    if re.search(r"\+\d+a\b|launch", on_hit, re.I):
        add("Launcher")
    if re.search(r"\+\d+a\b|launch", counter_hit, re.I):
        add("Counter Hit Launcher")
    return props


def fetch_framedata_pack(cid: str) -> Dict[str, Any]:
    raw = json.loads(http_get(f"https://tekkendocs.com/api/t8/{urllib.parse.quote(cid)}/framedata"))
    rows = []
    for idx, m in enumerate(raw.get("framesNormal") or []):
        cmd = (m.get("command") or "").strip()
        if not cmd:
            continue
        dmg_text = (m.get("damage") or "").strip()
        tags = list((m.get("tags") or {}).keys())
        rows.append({
            "id": m.get("id") or f"{cid}-{idx}",
            "command": cmd,
            "name": (m.get("name") or "").strip(),
            "hitLevel": (m.get("hitLevel") or "").strip() or "-",
            "damageText": dmg_text or "-",
            "totalDamage": parse_total_damage(dmg_text),
            "startup": (m.get("startup") or "").strip() or "-",
            "onBlock": (m.get("block") or "").strip() or "-",
            "onHit": (m.get("hit") or "").strip() or "-",
            "counterHit": (m.get("counterHit") or "").strip(),
            "tags": tags,
            "notes": (m.get("notes") or "").strip(),
        })
    return {
        "characterId": cid,
        "game": raw.get("game") or "T8",
        "source": "tekkendocs.com",
        "sourceUrl": f"https://tekkendocs.com/t8/{cid}",
        "syncedAt": int(time.time() * 1000),
        "moveCount": len(rows),
        "moves": rows,
    }


def fetch_tekkendocs_guide(cid: str) -> Optional[Dict[str, Any]]:
    try:
        raw = http_get(f"https://tekkendocs.com/t8/{urllib.parse.quote(cid)}/guide.data")
        dec = decode_rr_data(raw)
        gd = dec.get("routes/_mainLayout.t8_.$character.guide.($authorSlug)", {}).get("data", {}).get("guideData")
        if isinstance(gd, dict) and (gd.get("keyMoves") or gd.get("combos") or gd.get("standingPunishers")):
            return gd
    except Exception:
        pass
    return None


def fetch_wavu_page(page: str) -> str:
    try:
        u = f"https://wavu.wiki/w/api.php?action=parse&page={urllib.parse.quote(page)}&prop=wikitext&format=json"
        d = json.loads(http_get(u, timeout=10))
        return d.get("parse", {}).get("wikitext", {}).get("*", "") or ""
    except Exception:
        return ""


def parse_wavu_combos(wikitext: str) -> List[Dict[str, Any]]:
    """Read Combolist launch headings and their follow-ups, never template examples."""
    combos = []
    section = category = ""
    starters: List[str] = []
    previous_heading = False
    for line in re.sub(r"<!--.*?-->", "", wikitext, flags=re.S).splitlines():
        line = line.strip()
        if line.startswith("=="):
            section = line.strip("= ")
            title = section.lower()
            category = ("optimal" if title.startswith("bread") or title == "staples"
                        else "mini" if title == "mini-combos" else "wall" if title == "wall" else "")
            starters = []
            previous_heading = False
            continue
        if not category or not line.startswith((";", ":")):
            continue
        body = re.sub(r"^\s*\[[+\d; ]+\]\s*", "", line[1:].strip())
        body = re.sub(r"\[\[(?:[^]|]*\|)?([^]]+)\]\]", r"\1", body)
        if line.startswith(";"):
            if not previous_heading:
                starters = []
            previous_heading = True
            examples = re.search(r"\(e\.g\.?\s+([^)]*)\)", body, flags=re.I)
            if examples:
                starters.extend(re.split(r",\s+(?:or )?|\s+or\s+", examples[1]))
            elif body.lower().endswith("launch example") or category == "wall":
                starters.append("")
            elif "<" not in body and "(" not in body:
                starters.append(body)
            continue
        previous_heading = False
        # Conditions in footnotes (size, trades, axis, resources) cannot be
        # dropped without changing the route. Skip them unless purely editorial.
        body = re.sub(r'<ref name="(?:HBS|b\+1:1\+2)"\s*(?:/>|>.*?</ref>)', "", body)
        if "<" in body or "(heat)" in body or "here" in body:
            continue
        for starter in starters:
            if body.startswith("T!") and starter:
                st, parts = split_td_combo_string("", starter + " " + body, category)
            else:
                st, parts = split_td_combo_string(starter, body, category)
            if len(parts) >= 2:
                combos.append({"section": section, "category": category, "starter": st, "parts": parts})
    return combos


def parse_wavu_keymoves(wikitext: str) -> List[str]:
    if not wikitext:
        return []
    found: List[str] = []
    for m in re.finditer(r"\{\{KeyMove\|([^|}]+)", wikitext):
        cmd = m.group(1).strip()
        if cmd and cmd not in found:
            found.append(cmd)
    return found


# Curated from https://wavu.wiki/t/Paul_combos (Bread n' butter, Staples,
# Notes and Heat) and https://tekkendocs.com/t8/paul/guide (Romanjelly, 3.02.02).
# Wavu's Notes warn that the df+1~b~df WS route is character/timing dependent.
# Keep it separate from the consistent qcf+1 pickup and out of ranked drills.
PAUL_TIPS = {
    "df+2": "Empieza cerca, de frente y con el rival de pie. Si está agachado, df+2 no lo lanza en golpe normal.",
    "3,2": "Pulsa 3 y luego 2 en neutro. No mantengas atrás en esta serie.",
    "qcb+1+2": "Gira d, db, b y pulsa ambos puños a la vez. Prepara la recogida con qcf+1.",
    "3,2~b": "Pulsa 3 y luego 2. Mantén atrás (~b) al dar el 2 para entrar en Backsway.",
    "3,2~b~df": "Mantén atrás al pulsar el 2 de 3,2. Durante Backsway pasa a abajo-adelante (df) y mantenlo para entrar en Deep Dive.",
    "3,2~b~u": "Mantén atrás al pulsar el 2 y toca arriba para cancelar Backsway. Vuelve a neutro antes del giro.",
    "SWA.1+2 T!": "Desde Backsway pulsa 1 y 2 a la vez. El rival gira en el aire (Tornado, T!).",
    "SWA.2": "Pulsa 2 desde Backsway mientras el rival sigue en la pared. No repitas el giro.",
    "DPD.2,1 T!": "Desde Deep Dive mantén df y pulsa 2 y luego 1. Comprueba que el rival gira (Tornado).",
    "DPD.1": "Tras el Tornado entra de nuevo en Deep Dive con df+3+4. Mantén df y pulsa 1 para relanzar al rival.",
    "f,f,f+2": "Pulsa adelante tres veces. Mantén la tercera y pulsa 2 para atrapar al rival en el aire.",
    "ws+2": "Bloquea un bajo de -15 o peor, suelta abajo y pulsa 2 al levantarte.",
    "f,f+4": "Pulsa adelante dos veces y añade 4 en la segunda. Terminas agachado.",
    "ws+3": "Tras f,f+4 vuelve a neutro y pulsa 3 mientras Paul se levanta.",
    "b+3": "Castiga de cerca con atrás y 3 a la vez. Prepara el primer 3,2 en neutro.",
    "4": "Suelta la diagonal del lanzamiento y pulsa 4 en neutro.",
    "df+4": "Marca abajo-adelante y pulsa 4. Mantén el eje para que alcance al rival.",
    "qcf+1": "Al terminar la recuperación del lanzamiento, gira d, df, f y pulsa 1 con adelante. El giro no se puede anticipar entero.",
    "df+1~b": "Pulsa df+1 y mantén atrás para entrar en Backsway.",
    "df": "Desde Backsway toca abajo-adelante para pasar a Deep Dive y suéltalo para levantarte.",
    "ws+1,2~b~df": "Al levantarte pulsa 1,2. Mantén atrás en el 2 y vuelve a df durante Backsway para entrar en Deep Dive.",
    "CH qcb+4": "Activa contraataque. Gira d, db, b y pulsa 4 al llegar atrás. Solo lanza en CH.",
    "2": "Da un puñetazo derecho en neutro y prepara el avance.",
    "dash": "Avanza con f,f y suelta la dirección antes del siguiente ataque.",
    "microdash": "Haz un avance muy corto con f,f y empieza enseguida el giro de Deathfist.",
    "qcf+2": "Gira d, df, f y pulsa 2 al llegar adelante para hacer Deathfist.",
    "2+3": "Con Heat disponible pulsa 2+3 para Heat Burst.",
    "H.qcf+2~f": "En Heat haz d, df, f+2 y mantén adelante para gastar Heat Dash.",
    "df (Low Parry)": "Desvía el bajo con df justo antes del impacto. Ya has gastado el Tornado.",
    "DPD.2,1": "Mantén df en Deep Dive y pulsa 2,1 para cerrar la ruta tras el desvío.",
    "d+1+2": "Tras el 3,2 en pared pulsa abajo y los dos puños a la vez.",
}


def paul_routes():
    easy = "3,2~b SWA.1+2 T! DPD.1 wr2"
    dive = "3,2~b~df DPD.2,1 T! DPD.1 wr2"
    pickup = "qcf+1 df+4 2 dash " + dive
    cancel = "df+2 qcf+1 df+4 df+1~b df ws1,2~b~df DPD.2,1 T! DPD.1"
    for slug, starter in [("df2", "df+2 3,2"), ("b3", "b+3 3,2"), ("ws2", "ws2 3,2"),
                          ("ff4", "ff+4 ws3"), ("kick", "df+2 4 df+4")]:
        yield slug, "beginner", "Beginner", starter + " " + easy, "Backsway sin cancelar", (
            "Mantén atrás en el 2 del último 3,2. Pulsa 1+2 en Backsway. Tras el giro usa df+3+4, mantén df y pulsa 1. Termina con f,f,f+2.")
    yield "dive", "optimal", "Intermediate", "df+2 4 df+4 " + dive, "Deep Dive", (
        "Pasa de atrás a df durante Backsway y mantén df para 2,1. Tras el Tornado entra de nuevo con df+3+4 para el 1.")
    yield "deathfist", "optimal", "Advanced", "df+2 3,2 " + easy.replace("wr2", "microdash qcf+2"), "Deathfist", (
        "Tras DPD.1 haz un miniavance con f,f y gira d, df, f+2 para que Deathfist conecte de cerca.")
    yield "pickup", "optimal", "Advanced", "df+2 " + pickup, "Recogida con qcf+1", (
        "Practica primero df+2 y qcf+1. Después del 2 en neutro avanza con f,f antes de 3,2.")
    yield "sway-pickup", "optimal", "Advanced", "qcb+1+2 " + pickup, "Lanzamiento desde Backsway", (
        "Gira hacia atrás con ambos puños y recoge con qcf+1. Tras df+4 y 2 avanza para enlazar 3,2.")
    yield "ch", "optimal", "Advanced", "CH qcb+4 " + pickup, "Contraataque", (
        "Activa CH para lanzar con qcb+4. Enlaza qcf+1 al terminar la recuperación.")
    yield "parry", "optimal", "Advanced", "Low Parry qcf+1 df+4 2 dash 3,2~b~df DPD.2,1", "Desvío de bajo", (
        "Desvía un bajo con df y recoge con qcf+1. El desvío ya consume el Tornado.")
    yield "cancel", "optimal", "Advanced", cancel + " wr2", "Cancelación situacional", (
        "Puede fallar según el rival y el momento de qcf+1. Tras df+1 mantén atrás, toca df y suelta para ws+1,2. Repite atrás y df para DPD.2,1.")
    yield "heat", "optimal", "Advanced", cancel + " 2+3 H.qcf+2~f qcf+2", "Heat situacional", (
        "La recogida con df+1 depende del rival y del momento de qcf+1. Usa Heat Burst tras DPD.1 y mantén adelante en el primer Deathfist.")
    yield "wall-swa", "wall", "Beginner", "3,2 backsway 2", "Pared con Backsway", (
        "Empieza con el rival pegado a la pared. Mantén atrás en el 2 de 3,2 y pulsa 2 desde Backsway.")
    yield "wall-shoulder", "wall", "Beginner", "3,2 d+1+2", "Pared con hombro", (
        "Tras el impacto en la pared pulsa 3,2 sin mantener atrás y termina con d+1+2.")
    yield "wall-cancel", "wall", "Advanced", "3,2 backsway up cancel qcf2", "Deathfist en pared", (
        "Requiere suficiente altura en pared y varía según el rival. Mantén atrás en el 2, toca arriba para cancelar y gira d, df, f+2.")


def build_combo_segments(parts: List[str], category: str, cid: str = "") -> List[Dict[str, str]]:
    segs = []
    n = len(parts)
    for i, raw in enumerate(parts):
        tok = raw
        is_tornado = "t!" in raw.lower() or "tornado" in raw.lower()
        if i == 0 and category != "wall":
            role, label, tip = "launcher", "Starter", "Inicia el combo limpio tras confirmar el impacto."
        elif is_tornado:
            role, label, tip = "tornado", "Tornado (T!)", "Aplica Tornado (T!) para extender el juggle."
        elif category == "wall":
            role, label, tip = "wall", f"Wall {i + 1}", "Mantén el ritmo del muro antes de que caiga el rival."
        elif i == n - 1:
            role, label, tip = "ender", "Ender", "Remate final para daño o carry a pared."
        else:
            role, label, tip = "filler", f"Step {i + 1}", "Conecta el relleno sin aporrear para respetar el timing."
        if cid == "paul":
            tip = PAUL_TIPS.get(tok, tip)
        segs.append({"label": label, "notation": tok, "role": role, "tip": tip})
    return segs


# Stance names can precede a button or a direction. A whitelist prevents English
# from becoming a drill when a community page includes a note or placeholder.
STANCES = set("""
    ALB AOP BAD BAL BAO BDS BOK BT CD CJM DBT DCK DEN DES DPD DSS EXD FC FLK FLY
    FUJ GAR GEN GMC GMH HAM HBS HMS HRS HRM HSP HYP IAI IZU JGR JGS KIN KNK LFS
    KAT SET LIB LNH LS MCR MIA MNT MOR NSS NWG PAB PGN PHX PRF RAI RFF RFS RLX ROC ROL
    ROLL SCR SEN SIT SNK SBT SS STB STC SWA SZN TOM TRT UNS WLF WRA ZEN
""".split())
MOVEMENT = {"dash", "microdash", "shortdash", "deepdash", "ss", "ssl", "ssr", "mssl",
            "delay", "f", "b", "u", "d", "df", "db", "uf", "ub", "n", "cc"}
ATTACK = re.compile(r"(?:[a-z][a-z.]*\.)?(?:[fbdun,+~.*:1-4]|i?ws|qc[fb]|ss|fc)+$", re.I)


def split_td_combo_string(starter: str, combo_str: str, category: str) -> Tuple[str, List[str]]:
    """Read notation before splitting. A comma in 3,2 is not a route boundary."""
    primary = re.split(r"\||\s+/\s+|\s+or\s+", starter, flags=re.I)[0].strip()
    if primary and category != "wall":
        st, opening = split_td_combo_string("", primary, "starter")
        if not opening:
            return "", []
    else:
        st, opening = "", []

    s = html.unescape(combo_str).strip().replace('"', "")
    s = re.split(r"\||\s+or\s+|\s+/\s+|,\s*however\b|\.If\b", s, flags=re.I)[0]
    s = re.sub(r"\b(?:for wallcarry|on the ground)\s*$", "", s, flags=re.I)
    s = re.sub(r"\((?:dash|dash, SSL|delay)\)", lambda m: m[0][1:-1], s, flags=re.I)
    s = re.sub(r"\(ZEN\)", " ZEN.", s, flags=re.I)
    s = re.sub(r"\s*\([^()]*[a-z]{3,}[^()]*\)\s*$", "", s, flags=re.I)
    s = re.sub(r"\b(?:forward dash|dash in|dash up|ff\b(?!\+))", "dash", s, flags=re.I)
    s = re.sub(r"\b(micro|short|deep)[ -]+dash\b", r"\1dash", s, flags=re.I)
    s = re.sub(r"\bside step\b", "ss", s, flags=re.I)
    s = re.sub(r"\b(?:heat burst|HB)\b", "2+3", s, flags=re.I)
    s = re.sub(r"\blow\s*parry\b", "LP", s, flags=re.I)
    s = re.sub(r"\bDUx2\b", "DU DU", s, flags=re.I)
    s = re.sub(r"\bDU\b", "f,n,d,df+2", s, flags=re.I)
    s = re.sub(r"\b(?:hold b to cancel stance|cancel stance holding b)\b", "~b", s, flags=re.I)
    s = re.sub(r"\bhold f\b", "~f", s, flags=re.I)
    s = re.sub(r",?\s*DF\(hold\)\s*>?\s*3\b", "~df~3", s, flags=re.I)
    s = re.sub(r"\bjab\b", "1", s, flags=re.I)
    s = re.sub(r"~b~df\s+(?=2,1)", "~b~df DPD.", s, flags=re.I)
    s = re.sub(r"(?<!\S)\(([a-z.]*\+?[1-4][+1-4,]*)\)(?=\s|$)", r"\1", s, flags=re.I)
    s = re.sub(r"\b(f|b|u|d|df|db|uf|ub|fc)\s+(?=[1-4])", r"\1+", s, flags=re.I)
    s = re.sub(r"\b(CH)[.]", "CH ", s, flags=re.I)
    s = re.sub(r"(?<![a-z])(?:tornado|T!|SAT!|B!)", lambda m: " " + ("T!" if m[0].lower() == "tornado" else m[0].upper()), s, flags=re.I)
    s = re.sub(r"\s*(?:->|[>▶→]|\s+-\s+)\s*", " ", s)
    s = re.sub(r"~\s*(?=DEN|SEN)", " ", s, flags=re.I)
    s = re.sub(r"(?<=\d)\.(?=\d)", ",", s)
    s = re.sub(r"(?<=\d)(df|db|[fbud])\b", r"~\1", s, flags=re.I)
    s = re.sub(r"(?<=\d),?-([bf])\b", r"~\1", s, flags=re.I)
    s = re.sub(r"\b(?:bf)(?=\+?\d)", "b,f", s, flags=re.I)
    s = re.sub(r"\bRS\.1\+21\+2", "ROC.1+2,1+2", s)
    s = s.replace("RS.", "ROC.")
    s = clean_notation(s)
    if "LP" not in s:
        s = re.sub(r"DPD\.2,1(?! T!)", "DPD.2,1 T!", s)
    s = re.sub(r"~(DF|DB|UF|UB|[FBUD])\b", lambda m: m[0].lower(), s)
    s = re.sub(r"(?<=\d)(?=\d)", ",", s)
    s = re.sub(r"(?<=\d)~b(?= ws\+)", "~b df", s)
    s = re.sub(r"(?<=\d)~b(?= DPD\.)", "~b~df", s)
    s = re.sub(r"\b([fbdun]),", lambda m: m[0].lower(), s, flags=re.I)
    s = re.sub(r"\b(ss)(?=\d)", "SS.", s, flags=re.I)
    s = re.sub(r"\b([A-Za-z]{2,})[. ]?(?=[1-4]|[udfb]+\+)",
               lambda m: m[1].upper() + "." if m[1].upper() in STANCES else m[0], s)
    parts: List[str] = []
    ch = False
    for raw in s.split():
        tok = raw.strip(",.")
        if not tok:
            continue
        if tok.upper() == "CH":
            ch = True
            continue
        if tok in ("T!", "B!", "SAT!"):
            if not parts or not re.search(r"\d|WGF", parts[-1]):
                return "", []
            if not parts[-1].endswith(tok):
                parts[-1] += " " + tok
            continue
        if tok.startswith("~") and parts:
            parts[-1] += tok
            continue
        if tok == "LP":
            tok = "df (Low Parry)"
        elif tok.upper() in ("EWGF", "PEWGF", "WGF", "TJU"):
            tok = tok.upper()
        elif tok.lower() in MOVEMENT:
            tok = tok.lower()
        elif tok.upper() in STANCES or tok.upper() == "H":
            parts.append(tok.upper())
            continue
        else:
            token = tok.replace("(", "").replace(")", "")
            if not ATTACK.fullmatch(token) or not re.search(r"[1-4]", token):
                return "", []
            if "." in token and token.split(".")[0].upper() not in STANCES | {"H", "HFC"}:
                return "", []
        if parts and parts[-1] in STANCES | {"H"}:
            tok = parts.pop() + "." + tok
        parts.append(("CH " if ch else "") + tok)
        ch = False
    if not parts or ch or parts[-1] in STANCES | {"H"}:
        return "", []

    if opening:
        # Some authors repeat the launch, others start directly at the pickup.
        first = re.sub(r"^CH | (T|B)!$", "", parts[0])
        if norm_lookup_key(first) == norm_lookup_key(opening[0].removeprefix("CH ")):
            if st.startswith("CH ") and not parts[0].startswith("CH "):
                parts[0] = "CH " + parts[0]
        else:
            parts = opening + parts
    return st or parts[0], parts


def combo_difficulty(parts: List[str], proposed: str) -> str:
    route = " ".join(parts)
    if re.search(r"~b~u|~b (?:df )?i?ws|~b~df i?ws|pewgf|tju|iws|microdash|dss[ .~-]*cancel|:\d", route, re.I):
        return "Advanced"
    if any(re.match(r"qcf\+1(?![+,])", part, re.I) for part in parts[1:]):
        return "Advanced"
    if proposed == "Beginner" and (len(parts) > 7 or re.search(
            r"~b~df|~b df|dss|ewgf|f,n,d,df|shortdash|deepdash|~ss|~ws|~db|~u|~f\+|~df|\b(?:ssl|ssr|cc)\b", route, re.I)):
        return "Intermediate"
    return proposed


def lookup_move(fd_lookup: Dict[str, Dict[str, Any]], cmd: str) -> Optional[Dict[str, Any]]:
    k = norm_lookup_key(cmd)
    if k in fd_lookup:
        return fd_lookup[k]
    # Try first variant before '/' or ','
    base = cmd.split("|")[0].split("/")[0].strip()
    k2 = norm_lookup_key(base)
    if k2 in fd_lookup:
        return fd_lookup[k2]
    return None


def lookup_punisher(fd_lookup: Dict[str, Dict[str, Any]], command: str, raw: str, stance: str, frames: int) -> Optional[Dict[str, Any]]:
    """Official row for a punisher the guides spell unlike the frame data ('FC d+1' vs 'FC.d+1')."""
    dotless = {k.replace(".", ""): row for k, row in reversed(list(fd_lookup.items()))}
    names = [command, *re.findall(r"\]\(([^)]*)\)", raw)]  # A Markdown link also names the move
    if re.fullmatch(r"P?EWGF", command, re.I):
        names = ["f,n,d,df:2"]
    keys = [norm_lookup_key(name).replace(".", "") for name in names if name]
    for key in keys:
        if key in dotless:
            return dotless[key]
    # The crouch jab is listed without its stance. Its speed tells it from a standing d+1.
    if stance == "crouching" and keys and keys[0].startswith("fc"):
        row = dotless.get(keys[0][2:])
        if row and re.match(rf"i{frames}(?!\d)", row["startup"]):
            return row
    return None


def normalize_guide(guide: Dict[str, Any], pack: Dict[str, Any]) -> Dict[str, Any]:
    """Applies the notation and damage rules to a guide already on disk (--normalize, no network)."""
    fd_lookup: Dict[str, Dict[str, Any]] = {}
    for row in pack["moves"]:
        fd_lookup.setdefault(norm_lookup_key(row["command"]), row)

    punishers = []
    for pun in guide["punishers"]:
        if pun["verifiedSource"] is None:
            raw = pun["notation"]
            pun["notation"] = first_attack(raw, [p["notation"] for p in punishers if p["stance"] == pun["stance"]])
            if not pun["notation"]:
                continue
            real = lookup_punisher(fd_lookup, pun["notation"], raw, pun["stance"], pun["frames"])
            if pun["name"] == raw:
                pun["name"] = pun["notation"]
            if real and real["totalDamage"]:
                notes = pun.pop("notes")
                pun.pop("verifiedSource")
                pun.update({
                    "name": real["name"] or pun["notation"], "damage": real["totalDamage"],
                    "damageText": real["damageText"], "onHit": real["onHit"],
                    "notes": notes, "verifiedSource": "tekkendocs",
                })
        punishers.append(pun)
    guide["punishers"] = punishers

    traps = [{"starter": first_attack(t["starter"]), "trap": first_attack(t["trap"])}
             for t in guide.get("frameTraps") or []]
    guide["frameTraps"] = [t for t in traps if t["starter"] and t["trap"]]

    for step in guide["tutorial"]:
        pun = next((p for p in punishers if p["notation"] == step["notation"]), None)
        if pun and ", - dmg)" in step["explanation"]:
            step["explanation"] = re.sub(r"\(i\d+, - dmg\)", frames_and_damage(pun), step["explanation"])
            if pun["damage"]:
                step["expectedDamage"] = pun["damage"]
    return guide


def matchup_fields(guide: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    fields: Dict[str, Any] = {}
    for field in ("defensiveTips", "knowledgeChecks", "defensiveMoves"):
        key = "title" if field == "defensiveTips" else "command"
        entries = []
        for item in (guide or {}).get(field) or []:
            if not isinstance(item, dict):
                continue
            raw = (item.get(key) or "").strip()
            label = clean_prose(raw) if key == "title" else clean_notation(raw)
            description = clean_prose(item.get("description") or "", 2000)
            if label and description:
                entries.append({key: label, "description": description})
        fields[field] = entries

    # Some guides recommend different sides for specific moves or stances.
    directions = []
    for tip in fields["defensiveTips"]:
        for match in re.finditer(r"\b(?:ss([rl])|(?:side\s*)?step\s+(right|left))\b",
                                 f"{tip['title']} {tip['description']}", re.I):
            direction = "SS" + (match[1] or match[2])[0].upper()
            if direction not in directions:
                directions.append(direction)
    if directions:
        fields["sidestepHint"] = " / ".join(directions)
    return fields


def auto_pick_punishers(pack: Dict[str, Any]) -> List[Dict[str, Any]]:
    clean = [
        m for m in pack["moves"]
        if m["totalDamage"] and m["startup"].startswith("i")
        # Skip throws, charged attacks, stance-only attacks and long strings.
        and re.fullmatch(r"(?:ws\+?|[ud]?[fb]\+|[ud]\+)?[1-4](?:\+[1-4])?(?:,[1-4])?", m["command"], re.I)
        and re.fullmatch(r"[mh](?:,\s*[mh])?", m["hitLevel"], re.I)
        and m["command"] != "2+3"
    ]
    out: List[Dict[str, Any]] = []

    def pick(stance: str, lo: int, hi: int, prefer_launch: bool = False):
        cands = []
        for m in clean:
            is_ws = bool(re.match(r"^ws", m["command"], re.I))
            if (stance == "crouching") != is_ws:
                continue
            sm = re.match(r"^i(\d+)", m["startup"], re.I)
            if not sm:
                continue
            f = int(sm.group(1))
            if lo <= f <= hi:
                cands.append((f, m))
        if not cands:
            return
        cands.sort(
            key=lambda pair: (
                1 if (prefer_launch and re.search(r"\+\d+a\b|launch", pair[1]["onHit"], re.I)) else 0,
                pair[1]["totalDamage"] or 0,
            ),
            reverse=True,
        )
        f, best = cands[0]
        out.append({
            "frames": f,
            "stance": stance,
            "notation": clean_notation(best["command"]),
            "name": best["name"] or clean_notation(best["command"]),
            "damage": best["totalDamage"] or 0,
            "damageText": best["damageText"],
            "onHit": best["onHit"],
            "notes": f"{best['hitLevel']} · Block {best['onBlock']} · Hit {best['onHit']}",
            "verifiedSource": "tekkendocs",
        })

    pick("standing", 10, 10)
    pick("standing", 12, 12)
    pick("standing", 13, 14, True)
    pick("standing", 15, 15, True)
    pick("crouching", 11, 11)
    pick("crouching", 13, 14, True)
    pick("crouching", 15, 16, True)
    return out


def build_character_guide(meta: Dict[str, Any]) -> Tuple[Dict[str, Any], Dict[str, Any], Dict[str, Any]]:
    cid = meta["id"]
    pack = fetch_framedata_pack(cid)

    # Build fast framedata lookup
    fd_lookup: Dict[str, Dict[str, Any]] = {}
    for row in pack["moves"]:
        k = norm_lookup_key(row["command"])
        if k and k not in fd_lookup:
            fd_lookup[k] = row

    td_guide = fetch_tekkendocs_guide(cid)
    wavu_name = meta["wavu"].replace(" ", "_")
    wavu_combos_txt = fetch_wavu_page(f"{wavu_name}_combos")
    wavu_strat_txt = "" if td_guide else fetch_wavu_page(f"{wavu_name}_strategy")

    # 1. Source metadata
    if td_guide:
        about = td_guide.get("about") or {}
        ver = about.get("GameVersion") or "Latest"
        updated = about.get("LastUpdated") or ""
        authors = [a.get("name", "").strip() for a in (td_guide.get("authors") or []) if isinstance(a, dict) and a.get("name")]
        author_str = ", ".join(authors) if authors else "TekkenDocs Community"
        guide_source = f"TekkenDocs Community Guide (v{ver})"
    else:
        ver = "Latest Patch"
        updated = ""
        author_str = "Wavu Wiki + TekkenDocs Frame Data"
        guide_source = "Wavu Wiki Community + TekkenDocs API"

    # 2. Summary, Strengths, Weaknesses, Heat System, Gameplan
    intro_list = [s.strip() for s in (td_guide.get("introduction") or []) if isinstance(s, str) and s.strip()] if td_guide else []
    summary = clean_prose(intro_list[0], 320) if intro_list else f"{meta['name']} — {meta['archetype']}. Datos reales del último parche ({pack['moveCount']} movimientos oficiales de TekkenDocs)."

    strengths = [clean_prose(s, 220) for s in (td_guide.get("strengths") or []) if isinstance(s, str) and s.strip()][:5] if td_guide else []
    weaknesses = [clean_prose(s, 220) for s in (td_guide.get("weaknesses") or []) if isinstance(s, str) and s.strip()][:4] if td_guide else []
    heat_tips = [clean_prose(s, 280) for s in (td_guide.get("heatSystem") or []) if isinstance(s, str) and s.strip()][:3] if td_guide else []

    if not strengths:
        he_moves = [m["command"] for m in pack["moves"] if "he" in m["tags"]][:4]
        plus_moves = [m["command"] for m in pack["moves"] if re.match(r"^\+[1-9]", m["onBlock"])][:4]
        strengths = [
            f"Frame data oficial verificada ({pack['moveCount']} movimientos en TekkenDocs último parche).",
            f"Heat Engagers clave: {', '.join(he_moves) if he_moves else 'ver movelist oficial'}.",
            f"Herramientas con ventaja en bloqueo (+): {', '.join(plus_moves) if plus_moves else 'ver movelist oficial'}.",
        ]
    if not weaknesses:
        weaknesses = [
            "Revisa los castigos negativos en bloque en la tabla oficial de Frame Data para evitar regalar launchers.",
        ]

    gameplan = []
    if intro_list:
        gameplan.append(clean_prose(intro_list[0], 240))
    if heat_tips:
        gameplan.append(f"Heat System: {clean_prose(heat_tips[0], 240)}")
    if strengths:
        gameplan.append(clean_prose(strengths[0], 220))
    if not gameplan:
        gameplan = [
            f"Domina los castigos reales de {meta['name']} y confirma tus Heat Engagers.",
            "Usa los combos reales de la comunidad en Combo Lab para maximizar cada launcher.",
        ]

    # 3. Real Key Moves (cross-verified with TekkenDocs framedata!)
    key_moves: List[Dict[str, Any]] = []
    seen_km = set()

    if td_guide and td_guide.get("keyMoves"):
        for idx, km in enumerate(td_guide["keyMoves"]):
            if len(key_moves) >= 14:
                break
            if not isinstance(km, dict):
                continue
            raw_cmd = (km.get("command") or "").strip()
            desc = (km.get("description") or "").strip()
            if not raw_cmd:
                continue
            disp = clean_notation(raw_cmd)
            k_norm = norm_lookup_key(disp)
            if not disp or k_norm in seen_km:
                continue
            real = lookup_move(fd_lookup, raw_cmd)
            if not real:
                # Try first token before space
                real = lookup_move(fd_lookup, raw_cmd.split()[0])
            if not real:
                continue
            seen_km.add(k_norm)
            key_moves.append({
                "id": f"{cid}-km-{idx + 1}",
                "name": real["name"] or disp,
                "notation": clean_notation(real["command"]),
                "hitLevel": real["hitLevel"],
                "startup": real["startup"],
                "onBlock": real["onBlock"],
                "onHit": real["onHit"],
                "counterHit": real["counterHit"] or None,
                "damage": real["totalDamage"] or 0,
                "damageText": real["damageText"],
                "properties": map_properties(real["tags"], real["onBlock"], real["onHit"], real["counterHit"]),
                "purpose": clean_prose(desc, 175) if desc else f"{real['hitLevel']} ({real['startup']}) · Block {real['onBlock']}",
                "tip": clean_prose(desc, 260) if desc else (real["notes"].splitlines()[0].lstrip("* ") if real["notes"] else f"Hit {real['onHit']} · Block {real['onBlock']}"),
                "verifiedSource": "tekkendocs",
            })
    elif wavu_strat_txt:
        for idx, raw_cmd in enumerate(parse_wavu_keymoves(wavu_strat_txt)):
            if len(key_moves) >= 12:
                break
            real = lookup_move(fd_lookup, raw_cmd)
            if not real:
                continue
            k_norm = norm_lookup_key(real["command"])
            if k_norm in seen_km:
                continue
            seen_km.add(k_norm)
            key_moves.append({
                "id": f"{cid}-wkm-{idx + 1}",
                "name": real["name"] or clean_notation(real["command"]),
                "notation": clean_notation(real["command"]),
                "hitLevel": real["hitLevel"],
                "startup": real["startup"],
                "onBlock": real["onBlock"],
                "onHit": real["onHit"],
                "counterHit": real["counterHit"] or None,
                "damage": real["totalDamage"] or 0,
                "damageText": real["damageText"],
                "properties": map_properties(real["tags"], real["onBlock"], real["onHit"], real["counterHit"]),
                "purpose": f"Wavu Wiki Core Move · {real['hitLevel']} ({real['startup']}) · Block {real['onBlock']} · Hit {real['onHit']}",
                "tip": real["notes"].splitlines()[0].lstrip("* ") if real["notes"] else f"Dato oficial TekkenDocs: {real['damageText']} dmg.",
                "verifiedSource": "tekkendocs",
            })

    # Top up with verified Heat Engagers / Plus / Homing if fewer than 8 key moves matched
    if len(key_moves) < 8:
        for m in pack["moves"]:
            if len(key_moves) >= 10:
                break
            if m["command"] == "2+3" or not m["totalDamage"]:
                continue
            k_norm = norm_lookup_key(m["command"])
            if k_norm in seen_km:
                continue
            if "he" in m["tags"] or "hom" in m["tags"] or re.match(r"^\+[1-9]", m["onBlock"]):
                seen_km.add(k_norm)
                key_moves.append({
                    "id": f"{cid}-td-{len(key_moves) + 1}",
                    "name": m["name"] or clean_notation(m["command"]),
                    "notation": clean_notation(m["command"]),
                    "hitLevel": m["hitLevel"],
                    "startup": m["startup"],
                    "onBlock": m["onBlock"],
                    "onHit": m["onHit"],
                    "counterHit": m["counterHit"] or None,
                    "damage": m["totalDamage"] or 0,
                    "damageText": m["damageText"],
                    "properties": map_properties(m["tags"], m["onBlock"], m["onHit"], m["counterHit"]),
                    "purpose": f"{m['hitLevel']} ({m['startup']}) · Block {m['onBlock']} · Hit {m['onHit']}",
                    "tip": m["notes"].splitlines()[0].lstrip("* ") if m["notes"] else f"Movimiento oficial de {meta['name']}.",
                    "verifiedSource": "tekkendocs",
                })

    # 4. Real Punishers (Standing + Crouching, cross-verified with framedata!)
    punishers: List[Dict[str, Any]] = []
    seen_pun = set()
    if td_guide:
        for stance, field in [("standing", "standingPunishers"), ("crouching", "crouchingPunishers")]:
            for item in (td_guide.get(field) or []):
                if not isinstance(item, dict):
                    continue
                raw_cmd = (item.get("command") or "").strip()
                if not raw_cmd:
                    continue
                disp = clean_notation(raw_cmd)
                # Some crouching tables omit the WS prefix. Only accept a
                # matching while-standing row at the guide's stated speed.
                if stance == "crouching" and re.fullmatch(r"[1-4][1-4,+]*", disp):
                    ws = lookup_move(fd_lookup, "ws+" + disp)
                    if ws and re.match(r"^i" + re.escape(str(item.get("startup"))) + r"\b", ws["startup"]):
                        raw_cmd = "ws+" + disp
                real = lookup_move(fd_lookup, raw_cmd)
                if not real:
                    real = lookup_move(fd_lookup, raw_cmd.split()[0])
                direct = real is not None
                sm = re.search(r"(\d+)", str(item.get("startup") or (real["startup"] if real else "")))
                frames = int(sm.group(1)) if sm else (11 if stance == "crouching" else 10)
                if not direct:
                    disp = first_attack(raw_cmd, [p["notation"] for p in punishers if p["stance"] == stance])
                    if not disp:
                        continue
                    real = lookup_punisher(fd_lookup, disp, raw_cmd, stance, frames)
                key = (stance, norm_lookup_key(disp))
                if key in seen_pun:
                    continue
                seen_pun.add(key)
                desc = (item.get("description") or "").strip()
                extra = f" · {real['hitLevel']} · Hit {real['onHit']}" if real else ""
                punishers.append({
                    "frames": frames,
                    "stance": stance,
                    "notation": clean_notation(real["command"]) if direct else disp,
                    "name": (real["name"] if real and real["name"] else disp),
                    "damage": (real["totalDamage"] if real and real["totalDamage"] else 0),
                    "damageText": (real["damageText"] if real else "-"),
                    **({"onHit": real["onHit"]} if real else {}),
                    "notes": (desc + extra).strip(" ·") or f"Castigo {stance} i{frames}",
                    "verifiedSource": "tekkendocs" if real else None,
                })
    if not punishers:
        punishers = auto_pick_punishers(pack)

    # 5. Community combos. Keep the source and execution difficulty separate.
    combos: List[Dict[str, Any]] = []
    seen_combo = set()

    def add_combo(
        cid_slug: str,
        name: str,
        diff: str,
        category: str,
        starter: str,
        parts: List[str],
        why: str,
        source_lbl: str,
        dmg_note: Optional[str] = None,
    ):
        if len(parts) < 2 or any(not p for p in parts) or parts[-1] in MOVEMENT:
            return
        full_not = " > ".join(parts)
        diff = combo_difficulty(parts, diff)
        if category == "beginner" and diff != "Beginner":
            category = "optimal"
            name = f"{diff} · {starter}"
            why = f"Practica la ejecución de esta ruta desde {starter} por partes."
        sig = full_not.lower()
        if sig in seen_combo:
            return
        seen_combo.add(sig)
        combos.append({
            "id": f"{cid}-{cid_slug}",
            "name": name,
            "difficulty": diff,
            "category": category,
            "starter": starter or parts[0],
            "fullNotation": full_not,
            "damage": None,  # Never fabricate combo damage; live HUD OCR measures exact real damage in-game!
            "damageNote": dmg_note or "Daño real medido en vivo desde el HUD de Tekken 8",
            "wallCarry": "High" if len(parts) >= 5 else "Medium" if len(parts) >= 3 else "Low",
            "segments": build_combo_segments(parts, category, cid),
            "commonMistakes": [
                "Practica cada enlace por separado antes de intentar la ruta completa.",
                "Comprueba la altura del rival en la pared." if category == "wall" else
                "Repite de frente y comprueba la distancia al iniciar el combo.",
            ],
            "whyUseIt": why,
            "source": source_lbl,
        })

    parsed_wavu = parse_wavu_combos(wavu_combos_txt)
    if cid == "paul":
        documented = [wc["parts"] for wc in parsed_wavu]
        for slug, cat, diff, notation, title, why in paul_routes():
            st, parts = split_td_combo_string("", notation, cat)
            if not parts or (cat == "beginner" and parts not in documented):
                raise ValueError(f"Check Paul route against Wavu before importing: {slug}")
            source = ("TekkenDocs · Romanjelly v3.02.02" if cat == "wall"
                      else "Wavu Wiki · Paul combos")
            add_combo(slug, f"{title} · {st}", diff, cat, st, parts, why, source)
    elif td_guide:
        src_lbl = f"TekkenDocs Guide v{ver} ({author_str})"
        for i, c in enumerate((td_guide.get("combosBeginner") or [])[:4]):
            if not isinstance(c, dict) or not c.get("combo"):
                continue
            st, parts = split_td_combo_string(c.get("starter") or "", c["combo"], "beginner")
            add_combo(
                f"beg-{i + 1}",
                f"Beginner Staple · {st or 'Launch'}",
                "Beginner",
                "beginner",
                st,
                parts,
                f"Ruta de iniciación de la comunidad desde {st}.",
                src_lbl,
            )
        for i, c in enumerate((td_guide.get("combos") or [])[:5]):
            if not isinstance(c, dict) or not c.get("combo"):
                continue
            st, parts = split_td_combo_string(c.get("starter") or "", c["combo"], "optimal")
            add_combo(
                f"opt-{i + 1}",
                f"Community BnB · {st or 'Launch'}",
                "Intermediate" if len(parts) <= 5 else "Advanced",
                "optimal",
                st,
                parts,
                f"Ruta competitiva de comunidad desde {c.get('starter') or st}.",
                src_lbl,
            )
        for i, c in enumerate((td_guide.get("wallCombos") or [])[:3]):
            if not isinstance(c, dict) or not c.get("combo"):
                continue
            ctype = (c.get("type") or "Wall").replace("_", " ").title()
            _, parts = split_td_combo_string("", c["combo"], "wall")
            add_combo(
                f"wall-{i + 1}",
                f"Wall Combo ({ctype})",
                "Intermediate",
                "wall",
                parts[0] if parts else "Wall Splat",
                parts,
                f"Remate de muro real ({ctype}) tras Wall Splat.",
                src_lbl,
            )
        for i, c in enumerate((td_guide.get("smallCombos") or [])[:3]):
            if not isinstance(c, dict) or not c.get("combo"):
                continue
            st, parts = split_td_combo_string(c.get("starter") or "", c["combo"], "mini")
            add_combo(
                f"mini-{i + 1}",
                f"Mini-Combo · {st}",
                "Beginner",
                "mini",
                st,
                parts,
                f"Seguimiento tras conectar {st}.",
                src_lbl,
            )
    if cid != "paul":
        # Panda's page contains template placeholders after its BnB. The two
        # bears share the wall strings below (same commands and hit states).
        if cid == "panda":
            for wc in parse_wavu_combos(fetch_wavu_page("Kuma_combos")):
                if wc["category"] == "wall" and wc["parts"][-1] == "d+1+2":
                    parsed_wavu.append({**wc, "shared": True})
        if td_guide:
            parsed_wavu = [wc for wc in parsed_wavu if wc["section"].lower().startswith("bread")][:3]
        else:
            parsed_wavu.sort(key=lambda c: {"optimal": 0, "wall": 1, "mini": 2}[c["category"]])
        for i, wc in enumerate(parsed_wavu[:10]):
            cat, st, parts = wc["category"], wc["starter"], wc["parts"]
            diff = "Advanced" if len(parts) > 7 else "Intermediate"
            add_combo(f"wavu-{i+1}", f"{wc['section']} · {st}", diff, cat, st, parts,
                      f"Practica la ruta de {st} de frente y confirma cada enlace.",
                      "Wavu Wiki · Kuma (shared wall)" if wc.get("shared") else f"Wavu Wiki · {wavu_name} combos")

    # 6. Frame Traps
    frame_traps = []
    if td_guide and td_guide.get("frameTraps"):
        for ft in td_guide["frameTraps"][:5]:
            if isinstance(ft, dict) and ft.get("starter") and ft.get("trap"):
                starter, trap = first_attack(str(ft["starter"])), first_attack(str(ft["trap"]))
                if starter and trap:
                    frame_traps.append({"starter": starter, "trap": trap})

    # 7. Real Step-by-Step Tutorial (built from real Punishers, Key Moves, Heat Engagers & Community Combos)
    tutorial: List[Dict[str, Any]] = []
    used_tut = set()

    def add_tut(slug: str, module: str, title: str, notation: str, reps: int, expl: str, why: str, setup: str, mistake: str, dmg: Optional[int] = None):
        if not notation or notation.lower() in used_tut:
            return
        used_tut.add(notation.lower())
        step = {
            "id": f"{cid}-tut-{slug}",
            "module": module,
            "title": title,
            "notation": notation,
            "targetReps": reps,
            "explanation": expl,
            "whyItMatters": why,
            "practiceSetup": setup,
            "commonMistake": mistake,
        }
        if dmg and dmg > 0:
            step["expectedDamage"] = dmg
        tutorial.append(step)

    # Step 1: Standing i10 punisher
    p10 = next((p for p in punishers if p["stance"] == "standing" and p["frames"] <= 11), None)
    if p10:
        add_tut(
            "i10", "Fundamentals", f"Castigo Rápido i{p10['frames']} ({p10['notation']})", p10["notation"], 3,
            f"Castigo oficial de {meta['name']}: {p10['notation']} {frames_and_damage(p10)}. {p10['notes']}.",
            "Tu respuesta más rápida contra rivales que abusan de ataques negativos en bloqueo.",
            "Dummy en Stand. Ejecuta 3 repeticiones limpias.",
            "No metas botones extra si el rival bloquea; confirma el castigo.",
            p10["damage"] or None,
        )

    # Step 2: Core Mid / Key Poke
    km_poke = next((m for m in key_moves if "Safe" in m["properties"] or "Plus on Block" in m["properties"]), key_moves[0] if key_moves else None)
    if km_poke:
        add_tut(
            "poke", "Neutral & Pokes", f"{km_poke['name']} ({km_poke['notation']})", km_poke["notation"], 3,
            f"{km_poke['notation']} ({km_poke['hitLevel']}, {km_poke['startup']}, {km_poke['onBlock']} en bloque, {km_poke['damageText']} dmg). {km_poke['purpose']}",
            "Herramienta real de neutral verificada en la guía competitiva de la comunidad.",
            "Dummy en Stand / Guard All para sentir el rango real.",
            km_poke["tip"][:160],
            km_poke["damage"] or None,
        )

    # Step 3: Standing i12-i15 Punisher
    p12 = next((p for p in punishers if p["stance"] == "standing" and 12 <= p["frames"] <= 15), None)
    if p12:
        add_tut(
            "punish", "Punishment", f"Castigo i{p12['frames']} ({p12['notation']})", p12["notation"], 3,
            f"Castigo clave de {meta['name']}: {p12['notation']} {frames_and_damage(p12)}. {p12['notes']}.",
            "A partir de rangos medios, castigar -12 a -15 te gana rondas enteras gratis.",
            "Dummy en Guard All (2nd) o Stand. Saca 3 repeticiones limpias.",
            "Confirma el bloqueo antes de soltarlo para no quedar castigable.",
            p12["damage"] or None,
        )

    # Step 4: Crouching / WS Punisher
    pws = next((p for p in punishers if p["stance"] == "crouching"), None)
    if pws:
        add_tut(
            "ws", "Punishment", f"Castigo Agachado i{pws['frames']} ({pws['notation']})", pws["notation"], 3,
            f"While Standing real: {pws['notation']} {frames_and_damage(pws)}. {pws['notes']}.",
            "Esencial para castigar lows bloqueados y highs esquivados agachándote.",
            "Agáchate (mantén abajo), suelta a neutro y pulsa el ataque al levantarte (WS).",
            "Pulsar demasiado pronto saca un golpe agachado en lugar del While Standing.",
            pws["damage"] or None,
        )

    # Step 5: Heat Engager
    km_he = next((m for m in key_moves if "Heat Engager" in m["properties"]), None)
    if not km_he:
        he_raw = next((m for m in pack["moves"] if "he" in m["tags"] and m["command"] != "2+3"), None)
        if he_raw:
            km_he = {
                "name": he_raw["name"] or clean_notation(he_raw["command"]),
                "notation": clean_notation(he_raw["command"]),
                "hitLevel": he_raw["hitLevel"],
                "startup": he_raw["startup"],
                "onBlock": he_raw["onBlock"],
                "damage": he_raw["totalDamage"] or 0,
                "damageText": he_raw["damageText"],
                "purpose": f"Heat Engager real de {meta['name']}.",
                "tip": f"Block {he_raw['onBlock']} · Hit {he_raw['onHit']}.",
            }
    if km_he:
        add_tut(
            "heat", "Heat System", f"Heat Engager: {km_he['name']} ({km_he['notation']})", km_he["notation"], 3,
            f"{km_he['notation']} ({km_he['hitLevel']}, {km_he['startup']}, {km_he['onBlock']} en bloque, {km_he['damageText']} dmg). Activa Heat gratis al conectar.",
            heat_tips[0][:180] if heat_tips else "Activa el modo Heat con ventaja enorme (+17g) para forzar tu mixup.",
            "Dummy en Stand. Confirma el golpe y entra en Heat Dash.",
            "No lo tires al aire sin rango; úsalo en whiff punish o tras lectura.",
            km_he["damage"] or None,
        )

    # Prefer a neutral, accessible starter over an advanced or conditional pickup.
    main_combo = min((c for c in combos if c["category"] in ("beginner", "optimal")),
                     key=lambda c: ({"Beginner": 0, "Intermediate": 1, "Advanced": 2}[c["difficulty"]],
                                    c["starter"].startswith("CH ")),
                     default=combos[0] if combos else None)
    if main_combo:
        add_tut(
            "combo", "Staple Combos", f"{main_combo['name']}", main_combo["fullNotation"], 2,
            f"Combo real de la comunidad ({main_combo['source']}): {main_combo['fullNotation']}.",
            main_combo["whyUseIt"],
            ("Activa contraataque. " if main_combo["starter"].startswith("CH ") else "") +
            "Practica en el centro y comprueba el contador de golpes.",
            main_combo["whyUseIt"] if cid == "paul" else "Comprueba el ritmo de cada enlace.",
            None,
        )

    # Step 7: Wall Combo
    wall_combo = next((c for c in combos if c["category"] == "wall"), None)
    if wall_combo:
        add_tut(
            "wall", "Wall & Oki", f"{wall_combo['name']}", wall_combo["fullNotation"], 2,
            f"Combo de muro real ({wall_combo['source']}): {wall_combo['fullNotation']}.",
            "El daño en muro decide partidas en Tekken 8.",
            "Usa Auto-Configurar en Tekken 8 (Posición: Wall) y remata tras Wall Splat.",
            "No te apresures en el último golpe; deja que el rival deslice un instante si es necesario.",
            None,
        )

    guide = {
        "id": cid,
        "name": meta["name"],
        "portraitUrl": f"/fighters/{cid}.webp",
        "archetype": meta["archetype"],
        "difficulty": meta["difficulty"],
        "accentColor": meta["accentColor"],
        "summary": summary,
        "guideSource": guide_source,
        "guideAuthor": author_str,
        "guideVersion": ver,
        "guideUpdated": updated,
        "strengths": strengths,
        "weaknesses": weaknesses,
        "heatTips": heat_tips,
        "frameTraps": frame_traps,
        **matchup_fields(td_guide),
        "gameplan": gameplan,
        "keyMoves": key_moves,
        "punishers": punishers,
        "combos": combos,
        "tutorial": tutorial,
        "isAutoHydrated": False,
    }

    summary_entry = {
        "id": cid,
        "name": meta["name"],
        "source": guide_source,
        "author": author_str,
        "version": ver,
        "moves": pack["moveCount"],
        "keyMoves": len(key_moves),
        "punishers": len(punishers),
        "combos": len(combos),
        "tutorialSteps": len(tutorial),
    }
    return pack, guide, summary_entry


def normalize_existing() -> None:
    for name in sorted(os.listdir(OUT_GUIDES)):
        path = os.path.join(OUT_GUIDES, name)
        with open(path, encoding="utf-8") as f:
            guide = json.load(f)
        with open(os.path.join(OUT_FD, name), encoding="utf-8") as f:
            pack = json.load(f)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(normalize_guide(guide, pack), f, ensure_ascii=False, indent=2)


def main() -> None:
    if "--normalize" in sys.argv:
        normalize_existing()
        return
    guides_only = "--guides-only" in sys.argv
    os.makedirs(OUT_GUIDES, exist_ok=True)
    if not guides_only:
        os.makedirs(OUT_FD, exist_ok=True)
        os.makedirs(CACHE_FD, exist_ok=True)

    manifest: List[Dict[str, Any]] = []
    t0 = time.time()

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futures = {ex.submit(build_character_guide, meta): meta["id"] for meta in ROSTER_META}
        results: Dict[str, Tuple[Dict[str, Any], Dict[str, Any], Dict[str, Any]]] = {}
        for fut in concurrent.futures.as_completed(futures):
            cid = futures[fut]
            try:
                results[cid] = fut.result()
            except Exception as exc:
                print(f"[ERR] {cid}: {exc}")

    if len(results) != len(ROSTER_META):
        raise SystemExit("Incomplete sync. Existing guides and manifest are unchanged.")
    for meta in ROSTER_META:
        cid = meta["id"]
        pack, guide, entry = results[cid]
        if not guides_only:
            for folder in (OUT_FD, CACHE_FD):
                with open(os.path.join(folder, f"{cid}.json"), "w", encoding="utf-8") as f:
                    json.dump(pack, f, ensure_ascii=False, separators=(",", ":"))
        with open(os.path.join(OUT_GUIDES, f"{cid}.json"), "w", encoding="utf-8") as f:
            json.dump(guide, f, ensure_ascii=False, indent=2)
        manifest.append(entry)
        print(
            f"{cid:12s} | {entry['moves']:3d} moves | km={entry['keyMoves']:2d} | pun={entry['punishers']:2d} | "
            f"combos={entry['combos']:2d} | tut={entry['tutorialSteps']} | {entry['source']}"
        )

    manifest_payload = {
        "syncedAt": int(time.time() * 1000),
        "totalCharacters": len(manifest),
        "totalOfficialMoves": sum(e["moves"] for e in manifest),
        "totalCommunityCombos": sum(e["combos"] for e in manifest),
        "totalVerifiedPunishers": sum(e["punishers"] for e in manifest),
        "characters": manifest,
    }
    with open(os.path.join(ROOT, "data", "generated", "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest_payload, f, ensure_ascii=False, indent=2)

    print(
        f"\nDONE in {time.time() - t0:.1f}s -> {manifest_payload['totalCharacters']} fighters, "
        f"{manifest_payload['totalOfficialMoves']} real moves, "
        f"{manifest_payload['totalCommunityCombos']} real community combos, "
        f"{manifest_payload['totalVerifiedPunishers']} verified punishers!"
    )


if __name__ == "__main__":
    main()
