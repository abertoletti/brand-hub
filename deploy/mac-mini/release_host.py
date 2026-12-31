"""Mac mini side of deploy.py. Streamed over SSH, never installed as a service."""

import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import select
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import urlsplit


ROOT = Path.home() / "Services/brand-hub"
ENV = ROOT / ".env"
CLI = Path.home() / ".local/bin/brandhub"
PROBE = Path.home() / "GrowthAnalyst/bin/brandhub"
LOCAL = "http://127.0.0.1:4007"
IMAGE = re.compile(r"brand-hub-app:[a-f0-9]{8,40}")
DEPENDENCIES = ("postgres", "redis", "temporal")


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*cmd, timeout=30, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, cwd=None):
    # Never relay Compose diagnostics, PM2 environments, CLI credentials or data.
    result = subprocess.run(cmd, stdin=stdin, stdout=stdout, stderr=subprocess.PIPE,
                            timeout=timeout, cwd=cwd)
    require(result.returncode == 0, f"{Path(cmd[0]).name} {cmd[1]} failed ({result.returncode})")
    return result.stdout


def inspect(container, field):
    return run("docker", "inspect", "--format", field, container).decode().strip()


def env_value(name):
    lines = re.findall(r"^" + name + r"=(.*)$", ENV.read_text(), re.M)
    require(len(lines) == 1, f"Expected exactly one {name} assignment")
    return lines[0].strip().strip('"').strip("'")


def atomic(path, data, mode):
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".release-")
    try:
        with os.fdopen(fd, "wb") as stream:
            os.fchmod(fd, mode)
            stream.write(data)
            stream.flush()
            os.fsync(fd)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def switch_tag(expected, target):
    # Match the exact current tag and preserve every unrelated byte, including
    # environment changes made since the backup. Never source the env file.
    require(IMAGE.fullmatch(target) and env_value("BRAND_HUB_APP_IMAGE") == expected,
            "Image selection changed during deploy")
    data = ENV.read_bytes()
    pattern = rb"(?m)^(BRAND_HUB_APP_IMAGE=[ '\"\t]*)" + re.escape(expected.encode()) + rb"(?=[ '\"\t]*\r?$)"
    data, count = re.subn(pattern, lambda m: m[1] + target.encode(), data)
    require(count == 1, "Cannot safely edit BRAND_HUB_APP_IMAGE")
    atomic(ENV, data, 0o600)


def identity(tag):
    require(IMAGE.fullmatch(tag), "Unexpected Brand Folio image tag")
    fmt = '{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
    fields = run("docker", "image", "inspect", "-f", fmt, tag).decode().strip().split()
    require(len(fields) == 3 and fields[1] == "linux/arm64"
            and re.fullmatch("sha256:[0-9a-f]{64}", fields[0])
            and re.fullmatch("[0-9a-f]{40}", fields[2])
            and fields[2].startswith(tag.split(":")[1]), "Invalid image architecture or revision")
    return dict(tag=tag, id=fields[0], revision=fields[2])


def container(service):
    cid = run("./bh", "ps", "-q", service).decode().strip()
    require(re.fullmatch("[a-f0-9]{12,64}", cid), f"{service} is not running")
    return cid


def app_state(image):
    app = container("app")
    expected = f'true {image["tag"]} {image["id"]}'
    require(inspect(app, "{{.State.Running}} {{.Config.Image}} {{.Image}}") == expected,
            "Unexpected running app")
    require(env_value("BRAND_HUB_APP_IMAGE") == image["tag"], "Stale image selection")
    mounts = {m["Destination"]: m for m in json.loads(inspect(app, "{{json .Mounts}}"))}
    uploads = mounts.get("/uploads", {})
    stores = mounts.get("/run/brand-hub-stores", {})
    require(uploads.get("Type") == "volume" and uploads.get("RW") and
            stores.get("Type") == "bind" and not stores.get("RW"), "Unexpected data mounts")
    deps = {name: container(name) for name in DEPENDENCIES}
    for service, cid in deps.items():
        require(inspect(cid, "{{.State.Health.Status}}") == "healthy", f"{service} unhealthy")
    return app, (deps, uploads["Name"], stores["Source"])


def digest(data):
    return hashlib.sha256(data).hexdigest()


