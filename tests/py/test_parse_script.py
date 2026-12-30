"""tools/parse_script.py on a small stand-in for the text pdftotext prints (stdlib only; the PDFs are not in the repo)."""
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

import parse_script  # noqa: E402

PAGES = """第6課 いっしょに ST1 さそう
●本冊 100 ページ スクリプト
 1   例 1）パク：山口さん、今日は暑いですね。      111
     山口：そうですね。
 2   例2）ワン：ねえねえ。      112
\f第12課 病気 ST3 病院
●本冊 200 ページ スクリプト
 1   医者：ナポタンさんですね。      246
     ナポタン：はい。
\f第15課 これから ST3 おわり
●本冊 300 ページ スクリプト
 1   パク：はい。      202
 2   ワン：はい。      202
"""


class Parse(unittest.TestCase):
    def setUp(self):
        done = subprocess.CompletedProcess([], 0, stdout=PAGES)
        with mock.patch.object(parse_script.subprocess, "run", return_value=done):
            lessons = parse_script.parse(Path("x.pdf"), "7024083")
        self.lines = {it["track"]: [(ln["speaker"], ln["text"]) for ln in it["lines"]]
                      for les in lessons.values() for sec in les["sections"] for it in sec["items"]}

    def test_example_number_is_dropped_with_and_without_spaces(self):
        self.assertEqual(self.lines["111"], [("パク", "山口さん、今日は暑いですね。"), ("山口", "そうですね。")])
        self.assertEqual(self.lines["112"], [("ワン", "ねえねえ。")])

    def test_misprinted_name_is_corrected_in_labels_and_text(self):
        self.assertEqual(self.lines["246"], [("医者", "ナタポンさんですね。"), ("ナタポン", "はい。")])

    def test_misprinted_track_numbers(self):
        self.assertEqual((self.lines["299"], self.lines["300"]), ([("パク", "はい。")], [("ワン", "はい。")]))


if __name__ == "__main__":
    unittest.main()
