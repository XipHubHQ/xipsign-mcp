#!/bin/bash
# Publishes this repository's listing, server.json, in the MCP Registry, as the version it names.
#
#   bash scripts/publish.sh [--check] <key file>
#
# Run it from a clone of this repository at the commit to publish, on Linux on x86-64. The key file
# holds the ed25519 private key, as PEM, whose public half is the proof this script pins: the one
# line the domain the listing's name is under shows at
# https://<domain>/.well-known/mcp-registry-auth. Only its owner may read the file.
#
# With --check it makes every read the publish makes but one, opening the key, and publishes
# nothing: it reads the key file's mode and no more, signs in nowhere, and says so when every check
# has passed. Without it, it publishes.
#
# - It sends a copy of the listing, and refuses unless the copy is the listing this script pins,
#   byte for byte. Every address it checks is read from that copy.
# - It refuses unless what the listing points to is live:
#   - the server, which asks a request with no token for one;
#   - the server's protected resource metadata;
#   - the site and the icons;
#   - the public repository.
# - It refuses unless the key's file is there and only its owner can read it, the key's public half
#   is the proof this script pins (a publish alone, since --check never opens the key), the domain
#   shows that proof, and the registry doesn't have this version yet.
# - It fetches the registry's own publisher into a folder of its own in /tmp. It runs it only if
#   it's the pinned release, byte for byte, and installs nothing. It has it check the listing, and
#   with --check it stops there.
# - Nothing of the caller's environment but PATH and HOME reaches what it runs, and no function the
#   caller exported stands in for a command. The key goes from its file to the publisher's sign-in
#   alone, and is never printed or traced.
# - It reads the listing back from the registry every 5 seconds, for up to 2 minutes.
# - It signs out and removes the folder on any exit.
#
# Before running it, see that the server's tools include start_envelope, which the description
# names: the server lists its tools only to a request with a token, so this script can't.
set -euo pipefail
# Nothing is traced, whatever the caller's shell turned on, so the key never is.
set +x

# A token or a key the caller's shell holds stays there: nothing this runs inherits it.
for each in $(compgen -e); do
  case $each in PATH | HOME) ;; *) export -n "$each" ;; esac
done
# A function the caller's shell exported is defined here too, and would run in place of the command
# it is named for. None is defined by this script yet, so each one now is the caller's.
for each in $(compgen -A function); do
  unset -f "$each"
done

registry=https://registry.modelcontextprotocol.io
root=$(dirname "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")")
listing=$root/server.json
listing_sha256=401614007d09fc446d747aaf06995bc7cf65750b4cd22e51f884166bca2e47f9
# The one line https://xipsign.com/.well-known/mcp-registry-auth shows, which is public: the public
# half of the key the registry's sign-in is made with.
proof='v=MCPv1; k=ed25519; p=F9TT2T0IHFhZ8et7DQefoKQR0zM1TKBey11dX1JWJ/o='

publisher_version=v1.8.23
archive=mcp-publisher_linux_amd64.tar.gz
release=https://github.com/modelcontextprotocol/registry/releases/download/$publisher_version
archive_sha256=d338561760933e87af6dfce4673b0b9e76d2bb7b954f8d090a9285a77a2d449c

refuse() {
  echo "Refused: $1" >&2
  exit 1
}

check=no
if [ "${1-}" = --check ]; then
  check=yes
  shift
