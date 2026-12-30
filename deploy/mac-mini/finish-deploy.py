#!/usr/bin/env python3
"""Verify the live release, update installed Brand Folio skills, then retain images."""

import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import shlex
import stat
import subprocess
import sys
from zipfile import BadZipFile, ZipFile

sys.dont_write_bytecode = True
from bot_skills import fingerprint

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SSH = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "mac-mini"]
WORKER = (HERE / "bot_skills.py").read_text()
REMOTE = (HERE / "clean-after-deploy.sh").read_bytes()


def image(value):
    if not re.fullmatch(r"brand-hub-app:[a-f0-9]{8,40}", value):
        raise argparse.ArgumentTypeError("Expected brand-hub-app:<Git SHA>")
    return value


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def source(revision):
    # Match deploy/railway/package-agents.py. Never use uncommitted files.
    raw = git("archive", "--format=zip", revision + ":skills/brand-hub")
    with ZipFile(io.BytesIO(raw)) as archive:
        return {
            name: archive.read(name).decode()
            for name in archive.namelist()
            if name.endswith(".md")
        }


def verified_package(tag, response):
    revision, _, raw = response.partition(b"\n")
    revision = revision.decode("ascii")
    if not re.fullmatch("[0-9a-f]{40}", revision) or not revision.startswith(tag.split(":")[1]):
        raise ValueError("The live image revision does not match the requested tag")
    expected = source(revision)
    if "SKILL.md" not in expected or not expected["SKILL.md"].startswith("---\nname: brand-hub\n"):
        raise ValueError("Missing or unexpected Brand Folio skill")
    # Compare every entry with Git before sending any text to either host.
    # Do not unpack paths or execute any file from the download.
    with ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        names = {"brand-hub/" + name for name in expected}
        if len(entries) != len(names) or set(archive.namelist()) != names:
            raise ValueError("The live ZIP does not match the committed file list")
        for entry in entries:
            content = expected[entry.filename[len("brand-hub/"):]].encode()
            if (
                stat.S_ISLNK(entry.external_attr >> 16)
                or entry.file_size != len(content)
                or archive.read(entry) != content
            ):
                raise ValueError("The live ZIP does not match the committed skill")
    return revision, expected, hashlib.sha256(raw).hexdigest()


def known_versions(revision, previous):
    # Include the newer checkout on a rollback. A missing history fails safe:
    # unrecognized local customizations require an explicit reconciliation.
    refs = [revision, "HEAD"]
    if previous:
        refs.append(previous.split(":")[1])
    commits = git("log", "--format=%H", *refs, "--", "skills/brand-hub").decode()
    known = set()
    for item in commits.splitlines():
        files = source(item)
        known.add(fingerprint(files))
        # Also recognize the official standalone download. Upgrade these
        # installations to the full bundle so relative links work.
        refs_text = "\n".join(files[k] for k in sorted(files) if "/" in k)
        known.add(fingerprint({"SKILL.md": files["SKILL.md"] + "\n" + refs_text}))
    return sorted(known)


def read_release(tag):
    return subprocess.check_output(
        SSH + [f"sh -s -- {tag} --package"], input=REMOTE)


def run_worker(remote, files, known, apply):
    print(("Mac mini" if remote else "Build Mac") + (" · sync" if apply else " · check"), flush=True)
    command = ["/usr/bin/python3", "-I", "-c", WORKER]
    if remote:
        command = SSH + [shlex.join(command)]
    data = json.dumps(dict(files=files, known=known, apply=apply)).encode()
    result = subprocess.run(command, input=data)
    if not apply and result.returncode == 3:
        return True
    result.check_returncode()
    return False


def finish(tag, previous, mode, commit=None):
    if tag == previous:
        raise ValueError("The rollback tag must differ from the live tag")
    response = read_release(tag)
    revision, files, digest = verified_package(tag, response)
    print(f"Verified Brand Folio {revision}, {len(files)} skill files", flush=True)
    known = known_versions(revision, previous)
    # Preflight both machines before changing either. An interrupted update
    # is safe to retry: a matching installation is never rewritten.
    pending = [host for host in (True, False) if run_worker(host, files, known, False)]
    if mode == "check":
        return 3 if pending else 0
    for host in pending:
        run_worker(host, files, known, True)
    if pending:
        for host in (True, False):
            if run_worker(host, files, known, False):
                raise ValueError("A bot still has an outdated skill. Retry synchronization.")
    if mode == "sync" or commit:
        if read_release(tag) != response:
            raise ValueError("Release changed during synchronization. Check the live image.")
    if commit:
        commit()
    if mode != "sync":
        cmd = f"BRAND_HUB_SKILL_SHA256={digest} sh -s -- {tag} {previous or ''}"
        subprocess.run(SSH + [cmd], input=REMOTE, check=True)
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=image)
    parser.add_argument("previous", type=image, nargs="?")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--check", action="store_const", const="check", dest="mode",
                        help="read only, exit 3 for pending updates")
    action.add_argument("--sync-only", action="store_const", const="sync", dest="mode",
                        help="update bot skills without image cleanup")
    args = parser.parse_args()
    try:
        sys.exit(finish(args.image, args.previous, args.mode))
    except subprocess.CalledProcessError as error:
        sys.exit(f"Deployment step failed (exit {error.returncode}). Check the output above.")
    except (OSError, ValueError, BadZipFile, RuntimeError) as error:
        sys.exit(str(error))
