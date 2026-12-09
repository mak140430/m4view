"""Builds what other users install: dist/m4view/ with

  extension/   load it in Chrome (chrome://extensions, Developer mode, Load unpacked)
  helper/      run `python3 install.py` in it once (registers the local helper for this user)

and dist/m4view-<version>.zip with both. For publishing:

  dist/store/m4view-<version>-chrome-web-store.zip   upload this to the Chrome Web Store (or Edge Add-ons):
      the extension without the manifest "key" (stores assign their own id) and without remote fonts
  dist/store/m4view-helper-<version>.zip             the helper, published with the GitHub release v<version>
  dist/store/install-helper.py                         the one-command installer the setup guide shows: it
      downloads that helper zip from the release, checks its SHA-256 (written in at build time) and registers it

  python3 tools/build_extension.py

Publish both dist/store helper files as assets of the GitHub release v<version> (the guide links them by that tag).

The viewer and core are copied as they are: the same code the dev server serves.
"""
import hashlib
import json
import os
import re
import shutil
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = "mak140430/m4view"   # where releases are published (extension/setup.js links the same)
OUT = os.path.join(ROOT, "dist", "m4view")

EXTENSION = [("extension", ""), ("viewer", "viewer"), ("src", "src"), ("catalog", "catalog")]
HELPER = [("helper/mfv_helper.py", "mfv_helper.py"), ("helper/install.py", "install.py"),
          ("tools/serve.py", "serve.py"), ("tools/dw_runner.py", "dw_runner.py"),
          ("tools/ai_runner.py", "ai_runner.py"), ("tools/git_push.py", "git_push.py"),
          ("tools/extract_schemas.py", "extract_schemas.py")]
SKIP = shutil.ignore_patterns(".DS_Store", "__pycache__", "*.pyc")

README = """M4View

1. Chrome: open chrome://extensions, turn on Developer mode, click "Load unpacked" and pick the extension folder.
2. Helper (once): install Python 3.8+ and git, then in the helper folder run
     python3 install.py        (Windows: py install.py)
   It registers the helper for your user only (no admin rights). The DataWeave CLI is optional (running scripts).
3. Open a repository page of a Mule project (GitHub, GitLab, Bitbucket, Azure DevOps, ...) and click the
   extension's button (or Alt+Shift+M). Your local clone is used; if there is none, the setup page offers to clone it.

Moved this folder? Run install.py again. Remove: python3 install.py --uninstall
"""


def zip_dir(folder, archive, prefix=""):
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
        for dirpath, _, files in os.walk(folder):
            for name in files:
                full = os.path.join(dirpath, name)
                z.write(full, os.path.join(prefix, os.path.relpath(full, folder)))


def store_checks(staged, manifest):
    """The Web Store's upload checks, run here so a bad package fails the build instead of the upload."""
    problems = []
    for field, limit in (("name", 75), ("short_name", 12), ("description", 132)):
        if len(manifest.get(field) or "") > limit:
            problems.append(f"manifest {field} is {len(manifest[field])} characters (the store allows {limit})")
    if not re.fullmatch(r"\d+(\.\d+){0,3}", manifest.get("version", "")):
        problems.append(f"manifest version {manifest.get('version')!r} is not 1 to 4 dot-separated numbers")
    if not os.path.isfile(os.path.join(staged, (manifest.get("icons") or {}).get("128", ""))):
        problems.append("no 128x128 icon")
    for dirpath, dirs, files in os.walk(staged):
        rel = os.path.relpath(dirpath, staged)
        for name in files + dirs:
            path = os.path.normpath(os.path.join(rel, name))
            if name == "manifest.json" and path != "manifest.json":
                problems.append(f"a second manifest.json: {path}")
            if name.startswith("_") and not (rel == "." and name == "_locales"):
                problems.append(f"a name starting with _ (reserved): {path}")
    if os.path.isdir(os.path.join(staged, "icon-packs")):
        problems.append("third-party icon-packs/ must never be bundled in the store package")
    if problems:
        sys.exit("The Chrome Web Store would reject the package:\n  " + "\n  ".join(problems))


