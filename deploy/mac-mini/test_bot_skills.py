"""Synthetic bot homes only. No running Brand Folio instance or Orca session required."""

import contextlib
import importlib.util
import io
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import bot_skills as skills


spec = importlib.util.spec_from_file_location("finish", Path(__file__).with_name("finish-deploy.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
HEADER = "---\nname: brand-hub\n---\n"
OLD = {"SKILL.md": HEADER + "Example", "references/old.md": "Remove on upgrade"}
NEW = {"SKILL.md": HEADER + "Current", "references/new.md": "New guide"}
KNOWN = {skills.fingerprint(version) for version in (OLD, NEW)}


class BotSkills(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(sandbox.cleanup)
        self.bots = Path(sandbox.name)
        self.skill = self.install("one/skills/brand-hub")
        self.other = self.install("two/.codex/skills/brand-hub")

    def install(self, relative):
        dst = self.bots / relative
        for name, body in OLD.items():
            path = dst / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(body)
        return dst

    def sync(self, files=NEW, apply=True):
        with contextlib.redirect_stdout(io.StringIO()):
            return skills.sync(self.bots, files, KNOWN, apply)

    def test_upgrade_all_aliases_once_and_rollback(self):
        for alias in (".claude", ".agents"):
            parent = self.bots / "one" / alias
            parent.mkdir()
            (parent / "skills").symlink_to(self.skill.parent)
        untouched = self.install("three/skills/another")
        self.assertEqual(self.sync(apply=False), 2)
        self.assertEqual(skills.contents(self.skill), OLD)
        self.assertEqual(self.sync(), 2)
        self.assertEqual(self.sync(), 0)
        self.assertEqual(skills.contents(self.skill), NEW)
        self.assertEqual(skills.contents(self.other), NEW)
        backups = list(self.bots.glob("one/.brand-hub-skill-*/brand-hub"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(skills.contents(backups[0]), OLD)
        self.assertTrue((self.bots / "one/.agents/skills").is_symlink())
        self.assertEqual(skills.contents(untouched), OLD)
        self.assertFalse((untouched.parent / "brand-hub").exists())
        self.assertEqual(self.sync(OLD), 2)
        self.assertEqual(skills.contents(self.skill), OLD)

    def test_preflight_leaves_local_edits_and_other_bots_intact(self):
        (self.other / "local.md").write_text("Personal notes")
        with self.assertRaisesRegex(ValueError, "locally edited"):
            self.sync()
        self.assertEqual(skills.contents(self.skill), OLD)
        self.assertEqual((self.other / "local.md").read_text(), "Personal notes")

    def test_external_links_and_bad_paths(self):
        with self.assertRaises(ValueError):
            self.sync({**NEW, "../elsewhere.md": "Skip"})
        (self.skill / "external.md").symlink_to(self.other / "SKILL.md")
        with self.assertRaises(ValueError):
            self.sync()
        (self.skill / "external.md").unlink()
        (self.bots / "three").mkdir()
        (self.bots / "three/skills").symlink_to(self.other.parent)
        with self.assertRaisesRegex(ValueError, "external skill"):
            self.sync()
        self.assertEqual(skills.contents(self.other), OLD)

    def test_post_swap_failure_restores_old_copy(self):
        read = skills.contents

        def fail_check(path):
            result = read(path)
            if path == self.skill and result == NEW:
                raise OSError("fixture")
            return result

        with patch.object(skills, "contents", side_effect=fail_check):
            with self.assertRaisesRegex(OSError, "fixture"):
                self.sync()
        self.assertEqual(skills.contents(self.skill), OLD)
        self.assertFalse(list(self.bots.glob("one/.brand-hub-skill-*")))


class Release(unittest.TestCase):
    """Run the actual worker processes and cleanup shell against two synthetic Macs."""

    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        tmp = stack.enter_context(tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent))
        build, self.mini = Path(tmp) / "build", Path(tmp) / "mini"
        self.targets = []
        for home in (self.mini, build):
            target = home / ".orca/bots/sample/skills/brand-hub"
            target.mkdir(parents=True)
            (target / "SKILL.md").write_text(OLD["SKILL.md"] + "\n" + OLD["references/old.md"])
            self.targets.append(target)
        self.tag = "brand-hub-app:22222222"
        self.revision = "2" * 40
        self.publish(NEW)
        self.cleaned = self.mini / "cleaned"
        self.stub("Services/brand-hub/bh", "echo fixture")
        self.stub("bin/colima", 'touch "$HOME/cleaned"')
        self.stub("bin/curl", 'case "$*" in *brand-hub.zip) cat "$HOME/skill.zip";; esac')
        self.stub("bin/docker", """
case "$*" in
  *Config.Image*) echo brand-hub-app:22222222;;
  *State.Running*) echo 'true example';;
  *image.revision*) printf '%040d\\n' 0 | tr 0 2;;
  'image inspect --format'*) echo example;;
  'image ls '*) printf 'now\\tbrand-hub-app:22222222\\n';;
  'image prune '*|'builder prune '*|'system df') exit 0;;
  *) exit 5;;
esac""")
        # Execute remote commands in a second HOME with no network or real Docker.
        local_shell = ["env", "-i", f"HOME={self.mini}", f"PATH={self.mini}/bin:/usr/bin:/bin", "sh", "-c"]
        stack.enter_context(patch.dict(os.environ, HOME=str(build)))
        stack.enter_context(patch.object(release, "SSH", local_shell))
        stack.enter_context(patch.object(release, "git", return_value=b"history"))
        stack.enter_context(patch.object(release, "source", side_effect=lambda rev: NEW if rev == self.revision else OLD))

    def stub(self, name, body):
        path = self.mini / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\nset -eu\n" + body + "\n")
        path.chmod(0o700)

    def publish(self, files):
        with ZipFile(self.mini / "skill.zip", "w") as archive:
            for name, body in files.items():
                archive.writestr("brand-hub/" + name, body)

    def test_release_checks_both_hosts_and_finishes_after_verification(self):
        self.assertEqual(release.finish(self.tag, None, "check"), 3)
        self.assertFalse(self.cleaned.exists())
        self.assertEqual(release.finish(self.tag, None, None), 0)
        self.assertTrue(self.cleaned.exists())
        for target in self.targets:
            self.assertEqual(skills.contents(target), NEW)
        self.cleaned.unlink()
        self.assertEqual(release.finish(self.tag, None, "sync"), 0)
        self.assertFalse(self.cleaned.exists())
        self.assertEqual(release.finish(self.tag, None, "check"), 0)

    def test_conflict_on_second_host_stops_before_first_write(self):
        (self.targets[1] / "SKILL.md").write_text("Local notes")
        with self.assertRaises(subprocess.CalledProcessError):
            release.finish(self.tag, None, None)
        self.assertIn("Example", (self.targets[0] / "SKILL.md").read_text())
        self.assertFalse(self.cleaned.exists())

    def test_release_switch_before_cleanup_is_detected(self):
        response = release.read_release(self.tag)
        self.publish(OLD)
        with patch.object(release, "read_release", return_value=response):
            with self.assertRaises(subprocess.CalledProcessError):
                release.finish(self.tag, None, None)
        self.assertFalse(self.cleaned.exists())

    def test_release_refuses_another_revision_and_bad_downloads(self):
        with self.assertRaises(ValueError):
            release.verified_package("brand-hub-app:11111111", release.read_release(self.tag))
        for files in (OLD, {**NEW, "SKILL.md": "Incorrect"}, {**NEW, "../file.md": "extra"}):
            self.publish(files)
            with self.assertRaises(ValueError):
                release.finish(self.tag, None, None)
        self.assertFalse(self.cleaned.exists())
