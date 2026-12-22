"""tools/bump_version.py run on copies of the committed files."""
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
HEAD = "# Changelog\n\nIntro.\n\n"


class BumpVersion(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        for name in ("sw.js", "index.html"):
            shutil.copy(ROOT / name, self.dir / name)

    def bump(self, log, *args):
        (self.dir / "CHANGELOG.md").write_text(log, encoding="utf-8")
        r = subprocess.run([sys.executable, str(ROOT / "tools/bump_version.py"), "--date", "2026-12-22", *args],
                           cwd=self.dir, check=True, capture_output=True, text=True)
        return r.stdout.strip(), (self.dir / "CHANGELOG.md").read_text(encoding="utf-8")

    def test_unreleased_becomes_the_entry_everywhere(self):
        version, log = self.bump(HEAD + "## [Unreleased]\n\n### Added\n- X\n\n## [0.2.11]\n\n- old\n")
        self.assertEqual(version, "2026-12-22.1")
        self.assertEqual(log, HEAD + "## [2026-12-22.1]\n\n### Added\n- X\n\n## [0.2.11]\n\n- old\n")
        self.assertIn("const CACHE_VERSION = 'dekiru-nihongo-v2026-12-22.1';", (self.dir / "sw.js").read_text(encoding="utf-8"))
        self.assertIn(">v2026-12-22.1</span>", (self.dir / "index.html").read_text(encoding="utf-8"))

    def test_second_release_of_the_day_uses_the_title(self):
        version, log = self.bump(HEAD + "## [2026-12-22.1]\n\n- a\n", "--title", "Fix Y")
        self.assertEqual(version, "2026-12-22.2")
        self.assertIn("## [2026-12-22.2]\n\n### Changed\n- Fix Y\n\n## [2026-12-22.1]", log)

    def test_the_app_can_read_the_stamped_heading(self):
        version, log = self.bump((ROOT / "CHANGELOG.md").read_text(encoding="utf-8"))
        app = (ROOT / "js/app.js").read_text(encoding="utf-8")
        pattern = re.search(r"\.match\(/(\^##.*?)/m\)", app).group(1)
        self.assertEqual(re.search(pattern, log, re.M).group(1), version)


if __name__ == "__main__":
    unittest.main()
