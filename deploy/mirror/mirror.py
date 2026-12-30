"""Copies the listed plugins' latest packages to the mirror on AtomGit, for servers that can't reach GitHub
(docs/design/plugins/install.md#镜像). Run every few hours on a server of the maintainer's by nexttodo-mirror.timer, with
no GitHub account: the website says which release is the latest, and the API, 60 calls an hour for an address, is
asked of a new one alone. Each package is checked by the SHA-256 GitHub tells, and goes in a release of its own, tagged
`<owner>--<repo>--<tag>` and named `<id> <tag>`. The latest two of each plugin are kept, none of one off the list. What
GitHub says of them, with the list and the blocklist, goes in an index of each run's, signed for servers to take it from
there: `index` in a release tagged by the six hours the run is of, as a file on AtomGit can't be written over."""

import base64
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from http.client import HTTPException
from pathlib import Path
from urllib.parse import quote, unquote

GITHUB = "https://github.com"
GITHUB_API = "https://api.github.com"
LIST = "https://raw.githubusercontent.com/JunieXD/nexttodo-plugins/main/"
MIRROR = "https://api.atomgit.com/api/v5/repos/JunieXD/nexttodo-plugins"
KEPT = 2
# As the servers take: a bigger package isn't installed.
MOST = 20 * 1024 * 1024
# The API's calls of the hour left to a NextTodo at the same address, as it leaves them itself (crates/server/src/github.rs).
SPARED = 32
# The key's, in the signature as in its public half (deploy/mirror.sh).
KEY_ID = b"nt-index"
# An index is of so many seconds, as the timer goes, and the last three days' are kept, as old as servers take one
# (`INDEX_EVERY` in crates/server/src/github.rs).
EVERY = 6 * 3600
INDEXES = 12
# A character more of what changed than a server keeps, which cuts it off (`MAX_NOTES` in crates/server/src/plugins.rs).
NOTES = 10_001


class Later(Exception):
    """GitHub gives no more for now: the next run goes on from there."""


class Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


def ask(url, method="GET", headers=None, body=None, stay=False):
    """The status, the headers and the body `url` answers with, whatever the status; `stay`, not going on to where it sends."""
    req = urllib.request.Request(url, data=body, method=method, headers={"User-Agent": "nexttodo-mirror", **(headers or {})})
    try:
        with urllib.request.build_opener(*([Stay] if stay else [])).open(req, timeout=60) as res:
            return res.status, res.headers, res.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def github(url, **asked):
    """As `ask`; where GitHub turns it away, fails or can't be reached, the run ends rather than asking on."""
    try:
        status, headers, said = ask(url, **asked)
    except (OSError, HTTPException) as e:
        raise Later(f"GitHub can't be reached ({url}: {e})") from e
    if status == 429 or status >= 500:
        raise Later(f"GitHub answers {status} ({url})")
    return status, headers, said


def atomgit(token, path, method="GET", body=None):
    """What AtomGit's API answers for `path`, asked again later where it is asked too often."""
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    data = json.dumps(body).encode() if body else None
    status, _, said = ask(MIRROR + path, method, headers, data)
    if status == 429:
        time.sleep(60)
        status, _, said = ask(MIRROR + path, method, headers, data)
    if status >= 400:
        raise RuntimeError(f"AtomGit {method} {path}: {status} {said[:200].decode(errors='replace')}")
    return json.loads(said) if said else None


def mirrored(token):
    """The mirror's releases, the latest first."""
    found, page = [], 1
    while page:
        some = atomgit(token, f"/releases?per_page=100&page={page}")
        found += some
        page = page + 1 if len(some) == 100 else 0
    return sorted(found, key=lambda r: r["created_at"], reverse=True)


def name(plugin, tag):
    return f"{plugin.replace('/', '--')}--{tag}"


def latest(plugin):
    """The tag of `plugin`'s latest release, which the website goes to, from an old name of its repository too; none without
    a release."""
    url = f"{GITHUB}/{plugin}/releases/latest"
    for _ in range(3):
        status, headers, _ = github(url, method="HEAD", stay=True)
        if status == 404:
            return None
        if status >= 400:
            raise RuntimeError(f"its latest release: {status}")
        url = headers.get("Location", "")
        if "/releases/tag/" in url:
            return unquote(url.split("/releases/tag/")[1])
        if not url.endswith("/releases/latest"):
            return None
    return None


def package(plugin):
    """What GitHub says of `plugin`'s latest release, as the index has it, none without a package to mirror; and how many of
    the API's calls are left."""
    status, headers, said = github(f"{GITHUB_API}/repos/{plugin}/releases/latest", headers={"Accept": "application/vnd.github+json"})
    if status == 403:
        raise Later("GitHub's API gives no more this hour")
    if status != 200:
        raise RuntimeError(f"its latest release by the API: {status}")
    release = json.loads(said)
    # One uploaded before GitHub kept the SHA-256 has none to be checked by.
    zips = (a for a in release["assets"] if a["name"] == "plugin.zip" and a["size"] <= MOST and a["digest"])
    zipped = next(zips, None)
    found = zipped and {
        "tag": release["tag_name"],
        "published_at": release["published_at"],
        "notes": (release["body"] or "")[:NOTES],
        "url": zipped["browser_download_url"],
        "digest": zipped["digest"],
    }
    return found, int(headers["X-RateLimit-Remaining"])


