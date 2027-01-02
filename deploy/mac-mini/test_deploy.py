"""Exercise the actual release handshake in a disposable HOME with synthetic services."""

import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import deploy
import release_host as remote


def image(n):
    return {
        "tag": "brand-hub-app:" + n * 8,
        "revision": n * 40,
        "id": "sha256:" + n * 64,
        "cli": hashlib.sha256(("cli-" + n).encode()).hexdigest(),
        "standalone": hashlib.sha256(("skill-" + n).encode()).hexdigest(),
    }


OLD, NEW = image("1"), image("2")


class ReleaseTransaction(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.root = self.home / "Services/brand-hub"
        self.root.mkdir(parents=True)
        self.env = self.root / ".env"
        self.original = (b'OTHER="preserve me"\nBRAND_HUB_APP_IMAGE=brand-hub-app:11111111\n'
                         b"BRAND_HUB_PUBLIC_URL=https://example.test\n")
        self.env.write_bytes(self.original)
        self.active = self.root / "active"
        self.active.write_text("1")
        for name in ("compose.local.yaml", "compose.mac-mini.yaml"):
            (self.root / name).write_text("fixture")
        self.cli = self.home / ".local/bin/brandhub"
        self.cli.parent.mkdir(parents=True)
        self.cli.write_text("cli-1")
        self.stub("Services/brand-hub/bh", r"""
case "$1" in
  ps) echo abcd1234abcd;;
  exec)
    if [ "$4" = pg_restore ]; then
      test "$(cat)" = fixture && test ! -f bad-dump || exit 1
    else
      echo fixture
    fi;;
  up)
    test "$*" = "up -d --no-deps --no-build --pull never app"
    sed -n 's/^BRAND_HUB_APP_IMAGE=brand-hub-app:\(.\).*/\1/p' .env > active
    cat active >> switches
    if [ -f fail-switch ] && [ "$(cat active)" = 2 ]; then exit 1; fi;;
  *) exit 5;;
esac""")
        self.stub("bin/docker", r"""
n=$(cat active)
case "$1" in
  image)
    if [ "$2" = ls ]; then echo brand-hub-app:11111111; exit; fi
    n=$(echo "$5" | cut -c15)
    printf 'sha256:%064d linux/arm64 %040d\n' 0 0 | tr 0 "$n";;
  inspect)
    case "$3" in
      *State.Running*) printf 'true brand-hub-app:%08d sha256:%064d\n' 0 0 | tr 0 "$n";;
      *Mounts*) echo '[{"Destination":"/uploads","Type":"volume","RW":true,"Name":"files"},{"Destination":"/run/brand-hub-stores","Type":"bind","RW":false,"Source":"stores"}]';;
      *State.Health*) echo healthy;;
      *) exit 6;;
    esac;;
  exec)
    if [ "$3" = tar ]; then tar -czf - compose.local.yaml; exit; fi
    test -f "http-ready-$n"
    echo '[{"name":"backend","pm2_env":{"status":"online"}},{"name":"frontend","pm2_env":{"status":"online"}},{"name":"orchestrator","pm2_env":{"status":"online"}}]';;
  *) exit 7;;
esac""")
        self.stub("bin/curl", r"""
for url in "$@"; do :; done
n=$(cat active)
case "$url" in
  */api/) touch "http-ready-$n";;
  */hub/) printf '\n302 %s/auth/login' "${url%/hub/}"; exit;;
  */auth) printf '\n307 %s/login' "$url"; exit;;
  */oauth-protected-resource/*) echo '{"resource":"https://example.test/mcp-oauth-dynamic"}';;
  */oauth-authorization-server/*) echo '{"issuer":"https://example.test/mcp-oauth-dynamic","token_endpoint":"https://example.test/api/oauth/token"}';;
  */brandhub.mjs) printf 'cli-%s' "$n";;
  */SKILL.md) printf 'skill-%s' "$n";;
esac
printf '\n200 '""")
        self.stub("GrowthAnalyst/bin/brandhub", r"""
if [ "$(cat active)" = 2 ] && [ -f bad-mcp ]; then exit 1; fi
case "$1" in
  status) echo '{"keyId":"fixture","tools":["brandStatus","brandList"]}';;
  tools) echo '[{"name":"brandList"},{"name":"brandStatus"}]';;
  *) exit 8;;
esac""")
        shell = ["env", "-i", f"HOME={self.home}", f"PATH={self.home}/bin:/usr/bin:/bin", "sh", "-c"]
        # Use only the fixture executables. No connection to SSH or Docker.
        with patch.object(deploy, "SSH", shell), patch.object(deploy, "PATH", ""):
            self.host = deploy.Host()
        self.addCleanup(self.host.close)
        self.assertEqual(self.host.read("ready")["image"], OLD)

    def stub(self, name, body):
        path = self.home / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/sh\nset -eu\n" + body + "\n")
        path.chmod(0o700)

    def older_backups(self):
        backups = self.root / "backups"
        for name in ("pre-deploy-00000000-old", "saved-by-hand"):
            (backups / name).mkdir(parents=True)
            (backups / name / "db.dump").write_text("fixture")
        outside = self.home / "outside"
        outside.mkdir()
        (outside / "db.dump").write_text("fixture")
        (backups / "pre-deploy-link").symlink_to(outside)
        return backups

    def start(self):
        self.host.send("start", image=NEW)
        self.folder = Path(self.host.read("backup")["path"])
        self.host.read("prepared")
        self.host.send("switch")

    def state(self):
        return json.loads((self.folder / "release.json").read_text())["state"]

    def assert_restored(self):
        self.assertEqual(self.state(), "rolled_back")
        self.assertEqual(self.env.read_bytes(), self.original)
        self.assertEqual(self.active.read_text().strip(), "1")
        self.assertEqual(self.cli.read_text(), "cli-1")
        self.assertEqual((self.root / "switches").read_text().split(), ["2", "1"])

    def test_commit_after_checks_and_verified_backup(self):
        backups = self.older_backups()
        self.start()
        self.host.read("healthy")
        self.assertEqual(self.cli.read_text(), "cli-2")
        self.assertEqual(self.env.read_bytes(), self.original.replace(b"11111111", b"22222222"))
        self.assertEqual((self.folder / "env.before").read_bytes(), self.original)
        self.assertEqual((self.folder / "brandhub.before").read_text(), "cli-1")
        self.assertEqual(self.folder.stat().st_mode & 0o077, 0)
        subprocess.run(["shasum", "-a", "256", "-c", "SHA256SUMS"], cwd=self.folder,
                       check=True, stdout=subprocess.DEVNULL)
        self.host.send("commit")
        self.host.read("committed")
        self.assertTrue((backups / "pre-deploy-00000000-old").exists())
        self.host.send("finish")
        self.assertEqual(self.host.proc.wait(timeout=10), 0)
        self.assertEqual(self.state(), "committed")
        self.assertEqual({p.name for p in backups.iterdir()},
                         {self.folder.name, "saved-by-hand", "pre-deploy-link"})
        self.assertTrue((self.home / "outside/db.dump").exists())

    def test_unverified_backup_never_switches(self):
        (self.root / "bad-dump").touch()
        self.host.send("start", image=NEW)
        self.host.read("backup")
        self.host.read("failed")
        self.assertFalse((self.root / "switches").exists())
        self.assertEqual(self.env.read_bytes(), self.original)

    def test_wrong_image_id_never_switches(self):
        self.host.send("start", image=dict(NEW, id=OLD["id"]))
        self.host.read("failed")
        self.assertFalse((self.root / "switches").exists())

    def test_disconnect_before_switch_does_not_change_env(self):
        self.host.send("start", image=NEW)
        self.host.read("backup")
        self.host.read("prepared")
        self.host.proc.stdin.close()
        self.host.read("failed")
        self.assertEqual(self.env.read_bytes(), self.original)
        self.assertFalse((self.root / "switches").exists())

    def test_compose_failure_rolls_back(self):
        (self.root / "fail-switch").touch()
        self.start()
        self.host.read("rolled_back")
        self.assert_restored()

    def test_disconnected_ssh_rolls_back_without_controller(self):
        self.start()
        self.host.read("healthy")
        self.host.proc.stdin.close()
        self.host.read("rolled_back")
        self.assert_restored()

    def test_failed_mcp_after_skill_sync_reverts_before_commit(self):
        self.start()
        self.host.read("healthy")
        (self.root / "bad-mcp").touch()
        self.host.send("commit")
        self.host.read("rolled_back")
        self.assert_restored()

    def test_failed_sync_rolls_back_and_reconciles_old_skills(self):
        backups = self.older_backups()
        self.start()
        with patch.object(deploy.release, "finish", side_effect=[ValueError("skill"), 0]) as sync:
            with self.assertRaisesRegex(RuntimeError, "Previous application"):
                deploy.finalize(self.host, OLD, NEW, None)
            sync.assert_called_with(OLD["tag"], None, None)
        self.assertEqual(self.host.proc.wait(timeout=10), 0)
        self.assert_restored()
        self.assertTrue((backups / "pre-deploy-00000000-old/db.dump").exists())

    def test_failed_cleanup_keeps_verified_release(self):
        def finish(*args, commit):
            commit()
            raise OSError("cleanup")

        self.start()
        with patch.object(deploy.release, "finish", side_effect=finish):
            with self.assertRaisesRegex(RuntimeError, "cleanup"):
                deploy.finalize(self.host, OLD, NEW, None)
        self.assertEqual(self.state(), "committed")
        self.assertEqual(self.active.read_text().strip(), "2")
