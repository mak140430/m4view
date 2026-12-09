#!/usr/bin/env python3
"""Regression test for Astra Bug #1 in tools/git_push.py:
A 2-parent merge commit in a subfolder Mule app must preserve:
  1. POM text edits resolved in the viewer
  2. Exact binary PNG bytes (zero UTF-8 replacement corruption!)
  3. Sibling files outside the Mule app folder changed on source (zero silent omissions!)
  4. Refuse cleanly if a sibling file outside the app has unresolvable conflicts on both branches.
"""
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import git_push

PNG_BYTES = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\xff\xfe\xfd\x80\x81\x82\x00\x00\x00\x00IEND\xaeB`\x82"


def git(cwd, *args):
    r = subprocess.run(["git", "-C", cwd, *args], capture_output=True, text=True)
    assert r.returncode == 0, f"git {' '.join(args)} failed: {r.stderr}"
    return r.stdout.strip()


def write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    mode = "wb" if isinstance(data, bytes) else "w"
    with open(path, mode) as f:
        f.write(data)


with tempfile.TemporaryDirectory(prefix="mfv-merge-test-") as tmp:
    repo = os.path.join(tmp, "repo")
    os.makedirs(repo)
    git(repo, "init", "-b", "main")
    git(repo, "config", "user.name", "Test")
    git(repo, "config", "user.email", "test@example.com")

    app = os.path.join(repo, "orders-api")
    write(os.path.join(app, "pom.xml"), "<project><version>1.0.0</version></project>\n")
    write(os.path.join(app, "src/main/mule/orders.xml"), "<mule/>\n")
    write(os.path.join(repo, "README.md"), "Root docs v1\n")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "initial")
    base_sha = git(repo, "rev-parse", "HEAD")

    # Source branch: edits pom.xml, adds binary PNG inside app, AND edits sibling README.md outside app!
    git(repo, "checkout", "-b", "feature/update")
    write(os.path.join(app, "pom.xml"), "<project><version>2.0.0</version></project>\n")
    write(os.path.join(app, "src/main/resources/logo.png"), PNG_BYTES)
    write(os.path.join(repo, "README.md"), "Root docs v2 from feature\n")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "feature changes")
    source_sha = git(repo, "rev-parse", "HEAD")

    # Target branch (main): advances with an independent change
    git(repo, "checkout", "main")
    write(os.path.join(app, "src/main/mule/orders.xml"), "<mule><!-- main --></mule>\n")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "main change")
    target_sha = git(repo, "rev-parse", "HEAD")

    # Push 2-parent merge from subfolder `orders-api`
    res = git_push.push(app, {
        "branch": "merge/feature-into-main",
        "from": target_sha,
        "merge": source_sha,
        "files": {"pom.xml": "<project><version>2.0.0</version></project>\n"},
        "binaryPicks": {"src/main/resources/logo.png": "source"},
        "message": "Merge feature/update into main",
    })
    assert res.get("ok"), f"merge push failed: {res}"
    merged_sha = res["sha"]

    # 1. Verify two parents
    parents = git(repo, "rev-list", "--parents", "-n", "1", merged_sha).split()[1:]
    assert parents == [target_sha, source_sha], f"wrong parents: {parents}"

    # 2. Verify POM edit kept
    pom_out = git(repo, "show", f"{merged_sha}:orders-api/pom.xml")
    assert "2.0.0" in pom_out, f"POM edit lost: {pom_out}"

    # 3. Verify PNG bytes are 100% byte-for-byte identical (zero UTF-8 corruption!)
    png_out = subprocess.run(["git", "-C", repo, "cat-file", "blob", f"{merged_sha}:orders-api/src/main/resources/logo.png"], capture_output=True).stdout
    assert png_out == PNG_BYTES, f"PNG corrupted! len {len(png_out)} vs {len(PNG_BYTES)}"

    # 4. Verify sibling README.md outside `orders-api` was preserved!
    readme_out = git(repo, "show", f"{merged_sha}:README.md")
    assert readme_out == "Root docs v2 from feature", f"sibling file omitted! got: {readme_out!r}"
    print("ok  local 2-parent merge keeps POM edit, exact PNG bytes, and sibling README.md")

    # 5. Now create a conflicting change to sibling README.md on main and verify push REFUSES instead of losing it
    write(os.path.join(repo, "README.md"), "Root docs v3 CONFLICT on main\n")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "conflicting root docs")
    target2_sha = git(repo, "rev-parse", "HEAD")

    res2 = git_push.push(app, {
        "branch": "merge/feature-into-main-2",
        "from": target2_sha,
        "merge": source_sha,
        "files": {"pom.xml": "<project><version>2.0.0</version></project>\n"},
        "binaryPicks": {"src/main/resources/logo.png": "source"},
        "message": "Merge feature/update into main",
    })
    assert not res2.get("ok") and res2.get("error") == "conflict", f"expected conflict refusal, got: {res2}"
    assert "README.md" in res2.get("message", "")
    print("ok  local 2-parent merge refuses cleanly when sibling file outside app has conflicts")

    # 6. Clean one-sided deletion on source branch (no conflict) must merge cleanly instead of failing!
    git(repo, "checkout", "-b", "feature/delete-file", base_sha)
    os.remove(os.path.join(repo, "README.md"))
    git(repo, "add", "-A")
    git(repo, "commit", "-m", "delete old README")
    del_sha = git(repo, "rev-parse", "HEAD")

    res3 = git_push.push(app, {
        "branch": "merge/delete-into-main",
        "from": target_sha,
        "merge": del_sha,
        "files": {},
        "message": "Merge clean deletion into main",
    })
    assert res3.get("ok"), f"clean one-sided delete merge failed: {res3}"
    ls_after = git(repo, "ls-tree", "-r", "--name-only", res3["sha"]).splitlines()
    assert "README.md" not in ls_after, f"deleted README.md reappeared: {ls_after}"
    assert "orders-api/src/main/mule/orders.xml" in ls_after
    print("ok  local 2-parent merge completes cleanly when one branch deletes a file")

print("all merge integrity tests passed")
