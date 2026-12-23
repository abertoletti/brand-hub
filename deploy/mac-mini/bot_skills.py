"""Reconcile existing Orca installations. Runs unchanged on both hosts."""

import ctypes
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile


def fingerprint(files):
    encoded = json.dumps(files, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(encoded).hexdigest()


def installations(root):
    # Orca normally aliases .agents/skills and .claude/skills to skills.
    # Do not recurse into backups, other projects or shared, global skills.
    if not root.exists():
        return []
    if root.is_symlink() or not root.is_dir():
        raise ValueError(f"Unexpected bots directory: {root}")
    found = set()
    for bot in root.iterdir():
        if bot.name.startswith(".") or bot.is_symlink() or not bot.is_dir():
            continue
        paths = {
            bot / prefix / "skills" / "brand-hub"
            for prefix in ("", ".agents", ".claude", ".codex")
        }
        for path in paths:
            if not os.path.lexists(path):
                continue
            target = path.resolve(strict=True)
            if target not in paths or not target.is_dir():
                raise ValueError(f"Refusing external skill link: {path}")
            found.add(target)
    return sorted(found)


def contents(directory):
    files = {}
    for path in directory.rglob("*"):
        if path.is_symlink() or not (path.is_dir() or path.is_file()):
            raise ValueError(f"Unexpected link or special file: {path}")
        if path.is_file() and path.name != ".DS_Store":
            if path.suffix != ".md":
                raise ValueError(f"Unmanaged file in skill: {path}")
            files[path.relative_to(directory).as_posix()] = path.read_bytes().decode()
    return files


def exchange(first, second):
    # Both names must exist on the same filesystem. Readers always have
    # one complete directory, even if a bot starts during the replacement.
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "darwin":
        result = libc.renamex_np(os.fsencode(first), os.fsencode(second), 2)  # RENAME_SWAP
    else:
        # Linux CI: renameat2(AT_FDCWD, ..., AT_FDCWD, ..., RENAME_EXCHANGE)
        result = libc.renameat2(-100, os.fsencode(first), -100, os.fsencode(second), 2)
    if result:
        err = ctypes.get_errno()
        raise OSError(err, os.strerror(err), str(first))


def replace(target, old, files):
    # Stage outside skill discovery. Keep the previous tree as a private
    # backup only on change. Never delete an exchanged tree on failure.
    prefix = f".brand-hub-skill-{fingerprint(old)[:8]}."
    base = Path(tempfile.mkdtemp(prefix=prefix, dir=target.parent.parent))
    stage = base / "brand-hub"
    keep = False
    try:
        stage.mkdir(mode=0o700)
        for name, text in files.items():
            path = stage / name
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with path.open("xb") as f:
                f.write(text.encode())
        if contents(stage) != files or contents(target) != old:
            raise ValueError(f"Stale installation or incomplete staging: {target}")
        # If interrupted across the swap, err on the side of keeping both.
        keep = True
        try:
            exchange(stage, target)
        except OSError:
            keep = False
            raise
        try:
            if contents(target) != files or contents(stage) != old:
                raise ValueError(f"Verification failed: {target}")
        except Exception:
            exchange(stage, target)
            keep = False
            raise
        return stage
    finally:
        if not keep:
            shutil.rmtree(base)


def sync(root, files, known, apply=False):
    if "SKILL.md" not in files or any(
        not name.endswith(".md")
        or "\\" in name
        or any(part in ("", ".", "..") for part in name.split("/"))
        for name in files
    ):
        raise ValueError("Invalid skill manifest")
    targets = installations(root)
    changes = []
    for target in targets:
        old = contents(target)
        if old == files:
            print(f"Current: {target}")
        elif fingerprint(old) not in known:
            raise ValueError(f"Unrecognized or locally edited skill, preserved: {target}")
        else:
            changes.append((target, old))
    for target, old in changes:
        if apply:
            backup = replace(target, old, files)
            print(f"Updated: {target} (previous: {backup})")
        else:
            print(f"Pending: {target}")
    print(f"{len(targets)} installations, {len(changes)} {'updated' if apply else 'pending'}")
    return len(changes)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        data = json.load(sys.stdin)
        pending = sync(Path.home() / ".orca/bots", data["files"], data["known"], data["apply"])
        if pending and not data["apply"]:
            sys.exit(3)
    except (OSError, ValueError, RuntimeError) as error:
        sys.exit(str(error))