fi
[ $# -eq 1 ] || refuse "give the key's file: bash scripts/publish.sh [--check] <key file>"
key_file=$1
[ "$(uname -s) $(uname -m)" = "Linux x86_64" ] ||
  refuse "the pinned publisher runs on Linux on x86-64, and this is $(uname -s) on $(uname -m)."
for tool in base64 curl jq openssl readlink sha256sum stat tar timeout xxd; do
  command -v "$tool" > /dev/null || refuse "$tool isn't installed."
done

# sha256 <file>: the file's sha256 alone.
sha256() {
  sha256sum "$1" | cut -d ' ' -f 1
}

# answers <code> <address> [curl's options]: refuses unless the address answers with that HTTP code.
# curl reads no .curlrc (-q), so the caller's settings can't change what's checked.
answers() {
  local want=$1 address=$2 got
  shift 2
  got=$(curl -q -s -o /dev/null -m 20 -w '%{http_code}' "$@" "$address" || true)
  [ "$got" = "$want" ] || refuse "$address answers $got, not $want."
  echo "Checked: $address answers $got."
}

folder=$(mktemp -d /tmp/xipsign-registry.XXXXXX)
signed_in=no
finish() {
  status=$?
  # A second stop doesn't cut the clean-up short.
  trap '' INT TERM HUP
  if [ "$signed_in" = yes ]; then
    publisher logout || echo "The publisher couldn't sign out."
  fi
  command rm -f "$folder/$archive" "$folder/mcp-publisher" "$folder/server.json" \
    "$folder/.config/mcp-publisher/token.json"
  for each in "$folder/.config/mcp-publisher" "$folder/.config" "$folder"; do
    if [ -d "$each" ]; then rmdir "$each" || echo "This folder stays: $each"; fi
  done
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM HUP

# publisher <arguments>: the registry's publisher, run in the folder and held to a minute. Its home
# is the folder, so it keeps its sign-in there and nowhere else.
publisher() {
  (cd "$folder" && HOME=$folder timeout 60 ./mcp-publisher "$@")
}

# The copy is what's checked and sent, so a change to the file while this runs can't go out.
cp "$listing" "$folder/server.json" 2> /dev/null || refuse "there's no listing at $listing."
[ "$(sha256 "$folder/server.json")" = "$listing_sha256" ] ||
  refuse "$listing isn't the listing this script is pinned to."

# value <jq filter> <what>: one value of the copy, a string that isn't empty. jq's home is the
# folder, so no ~/.jq of the caller's changes what it reads.
value() {
  HOME=$folder jq -er "($1) | strings | select(length > 0)" "$folder/server.json" ||
    refuse "the listing has no $2."
}

name=$(value .name "name") || exit 1
version=$(value .version "version") || exit 1
domain=$(value '.name | split("/")[0] | split(".") | reverse | join(".")' "domain") || exit 1
encoded=$(value '.name | @uri' "name") || exit 1
encoded_version=$(value '.version | @uri' "version") || exit 1
remote=$(value 'select(.remotes | length == 1) | .remotes[0]
  | select(.type == "streamable-http") | .url' "one streamable-http server") || exit 1
metadata=$(value '.remotes[0].url | capture("^(?<origin>https://[^/?#]+)(?<path>[^?#]*)$")
  | .origin + "/.well-known/oauth-protected-resource" + .path' "https server") || exit 1
website=$(value .websiteUrl "website") || exit 1
repository=$(value .repository.url "repository") || exit 1
echo "Checked: the listing is the pinned one, $name $version."

# What the listing points to. Signed out, the server answers 401 and says where to sign in.
answers 401 "$remote" -X POST \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"listing-check","version":"1.0.0"}}}'
answers 200 "$metadata"
answers 200 "$website"
icons=0
while IFS= read -r icon; do
  answers 200 "$icon"
  icons=$((icons + 1))
done < <(HOME=$folder jq -r '.icons[]?.src' "$folder/server.json")
[ "$icons" -gt 0 ] || refuse "the listing has no icon."
answers 200 "$repository"

# The key's file, read by stat alone: it is there, its owner may read it, and no one else may do
# anything with it.
[ -f "$key_file" ] || refuse "the key isn't at $key_file."
[[ $(stat -L -c %a "$key_file") =~ ^[4-7]00$ ]] || refuse "the key's file can be read by others."
echo "Checked: the key's file is there, and only its owner can read it."

# The key itself is opened for a publish alone. Its public half must be the proof this script pins.
# Neither half of the key is printed.
if [ "$check" = no ]; then
  [ "$(openssl pkey -in "$key_file" -text_pub -noout 2> /dev/null | head -n 1)" = "ED25519 Public-Key:" ] ||
    refuse "the key isn't an ed25519 private key."
  half=$(openssl pkey -in "$key_file" -pubout -outform DER | tail -c 32 | base64) ||
    refuse "the key couldn't be read."
  [ "v=MCPv1; k=ed25519; p=$half" = "$proof" ] ||
    refuse "the key's public half isn't the proof this script pins."
  echo "Checked: the key's public half is the pinned proof."
fi

# The domain's line, asked for as the registry asks: no redirect is followed.
seen=$(curl -q -s -m 10 -w ' %{http_code}' -A 'mcp-registry/1.0' -H 'Accept: text/plain' \
  "https://$domain/.well-known/mcp-registry-auth" | tr -d '\r\n' || true)
[ "$seen" = "$proof 200" ] ||
  refuse "$domain doesn't show the pinned proof at https://$domain/.well-known/mcp-registry-auth."
echo "Checked: $domain shows the pinned proof."

got=$(curl -q -s -o /dev/null -m 20 -w '%{http_code}' \
  "$registry/v0.1/servers/$encoded/versions/$encoded_version" || true)
case $got in
  404) echo "Checked: the registry doesn't have $name $version yet." ;;
  200) refuse "the registry already has $name $version. If this ran before, it worked." ;;
  *) refuse "the registry answers $got, so it didn't say whether it has $name $version." ;;
esac

curl -q -s -f -L -m 120 -o "$folder/$archive" "$release/$archive" ||
  refuse "the publisher couldn't be fetched."
[ "$(sha256 "$folder/$archive")" = "$archive_sha256" ] || refuse "the publisher isn't the pinned release."
tar -xzf "$folder/$archive" -C "$folder" mcp-publisher ||
  refuse "the publisher's archive holds no publisher."
echo "Checked: the publisher is the registry's own $publisher_version."

publisher validate server.json || refuse "the publisher doesn't take the listing."

if [ "$check" = yes ]; then
  echo "Checked: every read the publish makes, but the key's contents. Nothing was signed in or published."
  exit 0
fi

# The publisher takes the key as 64 hex characters. It goes to the sign-in in its environment
# alone, never on a command line.
key=$(openssl pkey -in "$key_file" -outform DER | tail -c 32 | xxd -p -c 64) ||
  refuse "the key couldn't be read."
[[ $key =~ ^[0-9a-f]{64}$ ]] || refuse "the key isn't 64 hex characters."
signed_in=yes
(cd "$folder" && MCP_PRIVATE_KEY=$key HOME=$folder timeout 60 \
  ./mcp-publisher login http --domain "$domain") || refuse "the sign-in to the registry failed."
unset key

if ! publisher publish server.json; then
  echo "The publish didn't finish. Run this again: it says whether the registry has it."
  exit 1
fi

for _ in $(seq 1 24); do
  if curl -q -s -f -m 20 "$registry/v0.1/servers/$encoded/versions/$encoded_version" |
    HOME=$folder jq -e --arg name "$name" --arg version "$version" \
      '.server.name == $name and .server.version == $version
        and ._meta["io.modelcontextprotocol.registry/official"].status == "active"
        and ._meta["io.modelcontextprotocol.registry/official"].isLatest == true' \
      > /dev/null 2>&1; then
    echo "Listed: $name $version is in the MCP Registry, read back at $(date -u +%FT%TZ)."
    exit 0
  fi
  sleep 5
done
echo "Published, but the registry didn't show $name $version as its latest within 2 minutes."
exit 1