def get(url, redirect=False):
    data = run("curl", "-q", "-fsS", "--max-time", "8", "--max-filesize", "2097152",
               "-w", "\n%{http_code} %{redirect_url}", url)
    body, _, status = data.rpartition(b"\n")
    if redirect:
        require(status.decode().split("?")[0] == "302 " + url[:-5] + "/auth/login",
                "Unexpected login redirect")
    else:
        require(status == b"200 ", "Unexpected HTTP response")
    return body


def smoke(image, runtime):
    app, active = app_state(image)
    require(active == runtime, "Dependencies or mounts changed")
    public = env_value("BRAND_HUB_PUBLIC_URL").rstrip("/")
    origin = urlsplit(public)
    require(origin.scheme == "https" and origin.hostname and not origin.username
            and not origin.path and not origin.query and not origin.fragment,
            "Invalid public origin")
    for base in (LOCAL, public):
        get(base + "/api/")
        get(base + "/auth/login")
        get(base + "/hub/", redirect=True)
        path = "/mcp-oauth-dynamic"
        resource = json.loads(get(base + "/.well-known/oauth-protected-resource" + path))
        auth = json.loads(get(base + "/.well-known/oauth-authorization-server" + path))
        require(resource.get("resource") == auth.get("issuer") == public + path
                and auth.get("token_endpoint") == public + "/api/oauth/token",
                "Unexpected OAuth metadata")
    # Query PM2 only after HTTP readiness. A CLI call during Prisma startup
    # can otherwise start a daemon before the container's own pm2-runtime.
    processes = json.loads(run("docker", "exec", app, "pm2", "jlist"))
    online = {p["name"] for p in processes if p["pm2_env"]["status"] == "online"}
    require(online == {"backend", "frontend", "orchestrator"}, "PM2 processes not ready")
    cli = get(public + "/hub/static/brandhub.mjs")
    skill = get(public + "/hub/static/SKILL.md")
    require(digest(cli) == image["cli"] and digest(skill) == image["standalone"],
            "Published CLI or standalone skill differs from Git")
    # Only the existing agent launcher knows the path to its private key.
    status = json.loads(run(str(PROBE), "status"))
    tools = json.loads(run(str(PROBE), "tools"))
    require(status.get("keyId") and {"brandList", "brandStatus"} <= set(status["tools"])
            and sorted(status["tools"]) == sorted(t["name"] for t in tools),
            "Authenticated MCP discovery failed")
    return cli


def wait_ready(image, runtime, seconds=150):
    deadline = time.monotonic() + seconds
    while True:
        try:
            return smoke(image, runtime)
        except (RuntimeError, ValueError, subprocess.TimeoutExpired):
            if time.monotonic() >= deadline:
                raise
            time.sleep(3)


def file_hash(path):
    result = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def backup(folder, app, old):
    for src, name in [(ENV, "env.before"), (CLI, "brandhub.before")]:
        shutil.copyfile(src, folder / name)
    for name in ("bh", "compose.local.yaml", "compose.mac-mini.yaml"):
        shutil.copyfile(ROOT / name, folder / name)
    (folder / "rollback.tag").write_text(old["tag"] + "\n")
    db = folder / "db.dump"
    with db.open("xb") as f:
        run("./bh", "exec", "-T", "postgres", "sh", "-ec",
            'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"', stdout=f, timeout=900)
    with db.open("rb") as f:
        run("./bh", "exec", "-T", "postgres", "pg_restore", "-f", "/dev/null",
            stdin=f, timeout=900)
    uploads = folder / "uploads.tgz"
    with uploads.open("xb") as f:
        run("docker", "exec", app, "tar", "-czf", "-", "-C", "/uploads", ".",
            stdout=f, timeout=900)
    with gzip.open(uploads, "rb") as f:
        with tarfile.open(fileobj=f, mode="r|") as archive:
            require(sum(1 for _ in archive) > 0, "Empty uploads archive")
        while f.read(1024 * 1024):
            pass
    hashes = [f"{file_hash(p)}  {p.name}\n" for p in sorted(folder.iterdir())]
    (folder / "SHA256SUMS").write_text("".join(hashes))
    run("shasum", "-a", "256", "-c", "SHA256SUMS", timeout=900, cwd=folder)


def keep_last_backup(folder):
    # Each one holds credentials and a full database copy. Only folders made by
    # this script are removed, never one that an operator saved or linked here.
    for other in folder.parent.glob("pre-deploy-*"):
        if other != folder and other.is_dir() and not other.is_symlink():
            shutil.rmtree(other)


def send(event, **fields):
    print(json.dumps(dict(event=event, **fields)), flush=True)


