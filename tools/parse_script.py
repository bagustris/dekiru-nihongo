#!/usr/bin/env python3
"""Parse Alc "Script_Answer.pdf" (できる日本語) into data/<book>/lesson_NN.json.

Usage: parse_script.py <book-id> [pdf]      e.g. parse_script.py 7024083

Only audio-script blocks ("●本冊 N ページスクリプト") are kept; exercise answers
("答え例", "会話例", ...) are dropped because they have no audio. Each item is one
audio track. "聞いてみよう" tracks have no text in the PDF and are emitted as
`textless` items. Those listed in data/transcripts/<book>.json
({track: [{speaker, text}, ...]}, typed by hand) are filled in here; edit that file,
not the generated lesson JSON. A transcript key that matches no textless track is an
error. The rest stay textless (tools/transcribe.py can draft them into data/asr/).
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

HEADER = re.compile(r"^第\s*(\d+)\s*課\s+(.+?)\s+ST\s*(\d+)\s+(.+?)\s*$")
SCRIPT = re.compile(r"^(?:●本冊\s*(\d+)\s*ページ.*スクリプト|［[上下]］スクリプト)")
OTHER_MARK = re.compile(r"^(●|言ってみよう|チャレンジ|やってみよう|聞いてみよう|話読聞書|練習|\d+\s*-\s*\d+\s*練習)")
LISTEN = re.compile(r"^(?:聞いてみよう|話読聞書)\s+(\d{3})\s*$")
ITEM_START = re.compile(r"^ {0,1}(\d+)(?:\s*-\s*\d+)?\s{2,}(.*)$")
TRACK_END = re.compile(r"^(.*?)\s{2,}(\d{3})\s*$")
SPEAKER = re.compile(r"^\s*([^\s：:（）()]{1,12})：(.*)$")
PAGE_NO = re.compile(r"^\s*\d{1,3}\s*$")


# PDF prints 202 for the two last items of 7024083 lesson 15 (should be 299, 300)
ERRATA = {("7024083", 15, "ST3", 1): "299", ("7024083", 15, "ST3", 2): "300"}
# (book, track) -> (printed, meant): the patient of 7024083 track 246 is the ナタポン of every other track
TEXT_ERRATA = {("7024083", "246"): ("ナポタン", "ナタポン")}


def norm(s: str) -> str:
    # fold full-width digits only; keep Japanese punctuation (：？！) intact
    s = re.sub(r"[\x00-\x08\x0b\x0e-\x1f]", "", s)
    return s.translate({0xFF10 + i: 0x30 + i for i in range(10)})


def register(text: str) -> str:
    """polite if any です/ます-type ending occurs (also before か/ね/よ/が/けど)."""
    return "polite" if re.search(r"(です|ます|ません|ました|でした|でしょう|ください|ございます|ましょう|まして|まして|ますか|ませんか)", text) else "casual"


def clean_text(text: str) -> str:
    """Drop the book's ⋮ scene-break mark (not speech) and layout whitespace
    (kept as single spaces in lines containing Latin words)."""
    text = text.replace("⋮", "")
    return re.sub(r"\s+", " " if re.search(r"[A-Za-z]{2}", text) else "", text).strip()


def parse(pdf: Path, book: str):
    text = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], check=True,
                          capture_output=True, text=True).stdout
    lessons: dict[int, dict] = {}
    mode = None          # "script" while inside a script block
    last_listen = None
    blk = None           # section that owns the current script block
    pending = None       # single track given on a やってみよう/チャレンジ header
    cur_item = None
    sec = None

    def flush():
        nonlocal cur_item
        cur_item = None

    for page in text.split("\f"):
        lines = [norm(l.rstrip()) for l in page.split("\n")]
        body = [l for l in lines if l.strip()]
        if not body:
            continue
        m = HEADER.match(body[0].strip())
        if not m:
            continue  # cover / lesson title page: nothing to extract
        ln, ltitle, stid, stitle = int(m[1]), m[2].strip(), int(m[3]), m[4].strip()
        les = lessons.setdefault(ln, {"book": book, "lesson": ln, "title": ltitle, "sections": []})
        if not les["sections"] or les["sections"][-1]["st"] != stid:
            les["sections"].append({"st": stid, "id": f"ST{stid}", "title": stitle, "items": []})
        sec = les["sections"][-1]
        for raw in body[1:]:
            s = raw.strip()
            tm = TRACK_END.match(s)
            head, tail = (tm[1].strip(), tm[2]) if tm else (s, None)
            m = SCRIPT.match(head)
            if m:
                mode = "script"
                blk = sec
                if m[1]:
                    sec["bookPage"] = int(m[1])
                cur_item = None
                if tail is None and pending:
                    tail = pending
                pending = None
                if tail:
                    cur_item = {"no": 0, "track": tail, "kind": "script", "lines": []}
                    blk["items"].append(cur_item)
                continue
            m = LISTEN.match(s)
            if m:
                last_listen = {"track": m[1], "kind": "listen", "textless": True, "lines": []}
                sec["items"].append(last_listen)
                mode = None
                flush()
                continue
            m = re.match(r"^→本冊\s*(\d+)\s*ページ", s)
            if m and last_listen is not None:
                last_listen["bookPage"] = int(m[1])      # "see book p.N"
                last_listen = None
                continue
            if OTHER_MARK.match(head):
                if pending:  # single-track "やってみよう NNN" that never got a script block
                    sec["items"].append({"track": pending, "kind": "listen", "textless": True, "lines": []})
                pending = tail if re.match(r"^(やってみよう|チャレンジ)$", head) and tail else None
                mode = None
                flush()
                continue
            if mode != "script":
                continue
            if PAGE_NO.match(s):
                continue
            m = ITEM_START.match(raw)
            if m:
                s = m[2].strip()
                if cur_item is not None and not cur_item["lines"] and cur_item["track"]:
                    cur_item["no"] = int(m[1])        # track was on the block header
                else:
                    cur_item = {"no": int(m[1]), "track": None, "kind": "script", "lines": []}
                    blk["items"].append(cur_item)
                tm = TRACK_END.match(s)
                head, tail = (tm[1].strip(), tm[2]) if tm else (s, None)
            elif tail and (cur_item is None or cur_item["track"] not in (None, tail)):
                cur_item = {"no": 0, "track": None, "kind": "script", "lines": []}
                blk["items"].append(cur_item)
            if cur_item is None:
                continue
            s = head
            if tail and cur_item["track"] is None:
                cur_item["track"] = tail
            if not s:
                continue
            s = re.sub(r"^(?:例\s*\d*\s*|ex\.)[）)]\s*", "", s)
            sp = SPEAKER.match(s)
            if sp:
                cur_item["lines"].append({"speaker": sp[1], "text": sp[2].strip()})
            elif cur_item["lines"]:
                cur_item["lines"][-1]["text"] += s          # wrapped continuation
            else:
                cur_item["lines"].append({"speaker": "", "text": s})
    # source errata: the printed track numbers are wrong (verified against the mp3 list)
    for (bk, ln, st, no), track in ERRATA.items():
        if bk != book:
            continue
        for sec in lessons[ln]["sections"]:
            for it in sec["items"]:
                if sec["id"] == st and it.get("no") == no and it["track"] == "202" and ln == 15:
                    it["track"] = track
    # an item with no track is a sub-part ("2 -2") of the previous item: merge
    for les in lessons.values():
        for sec in les["sections"]:
            merged = []
            for it in sec["items"]:
                if it["track"] is None and merged:
                    merged[-1]["lines"] += it["lines"]
                elif it["track"] is not None and (it["lines"] or it.get("textless")):
                    merged.append(it)
            sec["items"] = merged
    # post-process
    for les in lessons.values():
        for sec in les["sections"]:
            sec.pop("st")
            for it in sec["items"]:
                wrong, right = TEXT_ERRATA.get((book, it["track"]), ("", ""))
                for ln in it["lines"]:
                    ln["speaker"] = ln["speaker"].replace(wrong, right)
                    ln["text"] = clean_text(ln["text"].replace(wrong, right))
                    ln["register"] = register(ln["text"])
    return lessons


def load_transcripts(book: str) -> dict:
    """data/transcripts/<book>.json: {track: [{speaker, text}, ...]}, typed from the book pages."""
    f = ROOT / "data" / "transcripts" / f"{book}.json"
    if not f.exists():
        print(f"note: no {f.relative_to(ROOT)}; textless tracks stay empty", file=sys.stderr)
        return {}
    return json.loads(f.read_text())


def apply_transcripts(lessons: dict, tr: dict):
    """Fill textless tracks from the transcripts; exit if a transcript key matches none."""
    unused = set(tr)
    for les in lessons.values():
        for sec in les["sections"]:
            for it in sec["items"]:
                if not it.get("textless") or it["track"] not in tr:
                    continue
                unused.discard(it["track"])
                it.pop("textless")
                it.pop("bookPage", None)
                it["kind"] = "script"
                it["lines"] = []
                for ln in tr[it["track"]]:
                    text = clean_text(norm(ln["text"]))
                    if not text:
                        sys.exit(f"error: empty transcript line in track {it['track']}")
                    it["lines"].append({**ln, "text": text, "register": register(text)})
    if unused:
        sys.exit(f"error: transcript tracks matching no textless track: {', '.join(sorted(unused))}")


def main():
    book = sys.argv[1]
    pdf = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "raw" / f"{book}_Script_Answer.pdf"
    lessons = parse(pdf, book)
    apply_transcripts(lessons, load_transcripts(book))
    out = ROOT / "data" / book
    out.mkdir(parents=True, exist_ok=True)
    n_items = n_lines = 0
    for ln, les in sorted(lessons.items()):
        (out / f"lesson_{ln:02d}.json").write_text(json.dumps(les, ensure_ascii=False, indent=1) + "\n")
        for sec in les["sections"]:
            n_items += len(sec["items"])
            n_lines += sum(len(i["lines"]) for i in sec["items"])
    print(f"{book}: {len(lessons)} lessons, {n_items} items, {n_lines} lines")


if __name__ == "__main__":
    main()
