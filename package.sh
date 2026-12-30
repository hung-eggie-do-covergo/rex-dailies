#!/bin/zsh
# Makes dist/rex-dailies-macos-arm64.tar.gz: the program and the skill, with no path of this Mac inside.
set -e; cd "$(dirname "$0")"; name=rex-dailies; out=dist/$name-macos-arm64.tar.gz
RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=$PWD=/$name" cargo build --release --locked --target aarch64-apple-darwin --target-dir target/package
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
cp target/package/aarch64-apple-darwin/release/$name "$work/"; mkdir "$work/skill"; cp -R skill/$name "$work/skill/"
[ ! -f LICENSE ] || cp LICENSE "$work/"
find "$work" -name .DS_Store -delete; codesign --verify "$work/$name"
if grep -raE "$HOME|$PWD|$(id -un)" "$work" > /dev/null; then echo "A path of this Mac is in the package" >&2; exit 1; fi
mkdir -p dist; COPYFILE_DISABLE=1 tar --no-xattrs --uid 0 --gid 0 --uname '' --gname '' -czf $out -C "$work" $(ls "$work")
tar tzvf $out; shasum -a 256 $out
