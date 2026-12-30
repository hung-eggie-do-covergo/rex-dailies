#!/bin/zsh
# Makes dist/rex-dailies-macos-arm64.tar.gz: the program, the skill and the licenses, with no path of this Mac inside.
set -e; setopt pipefail; cd "$(dirname "$0")"; name=rex-dailies; out=dist/$name-macos-arm64.tar.gz
RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=$PWD=/$name" cargo build --release --locked --target aarch64-apple-darwin --target-dir target/package
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
cp target/package/aarch64-apple-darwin/release/$name "$work/"; mkdir "$work/skill"; cp -R skill/$name "$work/skill/"
cp LICENSE "$work/"
# The program holds code of these crates and of Rust's standard library, whose licenses ask for their notices.
{
  echo "rex-dailies contains the following software."
  cargo tree --locked -e normal,no-proc-macro --target aarch64-apple-darwin --prefix none --format '{p}|{l}|{r}' | sed 's/ (\*)//' | sort -u | grep -v "^$name " | while IFS='|' read -r crate license link; do
    found=(${(f)"$(find $HOME/.cargo/registry/src/*/${crate/ v/-} -maxdepth 1 -type f | grep -iE '/(licen[cs]e|copying|copyright|notice|unlicense)[^/]*$' | sort)"})
    printf '\n\n======== %s (%s) %s\n' "$crate" "$license" "$link"; cat $found
  done
  printf '\n\n======== The Rust standard library (MIT OR Apache-2.0) https://github.com/rust-lang/rust\n'
  textutil -convert txt -stdout "$(rustc --print sysroot)/share/doc/rust/COPYRIGHT-library.html"
} > "$work/LICENSE-crates"
find "$work" -name .DS_Store -delete; codesign --verify "$work/$name"
if grep -raE "$HOME|$PWD|$(id -un)" "$work" > /dev/null; then echo "A path of this Mac is in the package" >&2; exit 1; fi
mkdir -p dist; COPYFILE_DISABLE=1 tar --no-xattrs --uid 0 --gid 0 --uname '' --gname '' -czf $out -C "$work" $(ls "$work")
tar tzvf $out; shasum -a 256 $out
