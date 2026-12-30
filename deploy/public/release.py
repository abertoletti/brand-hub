#!/usr/bin/env python3
"""Build, test and release Brand Folio from the build Mac to the public server.

The private installation on the Mac mini has its own script and is never touched.
"""

import argparse
import os
from pathlib import Path
import shlex
import subprocess
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / "deploy/mac-mini"))
from deploy import build, log, pipeline, release, require, verify_checkout  # noqa: E402

FOLDER = "brand-hub"
FILES = ["compose.yaml", "Caddyfile", "nginx.conf", "env.example", "setup.sh", "backup.sh"]
# Runs on the server. The previous image comes back if the new one is not healthy.
SWITCH = """set -eu
cd "$HOME/{folder}"
files="{files}"
new={tag}
old=$(sed -n 's/^BRAND_HUB_APP_IMAGE=//p' .env)
use() {{ sed "s|^BRAND_HUB_APP_IMAGE=.*|BRAND_HUB_APP_IMAGE=$1|" .env > .env.new && chmod 600 .env.new && mv .env.new .env; }}
start() {{ docker compose up -d --wait --wait-timeout 420; }}
if [ -n "$old" ] && [ -n "$(docker compose ps -q postgres)" ]; then sudo ./backup.sh </dev/null; fi
rm -rf previous && mkdir previous && cp -p $files previous/
cp -p next/* .
use "$new"
if ! start; then
  docker compose logs --tail 60 app >&2 || true
  if [ -n "$old" ]; then cp -p previous/* . && use "$old" && start && docker compose restart proxy && echo "Restored $old" >&2; fi
  exit 1
fi
# A replaced file is only mounted again when the container starts.
docker compose restart proxy
docker images brand-hub-app --format '{{{{.Repository}}}}:{{{{.Tag}}}}' | while read -r image; do
  [ "$image" = "$new" ] || [ "$image" = "$old" ] || docker rmi "$image" >/dev/null
done
echo "Running $new"
"""


def ssh(host, options):
    return ["ssh", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=15", *options, host]


def send_files(host, options, revision, folder):
    pipeline([["git", "archive", f"{revision}:deploy/public", *FILES],
              ssh(host, options) + [f"mkdir -p {folder} && tar -xf - -C {folder}"]], dict(os.environ))


def install(host, options, tag, env):
    remote = ssh(host, options)
    log(f"Transferring {tag} to {host}")
    pipeline([["docker", "save", tag], ["gzip", "-1"], remote + ["docker load"]], env)
    script = SWITCH.format(folder=FOLDER, files=" ".join(FILES), tag=shlex.quote(tag))
    subprocess.run(remote + ["sh -s"], input=script.encode(), check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host", help="SSH address of the public server")
    parser.add_argument("--identity", help="SSH key file")
    parser.add_argument("--files-only", action="store_true",
                        help="copy the server files of HEAD, before the first setup.sh")
    args = parser.parse_args()
    require("mac-mini" not in args.host, "This script only releases to the public server")
    options = ["-i", args.identity] if args.identity else []
    revision = release.git("rev-parse", "HEAD").decode().strip()
    verify_checkout(revision, production=not args.files_only)

    if args.files_only:
        send_files(args.host, options, revision, FOLDER)
        return log(f"Copied to ~/{FOLDER}. Now run there: sudo ./setup.sh <host name>")
    with build(revision) as (image, env):
        # The running version keeps its own files until the switch.
        send_files(args.host, options, revision, FOLDER + "/next")
        install(args.host, options, image["tag"], env)


if __name__ == "__main__":
    main()
