"""tools/tag_particles.py: which particles are coloured (stdlib unittest; skipped without fugashi)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))

try:
    from tag_particles import particles
except ImportError:   # fugashi (the project .venv) is not installed
    particles = None


def marked(text):
    return [text[a:b] for a, b in particles(text)]


@unittest.skipIf(particles is None, "needs fugashi")
class Particles(unittest.TestCase):
    def test_plain_particles_are_marked(self):
        self.assertEqual(marked("私は学校で本を読みます。"), ["は", "で", "を"])
        self.assertEqual(marked("公園でも遊びます。"), ["で", "も"])

    def test_conjunctions_at_the_start_of_a_clause_are_not(self):
        for text, rest in (("でも、まだ痛い。", []), ("そうですね。でも、忙しいです。", ["ね"]), ("それから、映画を見ました。", ["を"]),
                           ("それで、始めました。", []), ("それでは、発表します。", []), ("では、お名前を。", ["を"]),
                           ("だから、楽しいよ。", ["よ"]), ("ですから田舎です。", []), ("それに、温泉もあります。", ["も"])):
            self.assertEqual(marked(text), rest, text)
        self.assertEqual(marked("それはテーマです。"), ["は"])

    def test_doumo_is_one_word(self):
        self.assertEqual(marked("どうもありがとうございます。"), [])
        self.assertEqual(marked("どうですか。"), ["か"])

    def test_node_is_one_particle(self):
        self.assertEqual(marked("チケットが高いので、帰りません。"), ["が", "ので"])
        self.assertEqual(marked("苦手なので……。"), ["ので"])

    def test_names_and_spelled_out_words(self):
        self.assertEqual(marked("あっ、木村ユウト！"), [])
        self.assertEqual(marked("わ・い・わ・い。"), [])


if __name__ == "__main__":
    unittest.main()