def receive(action, timeout):
    require(select.select([sys.stdin], [], [], timeout)[0], "Controller timed out")
    line = sys.stdin.readline()
    require(line, "Controller disconnected")
    message = json.loads(line)
    require(message.get("action") == action, "Release cancelled by controller")
    return message


def up():
    run("./bh", "up", "-d", "--no-deps", "--no-build", "--pull", "never", "app",
        timeout=150)


def restore(old, new, runtime, folder):
    # Never reset the database or uploads. Recreate only the app container.
    require(identity(old["tag"])["id"] == old["id"], "Rollback image changed")
    if env_value("BRAND_HUB_APP_IMAGE") != old["tag"]:
        switch_tag(new["tag"], old["tag"])
    try:
        if file_hash(CLI) != old["cli"]:
            original = (folder / "brandhub.before").read_bytes()
            require(file_hash(CLI) == new["cli"] and digest(original) == old["cli"],
                    "CLI changed outside this release")
            atomic(CLI, original, 0o755)
    finally:
        # A concurrent client edit must not prevent restoring the app.
        up()
    wait_ready(old, runtime)


def deploy(old, new, runtime, folder):
    def record(state):
        data = dict(state=state, before=old, candidate=new)
        atomic(folder / "release.json", json.dumps(data, indent=2).encode(), 0o600)

    record("switching")
    try:
        switch_tag(old["tag"], new["tag"])
        up()
        cli = wait_ready(new, runtime)
        require(file_hash(CLI) == old["cli"], "Installed CLI changed during release")
        if old["cli"] != new["cli"]:
            atomic(CLI, cli, 0o755)
        send("healthy")
        # The controller validates the whole ZIP and updates both hosts. EOF
        # or loss of the SSH connection before its acknowledgement is a veto.
        receive("commit", 240)
        require(file_hash(CLI) == new["cli"], "Installed CLI verification failed")
        smoke(new, runtime)
        record("committed")
    except BaseException as error:
        try:
            restore(old, new, runtime, folder)
        except BaseException as rollback_error:
            record("rollback_failed")
            raise RuntimeError(f"Rollback could not be verified. Inspect {folder}: "
                               + reason(rollback_error)) from rollback_error
        record("rolled_back")
        send("rolled_back", reason=reason(error))
        return False
    send("committed")
    return True


def reason(error):
    # Other exceptions may include command arguments, configuration or data.
    return str(error) if type(error) is RuntimeError else type(error).__name__


def session():
    require(not ENV.is_symlink() and not CLI.is_symlink(), "Unexpected configuration link")
    old = identity(env_value("BRAND_HUB_APP_IMAGE"))
    app, runtime = app_state(old)
    old["cli"] = file_hash(CLI)
    old["standalone"] = digest(get(LOCAL + "/hub/static/SKILL.md"))
    smoke(old, runtime)
    tags = run("docker", "image", "ls", "--format", "{{.Repository}}:{{.Tag}}",
               "brand-hub-app").decode().splitlines()
    reserve = next((t for t in tags if t != old["tag"] and IMAGE.fullmatch(t)), None)
    send("ready", image=old, reserve=reserve)
    request = receive("start", 1800)
    new = request.get("image")
    if not new:
        return
    require(old["tag"] != new["tag"], "Refusing to overwrite the active image")
    require(identity(new["tag"]) == {k: new[k] for k in ("id", "revision", "tag")},
            "Loaded image does not match the tested image")
    backups = ROOT / "backups"
    backups.mkdir(mode=0o700, exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix="pre-deploy-" + new["revision"][:8] + "-", dir=backups))
    send("backup", path=str(folder))
    backup(folder, app, old)
    send("prepared")
    receive("switch", 90)
    require(app_state(old) == (app, runtime) and file_hash(CLI) == old["cli"],
            "Release baseline changed during backup")
    require(identity(old["tag"])["id"] == old["id"], "Rollback image unavailable")
    committed = deploy(old, new, runtime, folder)
    # Keep the host lock during image retention, outside the rollback boundary.
    receive("finish", 300)
    if committed:
        keep_last_backup(folder)


if __name__ == "__main__":
    os.umask(0o077)
    os.chdir(ROOT)
    os.environ["DOCKER_CONTEXT"] = "colima-brand-hub"
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    try:
        with open("bh", "rb") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            session()
    except BlockingIOError:
        send("failed", reason="Another release is running")
        sys.exit(1)
    except Exception as error:
        send("failed", reason=reason(error))
        sys.exit(1)
