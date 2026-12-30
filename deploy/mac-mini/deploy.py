#!/usr/bin/env python3
"""Build, test and deploy Brand Folio from the build Mac to the Mac mini."""

import argparse
from contextlib import contextmanager, ExitStack
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import select
import shlex
import subprocess
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
spec = importlib.util.spec_from_file_location("finish", HERE / "finish-deploy.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
SSH = [*release.SSH[:-1], "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
       release.SSH[-1]]
PATH = "export PATH=$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH; "


def log(message):
    print(message, flush=True)


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def verify_checkout(revision, production):
    require(not release.git("status", "--porcelain"), "Use a clean checkout")
    require(release.git("rev-parse", "HEAD").decode().strip() == revision, "HEAD changed")
    if production:
        ref = release.git("ls-remote", "--exit-code", "origin", "refs/heads/main").split()
        require(ref == [revision.encode(), b"refs/heads/main"],
                "Only the current origin/main commit can be deployed")


def artifact_hashes(revision):
    files = release.source(revision)
    standalone = files["SKILL.md"] + "\n" + "\n".join(
        files[k] for k in sorted(files) if "/" in k)
    cli = release.git("show", revision + ":apps/cli/brandhub.mjs")
    return dict(cli=hashlib.sha256(cli).hexdigest(),
                standalone=hashlib.sha256(standalone.encode()).hexdigest())


def pipeline(commands, env):
    # Check every producer, including git archive and docker save.
    with ExitStack() as stack:
        processes = []
        pipe = None
        try:
            for idx, cmd in enumerate(commands):
                last = idx == len(commands) - 1
                proc = stack.enter_context(subprocess.Popen(
                    cmd, env=env, cwd=ROOT, stdin=pipe, stdout=None if last else subprocess.PIPE))
                processes.append(proc)
                if pipe is not None:
                    pipe.close()
                pipe = proc.stdout
            for proc in reversed(processes):
                require(proc.wait() == 0, f"{proc.args[0]} failed in release pipeline")
        finally:
            for proc in processes:
                if proc.poll() is None:
                    proc.terminate()


@contextmanager
def build(revision):
    name = "brand-hub-ship-" + secrets.token_hex(6)
    tag = "brand-hub-app:" + revision[:8]
    root = Path.home() / ".colima" / name
    require(not root.exists(), "Colima profile already exists")
    env = dict(os.environ, DOCKER_CONTEXT="colima-" + name)
    for key in ("DOCKER_HOST", "DOCKER_DEFAULT_PLATFORM", "BUILDX_BUILDER"):
        env.pop(key, None)
    log(f"Building {revision} in temporary Colima profile {name}")
    try:
        subprocess.run(["colima", "start", name, "--activate=false", "--runtime", "docker",
                        "--arch", "aarch64", "--cpus", "4", "--memory", "9", "--disk", "42"],
                       check=True)
        subprocess.run(["docker", "pull", "--platform=linux/arm64", "postgres:17-alpine"],
                       check=True, env=env)
        pipeline([["git", "archive", revision],
                  ["docker", "build", "--platform=linux/arm64", "--label",
                   "org.opencontainers.image.revision=" + revision, "-t", tag, "-"]], env)
        fmt = '{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
        info = subprocess.check_output(
            ["docker", "image", "inspect", "-f", fmt, tag], env=env).decode().split()
        require(info[1:] == ["linux/arm64", revision], "Wrong built image or revision")
        log(f"Testing {tag} {info[0]}")
        subprocess.run([HERE / "test-image.sh", tag], env=env, cwd=ROOT, check=True)
        yield dict(tag=tag, id=info[0], revision=revision, **artifact_hashes(revision)), env
    finally:
        if root.exists():
            log(f"Removing temporary build profile {name}")
            subprocess.run(["colima", "delete", "--data", "--force", name], check=True)


def transfer(tag, env):
    log(f"Transferring tested image {tag} to mac-mini")
    pipeline([["docker", "save", tag], ["gzip", "-1"],
              SSH + [PATH + "exec docker --context colima-brand-hub load"]], env)


class Host:
    def __init__(self):
        worker = (HERE / "release_host.py").read_text()
        command = PATH + "exec " + shlex.join(["/usr/bin/python3", "-I", "-u", "-c", worker])
        self.proc = subprocess.Popen(SSH + [command], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     start_new_session=True, bufsize=0)

    def send(self, action, **fields):
        self.proc.stdin.write((json.dumps(dict(action=action, **fields)) + "\n").encode())

    def read(self, *expected, timeout=300):
        require(select.select([self.proc.stdout], [], [], timeout)[0],
                "Mac mini timeout. Check release status with --check")
        line = self.proc.stdout.readline()
        require(line, "SSH disconnected. Verify the running release with --check")
        msg = json.loads(line)
        require(msg.get("event") in expected, msg.get("reason", "Unexpected Mac mini response"))
        return msg

    def close(self):
        # EOF before the commit acknowledgement tells the Mac mini to revert.
        self.proc.stdin.close()
        try:
            self.proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            self.proc.terminate()
            self.proc.wait(timeout=10)
        finally:
            self.proc.stdout.close()


@contextmanager
def locked_host():
    host = Host()
    try:
        hello = host.read("ready")
        active = hello["image"]
        release.image(active["tag"])
        if hello.get("reserve"):
            release.image(hello["reserve"])
        hashes = artifact_hashes(active["revision"])
        require(all(active[key] == value for key, value in hashes.items()),
                "Installed CLI or served skill does not match the live Git revision")
        yield host, active, hello.get("reserve")
    finally:
        host.close()


def finalize(host, old, new, reserve):
    """Keep automatic rollback armed up to verified skill sync, never during pruning."""
    state = host.read("healthy", "rolled_back", timeout=600)
    confirmed = False
    requested = False

    def commit():
        nonlocal state, requested, confirmed
        requested = True
        host.send("commit")
        state = host.read("committed", "rolled_back")
        require(state["event"] == "committed", "Final smoke check failed")
        confirmed = True
        log("Application and bot skills verified. Beginning image retention.")

    try:
        if state["event"] == "healthy":
            log("Smoke checks passed. Verifying downloads and synchronizing skills.")
            release.finish(new["tag"], old["tag"], None, commit=commit)
            return
    except BaseException as error:
        if confirmed:
            raise RuntimeError("New release is healthy. Retry finish-deploy.py for cleanup.") from error
        if state["event"] != "rolled_back":
            # A lost response to commit is ambiguous. Never issue a second
            # decision that could race a successfully committed release.
            if requested:
                raise
            host.send("rollback")
            state = host.read("rolled_back", timeout=600)
        log(f"Final verification failed ({type(error).__name__})")
    finally:
        if confirmed:
            host.send("finish")
    log(f'Automatic rollback verified: {old["tag"]}. Cause: {state["reason"]}')
    try:
        release.finish(old["tag"], reserve, None)
    finally:
        host.send("finish")
    raise RuntimeError("Release failed. Previous application and skills restored.")


def deploy(revision, before):
    with build(revision) as (new, env):
        verify_checkout(revision, True)
        with locked_host() as (host, current, reserve):
            require(current == before, "The running version changed during build")
            require(new["tag"] != current["tag"], "Refusing to overwrite the active tag")
            transfer(new["tag"], env)
            verify_checkout(revision, True)
            host.send("start", image=new)
            log("Backup directory " + host.read("backup")["path"])
            host.read("prepared", timeout=3600)
            verify_checkout(revision, True)
            log("Database and uploads backups verified. Switching the app service.")
            host.send("switch")
            finalize(host, current, new, reserve)
    log(f'Deployed and verified {new["tag"]} {new["id"]}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="read-only live readiness and skills")
    group.add_argument("--build-only", action="store_true", help="build and test HEAD locally, then discard")
    group.add_argument("--deploy", action="store_true", help="release the authorized origin/main commit")
    args = parser.parse_args()
    revision = release.git("rev-parse", "HEAD").decode().strip()
    if not args.check:
        verify_checkout(revision, args.deploy)
    if args.build_only:
        with build(revision) as (image, _):
            log(f'Build and tests passed for {image["id"]}')
        return 0
    with locked_host() as (host, current, reserve):
        log(f'Live checks passed for {current["tag"]} {current["id"]}')
        try:
            if args.check:
                return release.finish(current["tag"], reserve, "check")
            if current["revision"] == revision:
                log("This revision is already running. Verifying the existing deployment.")
                return release.finish(current["tag"], reserve, None)
            release.finish(current["tag"], reserve, "check")
        finally:
            host.send("start")
    deploy(revision, current)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except subprocess.CalledProcessError as error:
        sys.exit(f"Deployment stopped: {error.cmd[0]} exited with {error.returncode}")
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"Deployment stopped: {error}")
