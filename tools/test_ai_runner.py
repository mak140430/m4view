#!/usr/bin/env python3
"""Unit tests for Tier 1 + Tier 2 Python optimizations (ai_runner, mfv_helper, serve, build_extension)."""
import os
import stat
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
sys.path.insert(0, os.path.join(ROOT, "helper"))

import ai_runner
import mfv_helper
import serve


def test_compose_diff_unnumbered_and_history_trim():
    sent = {}
    history = [{"role": "assistant", "text": "x" * 3000} for _ in range(15)]
    msg = ai_runner.compose(sent, True, {
        "files": [
            {"path": "src/main/mule/a.xml", "text": "<mule>\n</mule>"},
            {"path": "src/main/mule/a.xml.diff", "text": "@@ -1 +1 @@\n-old\n+new"},
        ],
        "history": history,
        "text": "Review this",
    })
    assert "1\t<mule>" in msg, "XML files should stay line-numbered"
    assert "1\t@@ -1 +1 @@" not in msg and "@@ -1 +1 @@\n-old\n+new" in msg, ".diff files should not be line-numbered"
    assert "…(earlier reply trimmed)" in msg, "old verbose assistant replies (>10 turns back) should trim"
    # Most recent turn must remain full length
    assert ("x" * 3000) in msg, "recent assistant turns must stay verbatim"
    print("ok  ai_runner compose (.diff unnumbered + safe old-turn trim)")


def test_claude_ephemeral_pool_isolation():
    class FakeProc:
        def __init__(self):
            self.alive = True
            self.stdin = open(os.devnull, "w")
        def poll(self): return None if self.alive else 0
        def terminate(self): self.alive = False
        def wait(self, timeout=None): return 0
        def kill(self): self.alive = False

    c = ai_runner.Claude(tempfile.gettempdir())
    c._start = lambda model, **kw: FakeProc()
    for i in range(4):
        c._chat(f"askchat000{i}", ("", "low"))
    # Spawning 3 ephemeral helper chats must NEVER evict any interactive Ask chat
    for i in range(3):
        c._chat(f"xmlsuggest0{i}", ("haiku", "low"))
    for i in range(4):
        assert f"askchat000{i}" in c.chats, f"interactive Ask chat askchat000{i} was evicted by ephemeral chat!"
    eph = [k for k in c.chats if k.startswith("xmlsuggest")]
    assert len(eph) == ai_runner.MAX_EPHEMERAL, f"expected {ai_runner.MAX_EPHEMERAL} ephemeral chats, got {len(eph)}"
    c.close()
    print("ok  ai_runner Claude ephemeral pool never evicts interactive Ask")


def test_codex_stop_cleans_up():
    c = ai_runner.Codex(tempfile.gettempdir())
    chat = ai_runner.CodexChat()
    chat.thread = "thr_1"
    c.chats["merge-12345678"] = chat
    c.events["thr_1"] = object()
    c.stop("merge-12345678", end=True)
    assert "merge-12345678" not in c.chats and "thr_1" not in c.events
    print("ok  ai_runner Codex.stop cleans up ended chats")


def test_helper_private_permissions():
    with tempfile.TemporaryDirectory() as d:
        sub = os.path.join(d, "state")
        path = os.path.join(sub, "servers.json")
        mfv_helper.save_json(path, {"k": {"token": "secret"}}, private=True)
        if os.name != "nt":
            assert stat.S_IMODE(os.stat(sub).st_mode) == 0o700
            assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    print("ok  mfv_helper private state dir (0700) & servers.json (0600)")


def test_serve_bounded_cache():
    d = {}
    for i in range(15):
        serve._bounded_set(d, i, f"v{i}", 10)
    assert len(d) == 10 and 0 not in d and 14 in d
    print("ok  serve bounded cache eviction")


def test_store_zip_zero_google_fonts():
    store_dir = os.path.join(ROOT, "dist", "store")
    if not os.path.isdir(store_dir) or not any(f.endswith("-chrome-web-store.zip") for f in os.listdir(store_dir)):
        import build_extension
        build_extension.build()
    zips = [f for f in os.listdir(store_dir) if f.endswith("-chrome-web-store.zip")]
    assert zips, "build_extension.py must have built a Web Store zip"
    with zipfile.ZipFile(os.path.join(store_dir, sorted(zips)[-1])) as z:
        manifest = z.read("manifest.json").decode("utf-8")
        theme = z.read("viewer/theme.js").decode("utf-8")
        assert "fonts.googleapis.com" not in manifest and "fonts.gstatic.com" not in manifest
        assert "fonts.googleapis.com" not in theme
        assert '"key"' not in manifest
        assert not any(n.startswith("icon-packs/") for n in z.namelist()), "third-party icon-packs/ must not be bundled"
        # Verify catalog/schemas.json contains no verbatim third-party prose descriptions
        import json as _json
        sch = _json.loads(z.read("catalog/schemas.json").decode("utf-8"))
        assert not any("desc" in am for el in sch.get("elements", {}).values() for am in (el.get("attrs") or {}).values())
    print("ok  Web Store zip has zero Google Fonts, no manifest key, zero third-party icons, and no prose descriptions")


