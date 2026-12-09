#!/bin/sh
set -eu

node_version=$(cat .node-version)
case "$(uname -m)" in
    x86_64) node_arch=x64 ;;
    aarch64|arm64) node_arch=arm64 ;;
    *) echo "Unsupported Jenkins architecture: $(uname -m)" >&2; exit 1 ;;
esac

archive="node-v${node_version}-linux-${node_arch}.tar.xz"
release_url="https://nodejs.org/dist/v${node_version}"
tools_dir="$PWD/.jenkins-tools"
mkdir -p "$tools_dir"
download_dir=$(mktemp -d "$tools_dir/download.XXXXXX")
trap 'rm -rf "$download_dir"' EXIT

cd "$download_dir"
curl -fsSLO "$release_url/$archive"
curl -fsSLO "$release_url/SHASUMS256.txt"
awk -v file="$archive" '$2 == file { print }' SHASUMS256.txt | sha256sum --check
mkdir node
tar -xJf "$archive" -C node --strip-components=1

export PATH="$download_dir/node/bin:$PATH"
cd "$tools_dir/.."
npm install --global --prefix "$download_dir/node" "$(node -p "require(\"./package.json\").packageManager")"
node --version
pnpm --version
rm -rf "$tools_dir/node"
mv "$download_dir/node" "$tools_dir/node"
