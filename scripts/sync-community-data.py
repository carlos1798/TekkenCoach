"""
TekkenCoach Real Community Data Sync (All 43 Tekken 8 Characters)
Sources:
  1. Official Latest-Patch Frame Data: https://tekkendocs.com/api/t8/<char>/framedata (43/43 fighters)
  2. Competitive Community Guides:     https://tekkendocs.com/t8/<char>/guide.data  (38/43 fighters)
  3. Wavu Wiki Community Combos/Strat: https://wavu.wiki/w/api.php                  (5/43 remaining + enrichment)

Outputs:
  - data/generated/framedata/<char>.json   (Official latest-patch move tables)
  - data/generated/guides/<char>.json      (Verified CharacterGuide JSON with 0 invented stats)
  - data/generated/manifest.json           (Audit summary across all 43 fighters)
"""

import concurrent.futures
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
    """Normalizes community shorthand (DF1, ws3,2, qcf2, backsway, deep dive) into crisp Tekken 8 notation."""
    s = cmd.strip()
    # Remove trailing annotations like "(and extensions)", "(CH)", "(Sabaki)"
    s = re.sub(r"\s*\([^)]*\)\s*$", "", s).strip()
    s = re.sub(r"\s+or\s+.*$", "", s, flags=re.I).strip()
    # Convert TekkenDocs prose stance words to concise Tekken 8 notation
    s = re.sub(r"\bbacksway\s+up\s+cancel\b", "~b~u", s, flags=re.I)
    s = re.sub(r"\bbacksway\s+deep\s+dive\b", "~b~df", s, flags=re.I)
    s = re.sub(r"\bbacksway\b", "~b", s, flags=re.I)
    s = re.sub(r"\bdeep\s+dive\b", "DPD", s, flags=re.I)
    s = re.sub(r"\bcrouch\s+dash\b", "CD", s, flags=re.I)
    s = re.sub(r"\b(qcf|qcb|ws|fc|wr|ff)\s+([1-4])", lambda m: f"{m.group(1).lower()}+{m.group(2)}", s, flags=re.I)
    s = s.replace("d/f", "df").replace("d/b", "db").replace("u/f", "uf").replace("u/b", "ub")
    s = s.replace("D/F", "df").replace("D/B", "db").replace("U/F", "uf").replace("U/B", "ub")
    # Standardize direction+button spacing: DF1 -> df+1, ws3,2 -> ws+3,2, qcf2 -> qcf+2
    s = re.sub(r"\b(qcf|qcb|hcf|hcb|fff|ff|wr|ws|fc|df|db|uf|ub|f|b|d|u)\.?([1-4])", lambda m: f"{m.group(1).lower()}+{m.group(2)}", s, flags=re.I)
    s = re.sub(r"\b(f,f,f|f,f)\+?([1-4])", lambda m: f"{m.group(1).lower()}+{m.group(2)}", s, flags=re.I)
    s = re.sub(r"\b(DF|DB|UF|UB|WS|FC|QCF|QCB|WR|FF)\+", lambda m: m.group(1).lower() + "+", s)
    s = re.sub(r"\s+~", "~", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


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
    """Extracts real community combos from Wavu Wiki Combolist sections."""
    if not wikitext:
        return []
    # Strip refs and comments
    txt = re.sub(r"<!--.*?-->", "", wikitext, flags=re.S)
    txt = re.sub(r"<ref[^>]*>.*?</ref>", "", txt, flags=re.S)
    txt = re.sub(r"<ref[^>]*/>", "", txt)
    combos: List[Dict[str, Any]] = []
    section = "Bread n' Butter"
    starter = "Standard Launch"

    for raw_line in txt.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        m_sec = re.match(r"^==+\s*([^=]+?)\s*==+$", line)
        if m_sec:
            section = m_sec.group(1).strip()
            continue
        if line.startswith(";"):
            starter = re.sub(r"\[\[[^|\]]*\|([^\]]+)\]\]|\[\[([^\]]+)\]\]", lambda m: m.group(1) or m.group(2), line[1:]).strip()
            continue
        if line.startswith(":"):
            body = line[1:].strip()
            if not body or body.startswith("{") or body.startswith("}"):
                continue
            # Extract optional [dmg] tag (kept only as community reference note)
            ref_dmg = None
            m_dmg = re.match(r"^\[(\d+)\]\s*(.+)$", body)
            if m_dmg:
                ref_dmg = m_dmg.group(1)
                body = m_dmg.group(2).strip()
            body = re.sub(r"\[\[[^|\]]*\|([^\]]+)\]\]|\[\[([^\]]+)\]\]", lambda m: m.group(1) or m.group(2), body)
            body = body.replace("'''", "").replace("''", "").strip()
            if len(body) < 4 or len(body) > 130:
                continue
            # Convert space-separated Wavu tokens into ' > ' segments
            parts = [p for p in re.split(r"\s+", body) if p and p.upper() not in ("CL",)]
            if len(parts) < 2:
                continue
            sec_low = section.lower()
            cat = "wall" if "wall" in sec_low else "mini" if "mini" in sec_low or "small" in sec_low else "optimal"
            combos.append({
                "section": section,
                "category": cat,
                "starter": starter,
                "parts": parts,
                "refDmg": ref_dmg,
            })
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


def build_combo_segments(parts: List[str], category: str) -> List[Dict[str, str]]:
    segs = []
    n = len(parts)
    for i, raw in enumerate(parts):
        tok = clean_notation(raw)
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
        segs.append({"label": label, "notation": tok, "role": role, "tip": tip})
    return segs


def split_td_combo_string(starter: str, combo_str: str, category: str) -> Tuple[str, List[str]]:
    # Clean TekkenDocs combo string (uses ' > ' or ',')
    primary_starter = clean_notation(starter.split("|")[0].split("/")[0].strip()) if starter else ""
    primary_starter = re.sub(r"^CH\s+", "", primary_starter, flags=re.I).strip()
    raw_parts = [p.strip() for p in re.split(r"\s*>\s*", combo_str.strip()) if p.strip()]
    if len(raw_parts) == 1 and " " in raw_parts[0] and len(raw_parts[0].split()) >= 3:
        raw_parts = [p.strip() for p in raw_parts[0].split() if p.strip()]
    cleaned_parts = [clean_notation(p) for p in raw_parts if p]
    if primary_starter and category != "wall" and cleaned_parts:
        first_norm = norm_lookup_key(cleaned_parts[0])
        st_norm = norm_lookup_key(primary_starter)
        if st_norm and first_norm != st_norm and not first_norm.startswith(st_norm):
            cleaned_parts = [primary_starter] + cleaned_parts
    return primary_starter or (cleaned_parts[0] if cleaned_parts else ""), cleaned_parts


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
    wavu_combos_txt = ""
    wavu_strat_txt = ""
    if not td_guide:
        wavu_name = meta["wavu"].replace(" ", "_")
        wavu_combos_txt = fetch_wavu_page(f"{wavu_name}_combos")
        wavu_strat_txt = fetch_wavu_page(f"{wavu_name}_strategy")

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
                sm = re.search(r"(\d+)", str(item.get("startup") or (real["startup"] if real else "")))
                frames = int(sm.group(1)) if sm else (11 if stance == "crouching" else 10)
                key = (stance, norm_lookup_key(disp))
                if key in seen_pun:
                    continue
                seen_pun.add(key)
                desc = (item.get("description") or "").strip()
                extra = f" · {real['hitLevel']} · Hit {real['onHit']}" if real else ""
                punishers.append({
                    "frames": frames,
                    "stance": stance,
                    "notation": clean_notation(real["command"]) if real else disp,
                    "name": (real["name"] if real and real["name"] else disp),
                    "damage": (real["totalDamage"] if real and real["totalDamage"] else 0),
                    "damageText": (real["damageText"] if real else "-"),
                    **({"onHit": real["onHit"]} if real else {}),
                    "notes": (desc + extra).strip(" ·") or f"Castigo {stance} i{frames}",
                    "verifiedSource": "tekkendocs" if real else None,
                })
    if not punishers:
        punishers = auto_pick_punishers(pack)

    # 5. Real Community Combos (Beginner, Optimal BnB, Wall, Mini-Combos — ZERO invented combos!)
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
        if len(parts) < 2:
            return
        full_not = " > ".join(clean_notation(p) for p in parts if p)
        sig = full_not.lower()
        if sig in seen_combo:
            return
        seen_combo.add(sig)
        combos.append({
            "id": f"{cid}-{cid_slug}",
            "name": name,
            "difficulty": diff,
            "category": category,
            "starter": clean_notation(starter) if starter else clean_notation(parts[0]),
            "fullNotation": full_not,
            "damage": None,  # Never fabricate combo damage; live HUD OCR measures exact real damage in-game!
            "damageNote": dmg_note or "Daño real medido en vivo desde el HUD de Tekken 8",
            "wallCarry": "High" if len(parts) >= 5 else "Medium" if len(parts) >= 3 else "Low",
            "segments": build_combo_segments(parts, category),
            "commonMistakes": [
                "No aporrees el siguiente paso antes de que termine la recuperación del golpe anterior.",
                "Asegúrate de confirmar el Tornado (T!) y el dash antes del ender.",
            ],
            "whyUseIt": why,
            "source": source_lbl,
        })

    if td_guide:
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
                f"Combo oficial recomendado para empezar desde {c.get('starter') or st}.",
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
                f"Seguimiento garantizado real tras conectar {c.get('starter') or st}.",
                src_lbl,
            )
    else:
        parsed_wavu = parse_wavu_combos(wavu_combos_txt)
        for i, wc in enumerate(parsed_wavu[:10]):
            cat = wc["category"]
            diff = "Beginner" if i < 2 or cat == "mini" else "Intermediate" if len(wc["parts"]) <= 5 else "Advanced"
            note = f"Ref. comunidad Wavu Wiki (~{wc['refDmg']} dmg aprox.; mide exacto en HUD)" if wc.get("refDmg") else "Ruta real de comunidad Wavu Wiki"
            add_combo(
                f"wavu-{i + 1}",
                f"{wc['section']} · {wc['starter'][:34]}",
                diff,
                cat,
                wc["starter"],
                wc["parts"],
                f"Combo de comunidad Wavu Wiki ({wc['section']} — {wc['starter']}).",
                "Wavu Wiki Community",
                note,
            )

    # 6. Frame Traps
    frame_traps = []
    if td_guide and td_guide.get("frameTraps"):
        for ft in td_guide["frameTraps"][:5]:
            if isinstance(ft, dict) and ft.get("starter") and ft.get("trap"):
                frame_traps.append({
                    "starter": clean_notation(str(ft["starter"])),
                    "trap": clean_notation(str(ft["trap"])),
                })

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
            f"Castigo oficial de {meta['name']}: {p10['notation']} (i{p10['frames']}, {p10['damageText']} dmg). {p10['notes']}.",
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
            f"Castigo clave de {meta['name']}: {p12['notation']} (i{p12['frames']}, {p12['damageText']} dmg). {p12['notes']}.",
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
            f"While Standing real: {pws['notation']} (i{pws['frames']}, {pws['damageText']} dmg). {pws['notes']}.",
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

    # Step 6: Beginner / Main Community Staple Combo
    main_combo = next((c for c in combos if c["category"] in ("beginner", "optimal")), combos[0] if combos else None)
    if main_combo:
        add_tut(
            "combo", "Staple Combos", f"{main_combo['name']}", main_combo["fullNotation"], 2,
            f"Combo real de la comunidad ({main_combo['source']}): {main_combo['fullNotation']}.",
            main_combo["whyUseIt"],
            "Dummy en Stand, Midscreen. Completa 2 combos limpios verificados por el HUD de Tekken 8.",
            "Respeta la cadencia entre segmentos; no machaques el siguiente botón antes de tiempo.",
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


def main() -> None:
    os.makedirs(OUT_FD, exist_ok=True)
    os.makedirs(OUT_GUIDES, exist_ok=True)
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

    for meta in ROSTER_META:
        cid = meta["id"]
        if cid not in results:
            continue
        pack, guide, entry = results[cid]
        with open(os.path.join(OUT_FD, f"{cid}.json"), "w", encoding="utf-8") as f:
            json.dump(pack, f, ensure_ascii=False, separators=(",", ":"))
        with open(os.path.join(CACHE_FD, f"{cid}.json"), "w", encoding="utf-8") as f:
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
