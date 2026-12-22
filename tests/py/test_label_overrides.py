"""data/overrides.json loading and punctuation/overrides in tools/label_asr.py (stdlib unittest; skipped without fugashi)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

from asr_fingerprint import fingerprint, load_overrides, texts_sha  # noqa: E402

try:
    import label_asr
except ImportError:   # fugashi (the project .venv) is not installed
    label_asr = None

try:
    import align_words
except ImportError:   # fugashi / pykakasi / numpy (the project .venv) are not installed
    align_words = None


class LoadOverrides(unittest.TestCase):
    def read(self, obj):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "overrides.json"
            p.write_text(obj if isinstance(obj, str) else json.dumps(obj), encoding="utf-8")
            return load_overrides(p)

    def test_missing_file_is_no_overrides(self):
        self.assertEqual(load_overrides(Path("/nonexistent/overrides.json")), {})

    def test_valid(self):
        ov = {"7024083/001": {"speakers": {"A": "パク"}, "text": {"あっ": "ああ。"}}}
        self.assertEqual(self.read(ov), ov)

    def test_bad_shapes_are_rejected(self):
        for bad in ("{not json", [], {"7024083/001": []}, {"x": {"speaker": {"A": "B"}}},
                    {"x": {"speakers": {"A": 1}}}, {"x": {"text": {"a": ""}}}):
            with self.assertRaises(ValueError, msg=bad):
                self.read(bad)

    def test_overrides_change_the_label_fingerprint(self):
        segs, lesson = [{"text": "こんにちは"}], {"sections": []}
        base = fingerprint(segs, lesson)
        self.assertEqual(base, fingerprint(segs, lesson, None, None))
        self.assertNotEqual(base, fingerprint(segs, lesson, None, {"speakers": {"A": "パク"}}))

    def test_texts_sha_depends_on_text(self):
        self.assertNotEqual(texts_sha(["こんにちは。"]), texts_sha(["こんにちわ。"]))


@unittest.skipIf(label_asr is None, "needs fugashi")
class Punctuation(unittest.TestCase):
    def test_ending_and_fullwidth_marks(self):
        p = label_asr.punctuate
        self.assertEqual(p("こんにちは"), "こんにちは。")
        self.assertEqual(p("何階ですか?"), "何階ですか？")
        self.assertEqual(p("すごい!"), "すごい！")
        self.assertEqual(p("そうですか。"), "そうですか。")
        self.assertEqual(p("あのー、"), "あのー。")

    def test_decimal_point_and_thousands_comma_survive(self):
        self.assertEqual(label_asr.punctuate("3.5キロです"), "3.5キロです。")
        self.assertEqual(label_asr.punctuate("79,800円です"), "79,800円です。")
        self.assertEqual(label_asr.punctuate("2,3回見ます"), "2、3回見ます。")   # 2、3回, not a thousands separator
        self.assertEqual(label_asr.punctuate("はい.そうです,ね"), "はい。そうです、ね。")

    def test_adverb_masumasu_is_not_a_sentence_end(self):
        self.assertEqual(label_asr.punctuate("ますます大切になります"), "ますます大切になります。")

    def test_no_guessed_question_mark(self):
        self.assertEqual(label_asr.punctuate("そうですか"), "そうですか。")

    def test_period_after_polite_sentence_end_inside_a_piece(self):
        self.assertEqual(label_asr.punctuate("木村ですよろしくお願いします"), "木村です。よろしくお願いします。")
        self.assertEqual(label_asr.punctuate("そうですね"), "そうですね。")   # です + ね is one sentence
        # UniDic splits these endings into two tokens (まし+た, ませ+ん, でしょ+う)
        self.assertEqual(label_asr.punctuate("行きましたありがとう"), "行きました。ありがとう。")
        self.assertEqual(label_asr.punctuate("分かりませんもう一度"), "分かりません。もう一度。")
        self.assertEqual(label_asr.punctuate("行きましたが雨でした"), "行きましたが雨でした。")

    def test_no_stop_is_added_before_a_closing_bracket(self):
        p = label_asr.punctuate
        # modern convention: no 。 before 」 or before と; an annotation like （笑） is not a sentence
        self.assertEqual(p("「ありがとうございます」"), "「ありがとうございます」")
        self.assertEqual(p("「行きます」と言いました"), "「行きます」と言いました。")
        self.assertEqual(p("（笑）"), "（笑）")
        self.assertEqual(p("そうです（笑）"), "そうです（笑）")


@unittest.skipIf(label_asr is None, "needs fugashi")
class ApplyOverrides(unittest.TestCase):
    rows = [("こんにちは", "A", "voice"), ("あっ", "B", "voice"), ("私はパクです", "パク", "cue")]

    def test_speaker_and_text(self):
        ov = {"speakers": {"A": "パク"}, "text": {"あっ": "ああ。"}}
        self.assertEqual(label_asr.apply_overrides(self.rows, ov),
                         [("こんにちは", "パク", "named"), ("ああ。", "B", "voice"), ("私はパクです", "パク", "cue")])

    def test_identical_pieces_all_change_and_say_so(self):
        import contextlib, io
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            out = label_asr.apply_overrides([("はい", "A", "voice"), ("はい", "B", "voice")], {"text": {"はい": "ええ"}}, "x/1")
        self.assertEqual([r[0] for r in out], ["ええ", "ええ"])
        self.assertIn("x/1", buf.getvalue())
        self.assertIn("2 identical", buf.getvalue())

    def test_no_overrides_changes_nothing(self):
        self.assertEqual(label_asr.apply_overrides(self.rows, None), self.rows)


@unittest.skipIf(align_words is None, "needs the project .venv")
class AlignmentStaleness(unittest.TestCase):
    def stale(self, stored, **now):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "001.json"
            out.write_text(json.dumps({"lines": [[[0, 2, 0.0, 1.0]]], **stored}))
            return align_words.is_stale(out, [[(0, 2, "あい")]], **now)

    def test_same_text_and_audio_is_current(self):
        self.assertFalse(self.stale({"text": "t", "audio": "a"}, sha="t", audio="a"))

    def test_replaced_audio_with_same_text_is_stale(self):
        self.assertTrue(self.stale({"text": "t", "audio": "a"}, sha="t", audio="b"))
        self.assertTrue(self.stale({"text": "t"}, sha="t", audio="b"))   # recorded before the audio hash existed

    def test_scripted_track_has_no_audio_check(self):
        self.assertFalse(self.stale({}))


if __name__ == "__main__":
    unittest.main()
