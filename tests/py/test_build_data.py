"""tools/build_data.py: the label on the other-register variant, and what the built lessons may contain (stdlib only)."""
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

from build_data import add_variants, alt_register  # noqa: E402


class AltRegister(unittest.TestCase):
    def test_casual(self):
        for text, alt in (("はい。", "うん。"), ("いらっしゃいませ。", "いらっしゃい。"), ("いいえ、全然。", "ううん、全然。"),
                          ("アメリカです。", "アメリカ。"), ("リンと申します。", "リンっていいます。"),
                          ("苦手なので……。", "苦手だから……。")):
            self.assertEqual(alt_register(text, alt), "casual", (text, alt))

    def test_polite(self):
        for text, alt in (("うん。", "はい。"), ("広いね。", "広いですね。"), ("パクさんも持ってみて。", "パクさんも持ってみてください。"),
                          ("すみません。お名前は？", "すみません。お名前を教えていただけますか。"), ("はーい。", "はい。")):
            self.assertEqual(alt_register(text, alt), "polite", (text, alt))


class AddVariants(unittest.TestCase):
    def test_a_variant_equal_to_the_line_is_left_out(self):
        ln = {"text": "そうですか。"}
        add_variants(ln, {"alt": "そうですか。", "kansai": "そうでっか。"})
        self.assertEqual(ln, {"text": "そうですか。", "alt": None, "kansai": "そうでっか。"})


class BuiltLessons(unittest.TestCase):
    lines = [(f"{f.parent.name}/{it['track']}", ln) for f in sorted((ROOT / "data" / "lessons").glob("*/*.json"))
             for sec in json.loads(f.read_text(encoding="utf-8"))["sections"] for it in sec["items"] for ln in it["lines"]]

    def test_no_variant_repeats_its_line(self):
        self.assertEqual([(t, ln["text"]) for t, ln in self.lines if ln["text"] in (ln.get("alt"), ln.get("kansai"))], [])

    def test_un_is_never_labelled_polite(self):
        un = re.compile("うん|ううん")
        self.assertEqual([(t, ln["text"], ln["alt"]) for t, ln in self.lines if ln.get("altReg") == "polite"
                          and un.match(ln["alt"]) and not un.match(ln["text"])], [])

    def test_no_speaker_name_or_example_number_inside_a_line(self):
        self.assertEqual([(t, ln["text"]) for t, ln in self.lines if "：" in ln["text"] or re.match(r"例\d*[）)]", ln["text"])], [])

    def test_known_misprints_stay_corrected(self):
        self.assertEqual([t for t, ln in self.lines if "ナポタン" in ln["speaker"] + ln["text"]], [])


if __name__ == "__main__":
    unittest.main()
