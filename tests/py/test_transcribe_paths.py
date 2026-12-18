"""Issue #3 / #9: tools/transcribe.py must find its inputs on a fresh clone.

A fresh clone has data/, audio/ and tools/ but no raw/ (git-ignored source
zips), no .venv and no work/. These tests build exactly that tree in a temp
dir (copying only tools/transcribe.py, whose ROOT is derived from its own
location) and run the real script against it. Needs only the standard library:
faster-whisper and ffmpeg are not required for any of these checks.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
SCRIPT = REPO / "tools" / "transcribe.py"


def lesson(*tracks, textless=True):
    items = [{"track": t, "textless": textless, "lines": []} for t in tracks]
    return {"sections": [{"items": items}]}


class FreshClone:
    """tmp/{tools/transcribe.py,data/,audio/}; nothing else."""

    def __init__(self):
        self.dir = Path(tempfile.mkdtemp(prefix="fresh-clone-"))
        (self.dir / "tools").mkdir()
        shutil.copy(SCRIPT, self.dir / "tools" / "transcribe.py")

    def cleanup(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def lesson(self, book, n, *tracks):
        d = self.dir / "data" / book
        d.mkdir(parents=True, exist_ok=True)
        (d / f"lesson_{n:02d}.json").write_text(json.dumps(lesson(*tracks)), encoding="utf-8")

    def audio(self, book, track):
        d = self.dir / "audio" / book
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{track}.mp3").write_bytes(b"ID3")

    def asr(self, book, track):
        d = self.dir / "data" / "asr" / book
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{track}.json").write_text('{"segments": []}', encoding="utf-8")

    def run(self, *args, path=None):
        env = dict(os.environ)
        if path is not None:
            env["PATH"] = path
        return subprocess.run([sys.executable, str(self.dir / "tools" / "transcribe.py"), *args],
                              cwd=self.dir, env=env, capture_output=True, text=True)


class FreshCloneTests(unittest.TestCase):
    def setUp(self):
        self.fc = FreshClone()
        self.addCleanup(self.fc.cleanup)

    def test_no_raw_venv_or_work_in_the_fixture(self):
        for name in ("raw", ".venv", "work"):
            self.assertFalse((self.fc.dir / name).exists())

    def test_list_finds_committed_audio_without_raw(self):
        self.fc.lesson("7024083", 1, "023")
        self.fc.audio("7024083", "023")
        r = self.fc.run("--list")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("7024083 023 ready", r.stdout)
        self.assertIn(str(self.fc.dir / "audio" / "7024083" / "023.mp3"), r.stdout)
        self.assertIn("1 target tracks, 1 pending", r.stdout)

    def test_list_does_not_need_faster_whisper_or_ffmpeg(self):
        self.fc.lesson("7024083", 1, "023")
        self.fc.audio("7024083", "023")
        r = self.fc.run("--list", path="")        # no ffmpeg on PATH
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("Traceback", r.stderr)

    def test_missing_audio_is_reported_as_no_source_not_a_crash(self):
        self.fc.lesson("7024083", 1, "023")
        r = self.fc.run("--list")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("7024083 023 no-source", r.stdout)
        self.assertIn("1 target tracks, 0 pending", r.stdout)

    def test_existing_transcript_is_done_and_nothing_runs(self):
        self.fc.lesson("7024083", 1, "023")
        self.fc.audio("7024083", "023")
        self.fc.asr("7024083", "023")
        r = self.fc.run()                          # would need ffmpeg/Whisper if it tried
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("No pending tracks.", r.stdout)

    def test_pending_without_ffmpeg_exits_with_a_message_not_a_traceback(self):
        self.fc.lesson("7024083", 1, "023")
        self.fc.audio("7024083", "023")
        r = self.fc.run(path="")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("ffmpeg is required", r.stderr)
        self.assertNotIn("Traceback", r.stderr)

    def test_intermediate_book_tracks_come_from_committed_audio(self):
        self.fc.audio("7024085", "12")
        self.fc.audio("7024085", "3")
        r = self.fc.run("--list", "--book", "7024085")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("7024085 12 ready", r.stdout)
        self.assertIn("7024085 3 ready", r.stdout)

    def test_book_and_track_filters(self):
        self.fc.lesson("7024083", 1, "023", "024")
        self.fc.lesson("7024084", 1, "001")
        for b, t in (("7024083", "023"), ("7024083", "024"), ("7024084", "001")):
            self.fc.audio(b, t)
        r = self.fc.run("--list", "--book", "7024083", "--track", "024")
        self.assertIn("7024083 024 ready", r.stdout)
        self.assertNotIn("023", r.stdout)
        self.assertNotIn("7024084", r.stdout)

    def test_committed_audio_wins_over_raw(self):
        self.fc.lesson("7024083", 1, "023")
        self.fc.audio("7024083", "023")
        raw = self.fc.dir / "raw" / "7024083_audio01" / "x"
        raw.mkdir(parents=True)
        (raw / "023.mp3").write_bytes(b"ID3")
        r = self.fc.run("--list")
        self.assertIn(str(self.fc.dir / "audio" / "7024083" / "023.mp3"), r.stdout)

    def test_raw_is_only_a_fallback_when_audio_is_missing(self):
        self.fc.lesson("7024083", 1, "023")
        raw = self.fc.dir / "raw" / "7024083_audio01" / "x"
        raw.mkdir(parents=True)
        (raw / "023.mp3").write_bytes(b"ID3")
        r = self.fc.run("--list")
        self.assertIn("7024083 023 ready", r.stdout)
        self.assertIn("raw", r.stdout)

    def test_invalid_track_ids_are_skipped_so_paths_cannot_escape(self):
        self.fc.lesson("7024083", 1, "../../evil", "023")
        self.fc.audio("7024083", "023")
        r = self.fc.run("--list")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("skipping invalid track id", r.stdout)
        self.assertIn("1 target tracks, 1 pending", r.stdout)


class RealRepoTests(unittest.TestCase):
    """The committed repo itself must be runnable as a fresh clone."""

    def test_checkout_has_no_git_ignored_inputs_required(self):
        # Run against a copy of only the inputs (no data/asr/, so every target
        # shows as pending rather than done), so a developer's own raw/ and
        # .venv/ cannot mask a regression.
        tmp = Path(tempfile.mkdtemp(prefix="repo-copy-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        (tmp / "tools").mkdir()
        shutil.copy(SCRIPT, tmp / "tools" / "transcribe.py")
        for d in ("data", "audio"):
            shutil.copytree(REPO / d, tmp / d, ignore=shutil.ignore_patterns("lessons", "align", "particles", "variants",
                                                                             "labeled", "diar", "asr"),
                            symlinks=True)
        r = subprocess.run([sys.executable, str(tmp / "tools" / "transcribe.py"), "--list"],
                           cwd=tmp, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("no-source", r.stdout, "a target track has no audio/ source")
        self.assertRegex(r.stdout, r"(\d+) target tracks, \1 pending")


if __name__ == "__main__":
    unittest.main()