def test_multi_cli_discovery_and_two_slot_cap():
    providers = ai_runner.discover_providers()
    ids = [p["id"] for p in providers]
    assert ids == list(ai_runner.PROVIDER_ORDER), f"unexpected provider order: {ids}"
    for p in providers:
        assert isinstance(p["installed"], bool) and isinstance(p["models"], list)

    # Test 2-slot hard cap, deduplication, and flag-injection rejection in isolated temp config
    orig_cfg = ai_runner.CONFIG
    with tempfile.TemporaryDirectory() as d:
        ai_runner.CONFIG = os.path.join(d, "config.json")
        try:
            saved = ai_runner.set_defaults([
                {"id": "gemini", "model": "gemini-3.5-flash"},
                {"id": "gemini", "model": "gemini-3.5-flash"},   # duplicate -> dropped
                {"id": "claude", "model": "-bad-flag"},          # leading dash -> rejected
                {"id": "claude", "model": "sonnet"},             # Slot 2
                {"id": "codex", "model": ""},                    # 3rd valid slot -> capped at 2!
            ])
            assert saved == [
                {"id": "gemini", "model": "gemini-3.5-flash"},
                {"id": "claude", "model": "sonnet"},
            ], f"expected exact 2-slot cap, got {saved}"
            assert ai_runner.get_defaults() == saved
        finally:
            ai_runner.CONFIG = orig_cfg

    # Test StdinCliBase (GeminiCli) streaming & stdin delivery with a local mock executable
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "work"))
        fake_gem = os.path.join(d, "fake-gemini")
        with open(fake_gem, "w", encoding="utf-8") as f:
            f.write('#!/usr/bin/env python3\nimport sys\ndata = sys.stdin.read()\nprint("MULE_OK:" + str("orders.xml" in data))\n')
        os.chmod(fake_gem, 0o755)
        g = ai_runner.GeminiCli(d)
        g.refresh = lambda: None
        g.exe = fake_gem
        g._ver = "0.1.9"
        events = list(g.ask("testchat1234", {
            "model": "",
            "effort": "low",
            "text": "Explain orders",
            "files": [{"path": "src/main/mule/orders.xml", "text": "<mule/>"}],
        }))
        kinds = [e["type"] for e in events]
        full_text = "".join(e.get("text", "") for e in events)
        assert "start" in kinds and "done" in kinds, f"missing lifecycle events: {events}"
        assert events[0]["model"] == "gemini-3.5-flash", f"old gemini CLI should auto-pick gemini-3.5-flash, got {events[0]}"
        assert "MULE_OK:True" in full_text, f"stdin project files not received: {full_text!r}"
    print("ok  multi-CLI discovery, 2-slot default cap, and GeminiCli streaming")


def test_sibling_project_discovery_and_traversal_guard():
    with tempfile.TemporaryDirectory() as ws:
        # Repo 1: standard layout
        r1 = os.path.join(ws, "alpha-papi")
        os.makedirs(os.path.join(r1, "src", "main", "mule"))
        os.makedirs(os.path.join(r1, "src", "main", "resources"))
        open(os.path.join(r1, "pom.xml"), "w").write("<project><artifactId>alpha-papi</artifactId></project>")
        open(os.path.join(r1, "src", "main", "mule", "api.xml"), "w").write("<mule/>")
        open(os.path.join(r1, "src", "main", "resources", "dev.yaml"), "w").write("host: localhost\n")

        # Repo 2: multi-module subfolder Mule layout
        r2 = os.path.join(ws, "beta-sapi")
        os.makedirs(os.path.join(r2, "app-module", "src", "main", "mule"))
        open(os.path.join(r2, "pom.xml"), "w").write("<project><packaging>pom</packaging></project>")
        open(os.path.join(r2, "app-module", "pom.xml"), "w").write("<project><artifactId>beta-sapi</artifactId></project>")
        open(os.path.join(r2, "app-module", "src", "main", "mule", "impl.xml"), "w").write("<mule/>")

        # Non-Mule directory (ignored)
        os.makedirs(os.path.join(ws, "frontend-web"))

        siblings = serve.list_sibling_projects(r1)
        assert [s["name"] for s in siblings] == ["alpha-papi", "beta-sapi"], f"unexpected siblings: {siblings}"
        beta = serve.read_sibling_app(r1, "beta-sapi")
        assert beta and "src/main/mule/impl.xml" in beta["files"] and "beta-sapi" in beta["files"]["pom.xml"]
        assert serve.read_sibling_app(r1, "../etc") is None
        assert serve.read_sibling_app(r1, "frontend-web") is None
    print("ok  serve sibling Mule discovery (root + multi-module) & path traversal guard")


def test_no_bun_opencode_exec_on_ping_or_discovery():
    """Regression: passive ping/discovery must NEVER spawn opencode (Bun extracts ad-hoc libopentui.dylib -> macOS Gatekeeper loop)."""
    orig_run = ai_runner.subprocess.run
    spawned = []
    def spy_run(cmd, *a, **kw):
        spawned.append(cmd)
        if cmd and "opencode" in os.path.basename(str(cmd[0])).lower():
            raise AssertionError(f"opencode must not be spawned passively: {cmd}")
        return orig_run(cmd, *a, **kw)
    ai_runner.subprocess.run = spy_run
    try:
        assert ai_runner.version_of("/fake/bin/opencode", "opencode") == "installed"
        oc = ai_runner.OpenCodeCli("/tmp")
        oc.exe = "/fake/bin/opencode"
        models = oc.models()
        assert models and models[0]["id"] == ""
        ping = mfv_helper.handle({"type": "ping"})
        assert ping.get("ok") and "opencode" not in ping and "claude" not in ping
    finally:
        ai_runner.subprocess.run = orig_run
    print("ok  ping and passive discovery never spawn opencode (no macOS Gatekeeper Bun dylib loop)")


if __name__ == "__main__":
    test_compose_diff_unnumbered_and_history_trim()
    test_claude_ephemeral_pool_isolation()
    test_codex_stop_cleans_up()
    test_helper_private_permissions()
    test_serve_bounded_cache()
    test_store_zip_zero_google_fonts()
    test_multi_cli_discovery_and_two_slot_cap()
    test_sibling_project_discovery_and_traversal_guard()
    test_no_bun_opencode_exec_on_ping_or_discovery()
    print("all python optimization tests passed")