def release(token, at, about, file, data, made=False):
    """Puts `data` as `file` in a release tagged `at`, named and described `about`, `made` already or not."""
    if not made:
        try:
            atomgit(token, "/tags", "POST", {"refs": "main", "tag_name": at})
        except RuntimeError as e:
            # There already, where a run stopped before the release was made; were it not, the release would be refused.
            print(e)
        atomgit(token, "/releases", "POST", {"tag_name": at, "name": about[0], "body": about[1]})
    # To the address AtomGit gives for it, with the headers it gives.
    to = atomgit(token, f"/releases/{quote(at, safe='')}/upload_url?file_name={file}")
    status, _, said = ask(to["url"], "PUT", to["headers"], data)
    if status >= 400:
        raise RuntimeError(f"uploading {at}: {status} {said[:200].decode(errors='replace')}")


def copy(token, plugin, found, made):
    """Puts `plugin`'s package `found` in its release, `made` already where a run stopped before its file was in."""
    tag = found["tag"]
    status, _, zipped = github(found["url"])
    if status != 200 or f"sha256:{hashlib.sha256(zipped).hexdigest()}" != found["digest"]:
        raise RuntimeError(f"{tag}'s plugin.zip is not what GitHub says it is ({status})")
    release(token, name(plugin, tag), (f"{plugin} {tag}", f"{GITHUB}/{plugin}/releases/tag/{tag}"), "plugin.zip", zipped, made)
    print(f"mirrored {plugin} {tag}")


def sign(data):
    """The Ed25519 signature on `data`, by the key that is on this server alone."""
    with tempfile.NamedTemporaryFile() as f:
        f.write(data)
        f.flush()
        key = Path(os.environ["CREDENTIALS_DIRECTORY"]) / "key"
        return subprocess.run(["openssl", "pkeyutl", "-sign", "-rawin", "-inkey", key, "-in", f.name], capture_output=True, check=True).stdout


def signed(body):
    """`body` after the four lines of minisign's signature on it."""
    signature, about = sign(hashlib.blake2b(body).digest()), b"NextTodo plugins"
    lines = [
        b"untrusted comment: signature of the plugins' index",
        base64.b64encode(b"ED" + KEY_ID + signature),
        b"trusted comment: " + about,
        base64.b64encode(sign(signature + about)),
    ]
    return b"\n".join([*lines, body])


def publish(token, have, said):
    """Puts the index of what is `said` on the mirror, in place of one of these hours that `have` has."""
    now = int(time.time())
    of = time.strftime("%Y-%m-%dT%H", time.gmtime(now // EVERY * EVERY))
    at = f"index-{of}"
    if at in have:
        atomgit(token, f"/tags/{at}", "DELETE")
    body = json.dumps({"made": now, **said}, ensure_ascii=False, separators=(",", ":")).encode()
    release(token, at, (f"index {of}", "The plugins' list, blocklist and latest releases as GitHub had them."), "index", signed(body))
    print(f"index of {len(said['latest'])} plugins, {len(body)} bytes")


def main():
    token = (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "token").read_text().strip()
    lists = {}
    for file in ("plugins.json", "blocked.json"):
        status, _, said = ask(LIST + file)
        if status != 200:
            sys.exit(f"{file} can't be read: {status}")
        lists[file] = said.decode()
    plugins = [p["id"] for p in json.loads(lists["plugins.json"])["plugins"]]
    # Taken for an empty one, a list not read would have all the mirror dropped below.
    if not plugins:
        sys.exit("the list is empty")
    kept_in = Path(os.environ["STATE_DIRECTORY"]) / "latest.json"
    # What GitHub says of each plugin's latest package, which the mirror has.
    known = json.loads(kept_in.read_text()) if kept_in.exists() else {}
    said = {plugin: found for plugin, found in known.items() if plugin in plugins}
    # Whether each release has its file.
    have = {r["tag_name"]: any(a["name"] == "plugin.zip" for a in r["assets"]) for r in mirrored(token)}
    failed = []
    for plugin in plugins:
        time.sleep(1)
        try:
            tag = latest(plugin)
            if tag is None:
                said.pop(plugin, None)
                continue
            if have.get(name(plugin, tag)) and said.get(plugin, {}).get("tag") == tag:
                continue
            found, left = package(plugin)
            if found and not have.get(name(plugin, found["tag"])):
                copy(token, plugin, found, made=name(plugin, found["tag"]) in have)
            if found:
                said[plugin] = found
            else:
                said.pop(plugin, None)
            if left <= SPARED:
                raise Later(f"{left} of the API's calls are left this hour")
        except Later as e:
            print(f"{e}; the rest next time")
            break
        except (RuntimeError, OSError, HTTPException) as e:
            failed.append(f"{plugin}: {e}")
    try:
        publish(token, have, {"list": lists["plugins.json"], "blocked": lists["blocked.json"], "latest": said})
    except (RuntimeError, OSError, HTTPException, subprocess.CalledProcessError) as e:
        failed.append(f"the index: {e}")
    # Whole or not at all: one cut short would stop every run after.
    part = kept_in.with_suffix(".part")
    part.write_text(json.dumps(said, ensure_ascii=False))
    part.replace(kept_in)
    # AtomGit deletes a release only with its tag. One still without its file is none of those kept: the index has the one before.
    kept = {}
    for r in mirrored(token):
        plugin = r["name"].split(" ")[0]
        if kept.get(plugin, 0) >= (INDEXES if plugin == "index" else KEPT if plugin in plugins else 0):
            atomgit(token, f"/tags/{quote(r['tag_name'], safe='')}", "DELETE")
            print(f"dropped {r['name']}")
        elif plugin == "index" or any(a["name"] == "plugin.zip" for a in r["assets"]):
            kept[plugin] = kept.get(plugin, 0) + 1
    if failed:
        sys.exit("\n".join(failed))


if __name__ == "__main__":
    main()