def store(ext, helper, version):
    """The Web Store package: no "key" (the store assigns the id), fonts from the system (no request to Google)."""
    out = os.path.join(ROOT, "dist", "store")
    if os.path.isdir(out):
        shutil.rmtree(out)
    staged = os.path.join(out, "extension")
    shutil.copytree(ext, staged)
    manifest = json.load(open(os.path.join(staged, "manifest.json")))
    manifest.pop("key", None)
    # Strip Google Fonts from Web Store CSP so store builds make zero third-party font requests.
    csp = (manifest.get("content_security_policy") or {}).get("extension_pages")
    if csp:
        csp = re.sub(r"\s*https://fonts\.(?:googleapis|gstatic)\.com", "", csp)
        manifest["content_security_policy"]["extension_pages"] = csp
    with open(os.path.join(staged, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    # Strip runtime Google Fonts loader in viewer/theme.js for Web Store builds (uses system fonts cleanly offline).
    theme_path = os.path.join(staged, "viewer", "theme.js")
    if os.path.isfile(theme_path):
        theme_text = open(theme_path, encoding="utf-8").read()
        theme_text = re.sub(r"\n// The web fonts[\s\S]*$", "\n", theme_text)
        open(theme_path, "w", encoding="utf-8").write(theme_text)
    store_checks(staged, manifest)
    zip_dir(staged, os.path.join(out, f"m4view-{version}-chrome-web-store.zip"))
    name = f"m4view-helper-{version}.zip"
    zip_dir(helper, os.path.join(out, name), "m4view-helper")
    shutil.rmtree(staged)
    # the installer, bound to that zip: its release URL and checksum
    digest = hashlib.sha256(open(os.path.join(out, name), "rb").read()).hexdigest()
    text = open(os.path.join(ROOT, "helper", "get.py"), encoding="utf-8").read()
    text = text.replace("@VERSION@", version).replace("@ZIP_URL@", f"https://github.com/{REPO}/releases/download/v{version}/{name}").replace("@SHA256@", digest)
    with open(os.path.join(out, "install-helper.py"), "w", encoding="utf-8") as f:
        f.write(text)
    return out


def build():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    ext = os.path.join(OUT, "extension")
    for src, dst in EXTENSION:
        target = os.path.join(ext, dst)
        shutil.copytree(os.path.join(ROOT, src), target, ignore=SKIP, dirs_exist_ok=True)
    helper = os.path.join(OUT, "helper")
    os.makedirs(helper)
    for src, dst in HELPER:
        shutil.copy2(os.path.join(ROOT, src), os.path.join(helper, dst))
    with open(os.path.join(OUT, "README.txt"), "w", encoding="utf-8") as f:
        f.write(README)
    version = json.load(open(os.path.join(ext, "manifest.json")))["version"]
    # a helper run from a source checkout says its own VERSION: kept in step, or the setup page calls it old
    source = re.search(r'^VERSION = "([^"]*)"', open(os.path.join(ROOT, "helper", "mfv_helper.py"), encoding="utf-8").read(), re.M)
    if not source or source.group(1) != version:
        sys.exit(f"helper/mfv_helper.py VERSION is {source.group(1) if source else 'missing'}, the manifest {version}: raise both together")
    # the helper says the extension's version: the setup page tells an older helper by it
    path = os.path.join(helper, "mfv_helper.py")
    text, n = re.subn(r'^VERSION = "[^"]*"', f'VERSION = "{version}"', open(path, encoding="utf-8").read(), count=1, flags=re.M)
    if n != 1:
        sys.exit("mfv_helper.py has no VERSION line to stamp")
    open(path, "w", encoding="utf-8").write(text)
    archive = os.path.join(ROOT, "dist", f"m4view-{version}.zip")
    zip_dir(OUT, archive, "m4view")
    out = store(ext, helper, version)
    print(f"{OUT}\n{archive} ({os.path.getsize(archive) // 1024} KB)")
    for name in sorted(os.listdir(out)):
        print(f"{os.path.join(out, name)} ({os.path.getsize(os.path.join(out, name)) // 1024} KB)")


if __name__ == "__main__":
    build()
