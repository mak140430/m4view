"""Questions about the open Mule project, answered by the AI coding tools already signed in on this machine (Gemini
CLI `gemini`, Google Antigravity `agy`, Claude Code `claude`, OpenAI `codex`, GitHub `copilot`, `opencode`, or a
running local OpenAI-compatible server), with no clone: the viewer sends the files that matter as text with each question.

No tool gets to modify anything: they run in an empty isolated folder, without MCP servers or shell tools, and keep no
session history on disk. Persistent stream-json / app-server tools stay warm between questions:
- Claude Code (`claude`) & Antigravity (`agy`): persistent `-p --input-format stream-json --output-format stream-json`.
- Codex (`codex`): one `codex app-server` process for every chat (a thread each).
- Gemini CLI (`gemini`), GitHub Copilot (`copilot`), OpenCode (`opencode`): fast single-turn subprocesses fed via stdin.
- Local Server (`local`): passive `/v1/models` + `/v1/chat/completions` SSE against running LM Studio / Ollama on 127.0.0.1.

Events streamed back, one JSON object per line:
  {"type": "start", "model"}            the chat is ready
  {"type": "text", "text"}              the next piece of the answer
  {"type": "done", "ms"}                the answer is complete
  {"type": "error", "message"}
"""
import glob
import hashlib
import http.client
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

IDLE = 600            # a chat (and an unused Codex) stops after this many seconds without a question
MAX_CHATS = 4         # interactive Ask persistent processes kept running
MAX_EPHEMERAL = 2     # helper persistent processes (xmlsuggest, merge, review) kept separately so they never evict Ask
CLAUDE_TIMEOUT = 300  # seconds of silence before a hung CLI stream is stopped
MAX_FILES_CHARS = 600_000
MAX_SLOTS = 2         # hard cap: at most 2 default models may run concurrently
EPHEMERAL_CHAT = re.compile(r"^(xmlsuggest|dwsuggest|merge-|review)")
CHAT_ID = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
PROVIDER_ID = re.compile(r"^[a-z0-9_-]{2,32}$")
MODEL_ID = re.compile(r"^(?![-])[\w./:@\[\]-]{0,100}$")

CLAUDE_MODELS = [
    {"id": "", "name": "Default"},
    {"id": "opus", "name": "Opus"},
    {"id": "sonnet", "name": "Sonnet"},
    {"id": "haiku", "name": "Haiku"},
]
GEMINI_MODELS = [
    {"id": "gemini-3.5-flash", "name": "Gemini 3.5 Flash"},
    {"id": "gemini-3.5-flash-lite", "name": "Gemini 3.5 Flash Lite"},
    {"id": "gemini-3-flash-preview", "name": "Gemini 3 Flash"},
    {"id": "", "name": "CLI Default"},
]
AGY_FALLBACK_MODELS = [
    {"id": "", "name": "Default"},
]
COPILOT_MODELS = [
    {"id": "", "name": "Default"},
    {"id": "claude-sonnet-4.5", "name": "Claude Sonnet 4.5"},
    {"id": "gpt-5", "name": "GPT-5"},
    {"id": "gemini-3.5-flash", "name": "Gemini 3.5 Flash"},
]

PROVIDER_META = {
    "gemini": {"name": "Gemini CLI", "what": "Ask with your Google / Gemini account (@google/gemini-cli)", "signIn": True, "install": True},
    "agy": {"name": "Antigravity", "what": "Ask with Google Antigravity CLI (agy)", "signIn": True, "install": False},
    "claude": {"name": "Claude Code", "what": "Ask with your Claude account", "signIn": True, "install": True},
    "codex": {"name": "Codex", "what": "Ask with your ChatGPT account", "signIn": True, "install": True},
    "copilot": {"name": "GitHub Copilot", "what": "Ask with your GitHub Copilot subscription", "signIn": True, "install": True},
    "opencode": {"name": "OpenCode", "what": "Ask with OpenCode CLI", "signIn": True, "install": True},
    "local": {"name": "Local Server", "what": "Running localhost OpenAI-compatible server (LM Studio / Ollama)", "signIn": False, "install": False},
}
PROVIDER_ORDER = ("gemini", "agy", "claude", "codex", "copilot", "opencode", "local")

EFFORTS = ("low", "medium", "high")
DEFAULT_EFFORT = "low"   # explaining code needs little deliberation: an answer in seconds instead of a minute

SYSTEM = """You help a developer understand a Mule 4 application in M4View, a visual viewer and editor for its repository.
The project's files come with the questions inside <file path="..."> tags, at the version the developer is looking at;
each line starts with its line number and a tab (never copy those numbers into code you show). Answer from these files.
If what you need is not in them, say which file, flow or property would tell.
Explain what happens at run time: what starts a flow, what each step does, what it calls, where errors go.
Name flows, processors, properties and DataWeave variables as the files do, and point to places as path:line
(for example src/main/mule/orders.xml:42). Be concise: short paragraphs, lists and code blocks in Markdown.
When a flow's path, a sequence of calls or how flows connect is easier to follow as a picture, add a ```mermaid
block (flowchart or sequenceDiagram): it is drawn as a diagram. Quote labels with ":" or "/" in them ("POST /orders").
The developer changes the project in M4View: they edit files there, apply your edit blocks, and push to a
branch. Never call the viewer read-only, and never mention your own sandbox or what you cannot run. When asked to make,
fix or suggest a change, write each change as an edit block, which the developer applies with one click:
```edit path/of/the/file.xml
<<<<<<< SEARCH
the lines as they are in the file now, exactly (indentation too, no line numbers), enough of them to be unique
=======
the lines to put in their place
>>>>>>> REPLACE
```
One block per file; several SEARCH/REPLACE pairs may follow each other in it. For a new file, leave SEARCH empty.
Before the blocks, say in a sentence or two what the change does. Keep the XML valid and the file's style.
M4View itself creates branches, merges one branch into another and pushes, when the request is typed in Ask as
a task. When asked to make a branch, merge or push, give no git commands: say to send it as a task, in words like
"create a branch from main named feature/123-orders" or "create a branch from feature/123, pull qa, resolve conflicts and
push it", with the developer's branch names."""

NEW_GROUP = {"start_new_session": True} if os.name != "nt" else {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
CONFIG = os.path.join(os.path.expanduser("~"), ".mule-flow-viewer", "config.json")


def _load_config():
    try:
        with open(CONFIG, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _save_config(cfg):
    folder = os.path.dirname(CONFIG)
    os.makedirs(folder, exist_ok=True)
    if os.name != "nt":
        try:
            os.chmod(folder, 0o700)
        except OSError:
            pass
    tmp = f"{CONFIG}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=1)
    os.replace(tmp, CONFIG)


def feature_on(name):
    """The helper's switches (setup page): dw + AI provider ids; on unless switched off."""
    return (_load_config().get("features") or {}).get(name, True) is not False


def get_defaults():
    """User-chosen default AI slots (at most 2: [{id, model}])."""
    raw = _load_config().get("aiDefaults")
    if not isinstance(raw, list):
        return []
    out = []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        pid = str(item.get("id") or "").strip()
        model = str(item.get("model") or "").strip()
        if not PROVIDER_ID.match(pid) or not MODEL_ID.match(model):
            continue
        key = (pid, model)
        if key in seen:
            continue
        seen.add(key)
        out.append({"id": pid, "model": model})
        if len(out) >= MAX_SLOTS:
            break
    return out


def set_defaults(slots):
    """Saves up to 2 default AI model slots [{id, model}] in ~/.mule-flow-viewer/config.json."""
    clean = []
    seen = set()
    for item in (slots if isinstance(slots, list) else []):
        if not isinstance(item, dict):
            continue
        pid = str(item.get("id") or "").strip()
        model = str(item.get("model") or "").strip()
        if pid not in PROVIDER_META or not MODEL_ID.match(model):
            continue
        key = (pid, model)
        if key in seen:
            continue
        seen.add(key)
        clean.append({"id": pid, "model": model})
        if len(clean) >= MAX_SLOTS:
            break
    cfg = _load_config()
    cfg["aiDefaults"] = clean
    _save_config(cfg)
    return clean


def numbered(text):
    return "\n".join(f"{i}\t{line}" for i, line in enumerate(text.split("\n"), 1))


def _common_bin_dirs():
    home = os.path.expanduser("~")
    dirs = [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        os.path.join(home, ".local", "bin"),
        os.path.join(home, ".gemini", "bin"),
        os.path.join(home, ".opencode", "bin"),
        os.path.join(home, ".npm-global", "bin"),
        os.path.join(home, ".volta", "bin"),
        os.path.join(home, "bin"),
    ]
    dirs += sorted(glob.glob(os.path.join(home, ".nvm", "versions", "node", "*", "bin")), reverse=True)
    if os.name == "nt":
        appdata = os.environ.get("APPDATA") or ""
        localapp = os.environ.get("LOCALAPPDATA") or ""
        if appdata:
            dirs.append(os.path.join(appdata, "npm"))
        if localapp:
            dirs.append(os.path.join(localapp, "Programs", "Antigravity", "bin"))
    return dirs


def _find_binary(name, extra=()):
    found = shutil.which(name)
    if found and os.path.isfile(found) and os.access(found, os.X_OK):
        return found
    exts = (".cmd", ".exe", ".bat", "") if os.name == "nt" else ("",)
    candidates = list(extra)
    for d in _common_bin_dirs():
        for ext in exts:
            candidates.append(os.path.join(d, name + ext))
    return next((p for p in candidates if p and os.path.isfile(p) and os.access(p, os.X_OK)), None)


def find_claude():
    home = os.path.expanduser("~")
    return _find_binary("claude", (
        os.path.join(home, ".local", "bin", "claude"),
        os.path.join(home, ".claude", "local", "claude"),
    ))


def find_codex():
    """On PATH / common bins, else the one the ChatGPT desktop app or the Codex extension for VS Code / Cursor carries."""
    home = os.path.expanduser("~")
    exe = "codex.exe" if os.name == "nt" else "codex"
    candidates = [
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex",
        os.path.join(home, "Applications", "ChatGPT.app", "Contents", "Resources", "codex-cli", "bin", "codex"),
    ]
    for editor in (".vscode", ".cursor", ".windsurf"):
        candidates += sorted(glob.glob(os.path.join(home, editor, "extensions", "openai.chatgpt-*", "bin", "*", exe)),
                             key=os.path.getmtime, reverse=True)
    return _find_binary("codex", candidates)


def find_gemini():
    return _find_binary("gemini")


def find_agy():
    home = os.path.expanduser("~")
    return _find_binary("agy", (
        os.path.join(home, ".local", "bin", "agy"),
        os.path.join(home, ".gemini", "bin", "agy"),
        "/Applications/Antigravity.app/Contents/Resources/app/bin/agy",
        os.path.join(home, "Applications", "Antigravity.app", "Contents", "Resources", "app", "bin", "agy"),
    ))


def find_copilot():
    return _find_binary("copilot")


def find_opencode():
    home = os.path.expanduser("~")
    return _find_binary("opencode", (os.path.join(home, ".opencode", "bin", "opencode"),))


def _env_with_bins():
    env = dict(os.environ)
    extra = [d for d in _common_bin_dirs() if os.path.isdir(d)]
    env["PATH"] = os.pathsep.join(extra + [env.get("PATH", "")])
    return env


_VER_CACHE_PATH = os.path.join(os.path.expanduser("~"), ".mule-flow-viewer", "cli-versions.json")


def _is_quarantined_mac(exe):
    """True on macOS when a binary carries com.apple.quarantine (avoid passive background probes that pop Gatekeeper)."""
    if sys.platform != "darwin" or not exe or not hasattr(os, "listxattr"):
        return False
    try:
        real = os.path.realpath(exe)
        return "com.apple.quarantine" in os.listxattr(real)
    except OSError:
        return False


def _fast_version(exe, pid=""):
    """Zero-exec version detection from symlink/package.json (never spawns Bun/Node binaries during discovery)."""
    try:
        real = os.path.realpath(exe)
        # Claude Code native installs symlink ~/.local/bin/claude -> .../versions/<semver>
        m = re.search(r"/versions/(\d+\.\d+[\w.-]*)$", real)
        if m:
            return m.group(1)
        # Node CLIs (e.g. @google/gemini-cli) keep package.json next to dist/ or bin/
        base = os.path.dirname(real)
        for rel in ("package.json", "../package.json", "../../package.json"):
            pkg = os.path.normpath(os.path.join(base, rel))
            if os.path.isfile(pkg):
                ver = json.load(open(pkg, encoding="utf-8")).get("version")
                if ver and re.match(r"^\d+\.\d+", str(ver)):
                    return str(ver)
                break
    except (OSError, ValueError, TypeError):
        pass
    # OpenCode is a Bun single-file executable that extracts an ad-hoc signed libopentui.dylib to $TMPDIR
    # on startup; when spawned from Chrome's native-messaging host on macOS, Chrome's quarantine bit propagates
    # onto that extracted dylib and triggers a macOS Gatekeeper malware popup. Never exec it passively.
    if pid == "opencode" or (exe and os.path.basename(exe).lower() in ("opencode", "opencode.exe")):
        return "installed"
    if _is_quarantined_mac(exe):
        return "installed"
    return None


def version_of(exe, pid=""):
    if not exe:
        return ""
    fast = _fast_version(exe, pid)
    if fast is not None:
        return fast
    sig = None
    try:
        real = os.path.realpath(exe)
        st = os.stat(real)
        sig = f"{real}:{st.st_mtime_ns}:{st.st_size}"
        cache = json.load(open(_VER_CACHE_PATH, encoding="utf-8")) if os.path.isfile(_VER_CACHE_PATH) else {}
        if isinstance(cache, dict) and sig in cache:
            return str(cache[sig])
    except (OSError, ValueError):
        cache = {}
    try:
        r = subprocess.run([exe, "--version"], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=12, env=_env_with_bins())
        out = (r.stdout or "") + "\n" + (r.stderr or "")
        ver = (re.search(r"\d+\.\d+[\w.-]*", out) or [""])[0]
        if sig and ver:
            try:
                os.makedirs(os.path.dirname(_VER_CACHE_PATH), mode=0o700, exist_ok=True)
                cache[sig] = ver
                with open(_VER_CACHE_PATH, "w", encoding="utf-8") as f:
                    json.dump(cache, f)
            except OSError:
                pass
        return ver
    except (OSError, subprocess.SubprocessError):
        return ""


def probe_local_openai():
    """Passive check (<0.4s) for an already-running localhost OpenAI-compatible server (LM Studio, Ollama, vLLM)."""
    custom = (_load_config().get("localAiUrl") or "").strip().rstrip("/")
    bases = [custom] if custom.startswith(("http://127.0.0.1:", "http://localhost:")) else [
        "http://127.0.0.1:1234/v1",
        "http://127.0.0.1:11434/v1",
    ]
    for base in bases:
        try:
            with urllib.request.urlopen(f"{base}/models", timeout=0.35) as r:
                data = json.load(r)
            raw_models = data.get("data") if isinstance(data, dict) else []
            models = []
            for m in (raw_models or []):
                mid = str((m or {}).get("id") or "").strip()
                if mid and MODEL_ID.match(mid):
                    models.append({"id": mid, "name": mid})
            if models:
                return {"base": base, "models": models}
        except (OSError, ValueError):
            continue
    return None


def tools():
    """Summary map of installed CLI versions: {id: version | None}."""
    finders = {
        "gemini": find_gemini,
        "agy": find_agy,
        "claude": find_claude,
        "codex": find_codex,
        "copilot": find_copilot,
        "opencode": find_opencode,
    }
    out = {}
    for pid, fn in finders.items():
        exe = fn()
        out[pid] = version_of(exe, pid) if exe else None
    local = probe_local_openai()
    out["local"] = "running" if local else None
    return out


def auth_status(pid, exe):
    """Best-effort fast sign-in check for setup.html (True | False | None)."""
    if not exe or _is_quarantined_mac(exe):
        return None
    env = _env_with_bins()
    try:
        if pid == "claude":
            r = subprocess.run([exe, "auth", "status", "--json"], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=10, env=env)
            out = (r.stdout or "") + "\n" + (r.stderr or "")
            if "{" in out:
                return bool(json.loads(out[out.index("{"):]).get("loggedIn"))
            return True if r.returncode == 0 else None
        if pid == "codex":
            r = subprocess.run([exe, "login", "status"], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=10, env=env)
            out = ((r.stdout or "") + "\n" + (r.stderr or "")).lower()
            return r.returncode == 0 and "not logged in" not in out
        if pid == "gemini":
            home = os.path.expanduser("~")
            if env.get("GEMINI_API_KEY") or env.get("GOOGLE_API_KEY"):
                return True
            return os.path.isfile(os.path.join(home, ".gemini", "oauth_creds.json")) or os.path.isfile(os.path.join(home, ".gemini", "google_accounts.json"))
        if pid == "agy":
            r = subprocess.run([exe, "models"], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=8, env=env)
            out = ((r.stdout or "") + "\n" + (r.stderr or "")).lower()
            if "please sign in" in out or "not signed in" in out or "authentication required" in out:
                return False
            return r.returncode == 0
    except (OSError, subprocess.SubprocessError, ValueError):
        return None
    return None


PRIME = "These are the files the developer's next questions will be about. Read them; answer nothing yet. Reply with only: OK"


def digest(text):
    return hashlib.sha1(text.encode("utf-8", "replace")).hexdigest()


def unsent(sent, req):
    """Whether req has a file this conversation has not seen (as compose would send it)."""
    return any(str(f.get("path") or "") and len(str(f.get("text") or "")) <= MAX_FILES_CHARS
               and sent.get(str(f["path"])) != digest(str(f.get("text") or "")) for f in req.get("files") or [])


def compose(sent, fresh, req):
    """The message for one question: the files this conversation has not seen yet (sent: path -> hash of what it saw),
    and for a new conversation, the project and the chat so far."""
    parts = []
    project = req.get("project") or {}
    if fresh and project:
        where = " ".join(x for x in (project.get("name"), f"(branch {project['branch']})" if project.get("branch") else "") if x)
        parts.append(f"The project: {where}.")
    budget = MAX_FILES_CHARS
    left_out = []
    for f in req.get("files") or []:
        path, text = str(f.get("path") or ""), str(f.get("text") or "")
        seen = digest(text)
        if not path or sent.get(path) == seen:
            continue
        if len(text) > budget:
            left_out.append(path)
            continue
        budget -= len(text)
        sent[path] = seen
        # Unified diffs already carry @@ line numbers; prefixing them adds ~11% noise tokens and confuses citations.
        body = text if path.endswith(".diff") else numbered(text)
        parts.append(f'<file path="{path}">\n{body}\n</file>')
    if left_out:
        shown = ", ".join(left_out[:20]) + (f" and {len(left_out) - 20} more" if len(left_out) > 20 else "")
        parts.append(f"(Not sent, too much in one question: {shown}. Ask the developer for them if they matter.)")
    if fresh and req.get("history"):
        recent = req["history"][-20:]
        # Keep the last 10 turns verbatim; trim very long older assistant turns on cold process restart to save tokens.
        cut = max(0, len(recent) - 10)
        lines = []
        for idx, t in enumerate(recent):
            role = "Developer" if t.get("role") == "user" else "You"
            txt = str(t.get("text") or "")
            if idx < cut and role == "You" and len(txt) > 1600:
                txt = txt[:1600] + "\n…(earlier reply trimmed)"
            lines.append(f"{role}: {txt}")
        parts.append("Earlier in this conversation:\n\n" + "\n\n".join(lines))
    parts.append(str(req.get("text") or ""))
    return "\n\n".join(parts)


def _end(proc):
    try:
        if proc.stdin:
            proc.stdin.close()
    except OSError:
        pass
    try:
        proc.terminate()
        proc.wait(timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        try:
            proc.kill()
        except OSError:
            pass


def effort_of(req):
    e = req.get("effort") or DEFAULT_EFFORT
    return e if e in EFFORTS else DEFAULT_EFFORT


# ------------------------------------------------------------------ Persistent stream-json CLIs (Claude Code & Antigravity)

class ClaudeChat:
    def __init__(self, proc, model):
        self.proc = proc
        self.model = model        # (--model, --effort) it was started with ('' model: the user's default)
        self.lock = threading.Lock()
        self.sent = {}
        self.used = time.monotonic()
        self.fresh = True


class Claude:
    id, name = "claude", "Claude Code"
    signed_out = "Claude Code is not signed in on this computer. Run `claude` in a terminal once and sign in."

    def __init__(self, root):
        self.exe = find_claude()
        self.root = root
        self.chats = {}
        self.lock = threading.Lock()

    def refresh(self):
        self.exe = find_claude()

    def models(self):
        return CLAUDE_MODELS

    def _start(self, model, inline=False):
        model, effort = model
        sys_file = os.path.join(self.root, "inline_system.txt" if inline else "system.txt")
        args = [self.exe, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
                "--include-partial-messages", "--tools", "", "--strict-mcp-config", "--setting-sources", "user",
                "--no-session-persistence", "--system-prompt-file", sys_file,
                "--effort", effort, *(["--model", model] if model else [])]
        return subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                cwd=os.path.join(self.root, "work"), env=_env_with_bins(),
                                text=True, encoding="utf-8", bufsize=1, **NEW_GROUP)

    def _chat(self, chat_id, model):
        """The chat's process; another model or effort is another process (the viewer sends the conversation so far).
        model: (model, effort). Ephemeral helper chats use a separate LRU pool so they never evict interactive Ask."""
        with self.lock:
            chat = self.chats.get(chat_id)
            if chat and chat.proc.poll() is None and chat.model == model:
                return chat
            if chat:
                _end(self.chats.pop(chat_id).proc)
            is_eph = bool(EPHEMERAL_CHAT.match(chat_id))
            cap = MAX_EPHEMERAL if is_eph else MAX_CHATS
            pool = [k for k in self.chats if bool(EPHEMERAL_CHAT.match(k)) == is_eph]
            while len(pool) >= cap:
                victim = min(pool, key=lambda k: self.chats[k].used)
                pool.remove(victim)
                _end(self.chats.pop(victim).proc)
            inline = chat_id.startswith(("dwsuggest", "xmlsuggest"))
            proc = self._start(model, inline=True) if inline else self._start(model)
            chat = self.chats[chat_id] = ClaudeChat(proc, model)
            return chat

    def warm(self, chat_id, req):
        self._chat(chat_id, (req.get("model") or "", effort_of(req)))

    def pending(self, chat_id, req):
        chat = self.chats.get(chat_id)
        same = chat and chat.proc.poll() is None and chat.model == (req.get("model") or "", effort_of(req))
        return unsent(chat.sent if same else {}, req)

    def stop(self, chat_id, end=True):
        with self.lock:
            chat = self.chats.pop(chat_id, None)
        if chat:
            _end(chat.proc)

    def _drop(self, chat_id, chat):
        with self.lock:
            if self.chats.get(chat_id) is chat:
                del self.chats[chat_id]
        _end(chat.proc)

    def reap(self):
        with self.lock:
            idle = [k for k, c in self.chats.items() if time.monotonic() - c.used > IDLE or c.proc.poll() is not None]
            gone = [self.chats.pop(k) for k in idle]
        for c in gone:
            _end(c.proc)

    def close(self):
        for chat_id in list(self.chats):
            self.stop(chat_id)

    def _prepend_system_on_first_turn(self):
        return False

    def ask(self, chat_id, req):
        chat = self._chat(chat_id, (req.get("model") or "", effort_of(req)))
        with chat.lock:
            chat.used = time.monotonic()
            was_fresh = chat.fresh
            message = compose(chat.sent, chat.fresh, req)
            if was_fresh and self._prepend_system_on_first_turn():
                message = SYSTEM + "\n\n" + message
            chat.fresh = False
            t0 = time.monotonic()
            try:
                chat.proc.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": message}}) + "\n")
                chat.proc.stdin.flush()
            except OSError:
                yield {"type": "error", "message": self._failure(chat)}
                self._drop(chat_id, chat)
                return
            timed_out = threading.Event()
            timer = [None]
            def _arm():
                if timer[0]:
                    timer[0].cancel()
                t = threading.Timer(CLAUDE_TIMEOUT, lambda: (timed_out.set(), _end(chat.proc)))
                t.daemon = True
                t.start()
                timer[0] = t
            _arm()
            streamed = False
            try:
                for line in chat.proc.stdout:
                    _arm()
                    try:
                        ev = json.loads(line)
                    except ValueError:
                        continue
                    kind = ev.get("type")
                    if kind == "system" and ev.get("subtype") == "init":
                        yield {"type": "start", "model": ev.get("model") or ""}
                    elif kind == "stream_event":
                        e = ev.get("event") or {}
                        delta = e.get("delta") or {}
                        if e.get("type") == "content_block_delta" and delta.get("type") == "text_delta":
                            txt = delta.get("text") or ""
                            if txt:
                                streamed = True
                                yield {"type": "text", "text": txt}
                    elif kind == "assistant" and not streamed:
                        # Fallback for stream-json emitters that send full assistant message blocks without stream_event deltas
                        content = ((ev.get("message") or {}).get("content")) or []
                        for block in (content if isinstance(content, list) else []):
                            if isinstance(block, dict) and block.get("type") == "text" and block.get("text"):
                                streamed = True
                                yield {"type": "text", "text": block["text"]}
                    elif kind == "result":
                        chat.used = time.monotonic()
                        if ev.get("is_error"):
                            result = ev.get("result") or ""
                            yield {"type": "error", "message": self.signed_out if re.search(r"log ?in|sign ?in|auth", result, re.I) else result or f"{self.name} could not answer."}
                        else:
                            if not streamed and isinstance(ev.get("result"), str) and ev["result"]:
                                yield {"type": "text", "text": ev["result"]}
                            yield {"type": "done", "ms": round((time.monotonic() - t0) * 1000)}
                        return
            finally:
                if timer[0]:
                    timer[0].cancel()
            yield {"type": "error", "message": f"{self.name} stopped answering." if timed_out.is_set() else self._failure(chat)}
        self._drop(chat_id, chat)

    def _failure(self, chat):
        try:
            chat.proc.wait(timeout=2)
            err = (chat.proc.stderr.read() or "").strip()
        except (OSError, subprocess.TimeoutExpired, ValueError):
            err = ""
        if re.search(r"log ?in|sign ?in|auth|credential|api key", err, re.I):
            return self.signed_out
        return err.splitlines()[-1] if err else f"{self.name} stopped before answering."


class AntigravityCli(Claude):
    """Google Antigravity CLI (`agy`): speaks persistent stream-json over stdio with dynamic `agy models`."""
    id, name = "agy", "Antigravity"
    signed_out = "Antigravity CLI is not signed in. Click Sign in on the Setup page or run `agy` once in a terminal."

    def __init__(self, root):
        self.exe = find_agy()
        self.root = root
        self.chats = {}
        self.lock = threading.Lock()
        self._cached_models = None
        self._models_checked_at = 0

    def refresh(self):
        self.exe = find_agy()

    def _prepend_system_on_first_turn(self):
        return True

    def models(self):
        if not self.exe:
            return []
        now = time.monotonic()
        if self._cached_models and now - self._models_checked_at < 300:
            return self._cached_models
        self._models_checked_at = now
        try:
            r = subprocess.run([self.exe, "models"], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=6, env=_env_with_bins())
            out = (r.stdout or "")
            if r.returncode == 0 and "please sign in" not in out.lower():
                parsed = [{"id": "", "name": "Default"}]
                seen = {""}
                for raw in out.splitlines():
                    line = raw.strip()
                    if not line or line.lower().startswith(("fetching", "available", "model", "---")):
                        continue
                    tok = line.split()[0].strip("*•-")
                    if tok and MODEL_ID.match(tok) and tok not in seen:
                        seen.add(tok)
                        parsed.append({"id": tok, "name": tok})
                if len(parsed) > 1:
                    self._cached_models = parsed
                    return parsed
        except (OSError, subprocess.SubprocessError):
            pass
        return AGY_FALLBACK_MODELS

    def _start(self, model):
        model, effort = model
        args = [self.exe, "-p", "--input-format", "stream-json", "--output-format", "stream-json",
                "--disable-slash-commands", "--sandbox", "--settings", '{"mcpServers":{}}',
                "--effort", effort, *(["--model", model] if model else [])]
        return subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                cwd=os.path.join(self.root, "work"), env=_env_with_bins(),
                                text=True, encoding="utf-8", bufsize=1, **NEW_GROUP)


# ------------------------------------------------------------------ Single-turn Stdin CLIs (Gemini CLI, Copilot, OpenCode)

class StdinCliBase:
    """Fast single-turn CLI invocation fed via stdin in an empty workspace directory (supports immediate cancel)."""
    id, name = "", ""
    signed_out = ""

    def __init__(self, root):
        self.root = root
        self.exe = None
        self.active = {}   # chat_id -> Popen
        self.lock = threading.Lock()
        self.refresh()

    def refresh(self):
        pass

    def models(self):
        return [{"id": "", "name": "Default"}]

    def warm(self, chat_id, req):
        pass

    def pending(self, chat_id, req):
        return False   # single-turn stdin CLI: never burn a speculative prime() call before user presses Send

    def stop(self, chat_id, end=False):
        with self.lock:
            proc = self.active.pop(chat_id, None)
        if proc:
            _end(proc)

    def reap(self):
        with self.lock:
            dead = [k for k, p in self.active.items() if p.poll() is not None]
            for k in dead:
                self.active.pop(k, None)

    def close(self):
        with self.lock:
            procs = list(self.active.values())
            self.active.clear()
        for p in procs:
            _end(p)

    def _build_cmd(self, model, effort):
        raise NotImplementedError

    def _parse_stdout(self, proc):
        for chunk in iter(lambda: proc.stdout.read(256), ""):
            if chunk:
                yield ("text", chunk)

    def ask(self, chat_id, req):
        self.refresh()
        if not self.exe:
            yield {"type": "error", "message": f"{self.name} is not installed on this computer."}
            return
        model = str(req.get("model") or "").strip()
        cmd, resolved_model = self._build_cmd(model, effort_of(req))
        payload = SYSTEM + "\n\n" + compose({}, True, req)
        t0 = time.monotonic()
        try:
            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    cwd=os.path.join(self.root, "work"), env=_env_with_bins(),
                                    text=True, encoding="utf-8", **NEW_GROUP)
        except OSError as e:
            yield {"type": "error", "message": str(e)}
            return
        with self.lock:
            old = self.active.get(chat_id)
            self.active[chat_id] = proc
        if old:
            _end(old)
        yield {"type": "start", "model": resolved_model or model or "default"}
        try:
            proc.stdin.write(payload)
            proc.stdin.close()
            proc.stdin = None
        except OSError:
            pass
        timed_out = threading.Event()
        timer = threading.Timer(CLAUDE_TIMEOUT, lambda: (timed_out.set(), _end(proc)))
        timer.daemon = True
        timer.start()
        buf_err = []
        try:
            for kind, val in self._parse_stdout(proc):
                if kind == "error":
                    yield {"type": "error", "message": val}
                    return
                if val:
                    if "[API Error:" in val:
                        buf_err.append(val)
                    else:
                        yield {"type": "text", "text": val}
            proc.wait(timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            pass
        finally:
            timer.cancel()
            with self.lock:
                if self.active.get(chat_id) is proc:
                    self.active.pop(chat_id, None)
        err_text = ("".join(buf_err) + "\n" + ((proc.stderr.read() if proc.stderr else "") or "")).strip()
        if timed_out.is_set():
            yield {"type": "error", "message": f"{self.name} timed out."}
            return
        if proc.returncode not in (0, None) or buf_err:
            if re.search(r"log ?in|sign ?in|oauth|auth|api[_ ]key|unauthenticated", err_text, re.I) and self.signed_out:
                yield {"type": "error", "message": self.signed_out}
            else:
                # Extract clean human message from nested JSON API errors if present
                m = re.search(r'\\"message\\":\s*\\"([^\\"]+)', err_text) or re.search(r'"message":\s*"([^"]+)"', err_text)
                clean_err = m.group(1) if m else (err_text.splitlines()[-1] if err_text else f"{self.name} exited with code {proc.returncode}.")
                yield {"type": "error", "message": clean_err}
            return
        yield {"type": "done", "ms": round((time.monotonic() - t0) * 1000)}


class GeminiCli(StdinCliBase):
    id, name = "gemini", "Gemini CLI"
    signed_out = "Gemini CLI is not signed in. Click Sign in on the Setup page or run `gemini` once in a terminal."

    def __init__(self, root):
        self._ver = ""
        super().__init__(root)

    def refresh(self):
        self.exe = find_gemini()
        if self.exe and not self._ver:
            self._ver = version_of(self.exe)

    def models(self):
        return GEMINI_MODELS

    def _older_cli(self):
        try:
            parts = [int(x) for x in re.findall(r"\d+", self._ver)[:2]]
            return len(parts) >= 2 and (parts[0], parts[1]) < (0, 20)
        except ValueError:
            return False

    def _build_cmd(self, model, effort):
        # Older @google/gemini-cli (<0.20) defaulted to retired gemini-2.5-pro when -m was omitted; select gemini-3.5-flash.
        effective = model or ("gemini-3.5-flash" if self._older_cli() else "")
        args = [self.exe, "--telemetry=false"]
        if effective:
            args += ["-m", effective]
        args += ["-p", "Follow the system instructions and answer the developer's request at the end of stdin."]
        return args, (effective or "gemini")


class CopilotCli(StdinCliBase):
    id, name = "copilot", "GitHub Copilot"
    signed_out = "GitHub Copilot CLI is not signed in. Run `copilot` once in a terminal and sign in with GitHub."

    def refresh(self):
        self.exe = find_copilot()

    def models(self):
        return COPILOT_MODELS

    def _build_cmd(self, model, effort):
        args = [self.exe, "-s"]
        if model:
            args += ["--model", model]
        args += ["-p", "Follow the system instructions and answer the developer's request from stdin."]
        return args, (model or "copilot")


class OpenCodeCli(StdinCliBase):
    id, name = "opencode", "OpenCode"
    signed_out = "OpenCode CLI could not authenticate. Run `opencode auth login` in a terminal."

    def __init__(self, root):
        self._cached_models = None
        self._checked_at = 0
        super().__init__(root)

    def refresh(self):
        self.exe = find_opencode()

    def models(self):
        if not self.exe:
            return []
        # Read configured models passively from ~/.config/opencode/opencode.json (never spawn opencode
        # from Chrome's native-messaging host on discovery, which triggers Bun's ad-hoc dylib Gatekeeper alert).
        out = [{"id": "", "name": "Default"}]
        seen = {""}
        cfg_path = os.path.expanduser("~/.config/opencode/opencode.json")
        try:
            cfg = json.load(open(cfg_path, encoding="utf-8"))
            if isinstance(cfg, dict):
                default_m = str(cfg.get("model") or "").strip()
                if default_m and MODEL_ID.match(default_m) and default_m not in seen:
                    seen.add(default_m)
                    out.append({"id": default_m, "name": default_m})
                for pname, pcfg in (cfg.get("provider") or {}).items():
                    for mid in ((pcfg or {}).get("models") or {}).keys():
                        full = f"{pname}/{mid}" if "/" not in str(mid) else str(mid)
                        if MODEL_ID.match(full) and full not in seen:
                            seen.add(full)
                            out.append({"id": full, "name": full})
        except (OSError, ValueError, TypeError):
            pass
        return out[:40]

    def _build_cmd(self, model, effort):
        args = [self.exe, "run", "--format", "json"]
        if model:
            args += ["-m", model]
        args += ["Follow the system instructions and answer the developer's request from stdin."]
        return args, (model or "opencode")

    def _parse_stdout(self, proc):
        for line in proc.stdout:
            s = line.strip()
            if not s:
                continue
            try:
                ev = json.loads(s)
                if ev.get("type") == "text":
                    txt = ((ev.get("part") or {}).get("text")) or ev.get("text") or ""
                    if txt:
                        yield ("text", txt)
                elif ev.get("type") == "error":
                    yield ("error", str((ev.get("error") or {}).get("message") or ev.get("message") or "OpenCode failed."))
            except ValueError:
                yield ("text", line)


# ------------------------------------------------------------------ Local OpenAI-Compatible HTTP Server (LM Studio / Ollama)

class LocalOpenAI:
    id, name = "local", "Local Server"

    def __init__(self, root):
        self.root = root
        self.active = {}   # chat_id -> threading.Event (abort flag)
        self.lock = threading.Lock()
        self._probe = probe_local_openai()

    @property
    def exe(self):
        self._probe = probe_local_openai()
        return self._probe["base"] if self._probe else None

    def refresh(self):
        self._probe = probe_local_openai()

    def models(self):
        p = self._probe or probe_local_openai()
        return p["models"] if p else []

    def warm(self, chat_id, req):
        pass

    def pending(self, chat_id, req):
        return False

    def stop(self, chat_id, end=False):
        with self.lock:
            ev = self.active.pop(chat_id, None)
        if ev:
            ev.set()

    def reap(self):
        pass

    def close(self):
        with self.lock:
            evs = list(self.active.values())
            self.active.clear()
        for ev in evs:
            ev.set()

    def ask(self, chat_id, req):
        p = probe_local_openai()
        if not p:
            yield {"type": "error", "message": "No local OpenAI-compatible server is running on 127.0.0.1:1234 or 127.0.0.1:11434."}
            return
        model = str(req.get("model") or "").strip() or (p["models"][0]["id"] if p["models"] else "")
        cancel = threading.Event()
        with self.lock:
            old = self.active.get(chat_id)
            self.active[chat_id] = cancel
        if old:
            old.set()
        yield {"type": "start", "model": model}
        body = json.dumps({
            "model": model,
            "stream": True,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": compose({}, True, req)},
            ],
        }).encode("utf-8")
        t0 = time.monotonic()
        try:
            http_req = urllib.request.Request(f"{p['base']}/chat/completions", data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(http_req, timeout=CLAUDE_TIMEOUT) as resp:
                for raw in resp:
                    if cancel.is_set():
                        return
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data:"):
                        continue
                    payload = line[5:].strip()
                    if payload == "[DONE]":
                        break
                    try:
                        chunk = json.loads(payload)
                        delta = (((chunk.get("choices") or [{}])[0]).get("delta") or {}).get("content") or ""
                        if delta:
                            yield {"type": "text", "text": delta}
                    except ValueError:
                        continue
            yield {"type": "done", "ms": round((time.monotonic() - t0) * 1000)}
        except (OSError, urllib.error.URLError) as e:
            if not cancel.is_set():
                yield {"type": "error", "message": f"Local server error: {e}"}
        finally:
            with self.lock:
                if self.active.get(chat_id) is cancel:
                    self.active.pop(chat_id, None)


# ------------------------------------------------------------------ Codex

class CodexChat:
    def __init__(self):
        self.lock = threading.Lock()
        self.thread = None
        self.default = ""         # the model the thread started with (the user's Codex default)
        self.model = ""           # the one it uses now
        self.turn = None
        self.sent = {}
        self.used = time.monotonic()
        self.fresh = True


class Codex:
    """One `codex app-server` (JSON-RPC over stdio) for every chat: a reader thread hands replies to the request
    waiting for them and notifications to the chat (thread) they belong to."""
    id, name = "codex", "Codex"
    signed_out = "Codex is not signed in on this computer. Run `codex` in a terminal once and sign in with ChatGPT."

    def __init__(self, root):
        self.exe = find_codex()
        self.root = root
        self.proc = None
        self.lock = threading.Lock()      # starting the process
        self.write_lock = threading.Lock()
        self.n = 0
        self.replies = {}                 # request id -> Queue for its reply
        self.events = {}                  # thread id -> Queue of its notifications
        self.chats = {}
        self.used = time.monotonic()
        self.problem = None               # why it cannot answer (signed out), once known
        self.model_list = None

    def refresh(self):
        self.exe = find_codex()

    def _running(self):
        with self.lock:
            if self.proc and self.proc.poll() is None:
                return
            self.chats.clear()
            self.problem = None
            self.model_list = None
            args = [self.exe, "app-server", "-c", "mcp_servers={}", "-c", "features.shell_tool=false"]
            self.proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                         cwd=os.path.join(self.root, "work"), env=_env_with_bins(),
                                         text=True, encoding="utf-8", bufsize=1, **NEW_GROUP)
            threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()
            try:
                self._call("initialize", {"clientInfo": {"name": "m4view", "title": "M4View", "version": "0.2.16"}})
                self._send({"method": "initialized", "params": {}})
                account = self._call("account/read", {}, timeout=60)
            except (RuntimeError, OSError):
                _end(self.proc)
                self.proc = None
                raise
            if not (account or {}).get("account"):
                self.problem = self.signed_out

    def _send(self, msg):
        with self.write_lock:
            self.proc.stdin.write(json.dumps(msg) + "\n")
            self.proc.stdin.flush()

    def _call(self, method, params, timeout=30):
        with self.write_lock:
            self.n += 1
            rid = self.n
            box = self.replies[rid] = queue.Queue()
        self._send({"id": rid, "method": method, "params": params})
        try:
            reply = box.get(timeout=timeout)
        except queue.Empty:
            raise RuntimeError(f"Codex did not answer {method} in {timeout} s.")
        finally:
            self.replies.pop(rid, None)
        if "error" in reply:
            raise RuntimeError((reply["error"] or {}).get("message") or f"Codex refused {method}.")
        return reply.get("result")

    def _read(self, proc):
        for line in proc.stdout:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if "id" in msg and "method" not in msg:
                box = self.replies.get(msg["id"])
                if box:
                    box.put(msg)
            elif "id" in msg:
                self._send({"id": msg["id"], "error": {"code": -32601, "message": "Not available in M4View."}})
            else:
                thread = (msg.get("params") or {}).get("threadId")
                if thread in self.events:
                    self.events[thread].put(msg)
        for box in list(self.events.values()):
            box.put(None)

    def _chat(self, chat_id):
        self._running()
        if self.problem:
            raise RuntimeError(self.problem)
        chat = self.chats.setdefault(chat_id, CodexChat())
        with chat.lock:
            if not chat.thread:
                r = self._call("thread/start", {"cwd": os.path.join(self.root, "work"), "sandbox": "read-only",
                                                "approvalPolicy": "never", "ephemeral": True, "developerInstructions": SYSTEM})
                chat.thread = r["thread"]["id"]
                chat.default = chat.model = r.get("model") or ""
                self.events[chat.thread] = queue.Queue()
        return chat

    def models(self):
        """The models this account offers (known once the process runs), the default first."""
        if self.model_list is None and self.proc and self.proc.poll() is None and not self.problem:
            try:
                data = (self._call("model/list", {}) or {}).get("data") or []
                shown = [m for m in data if not m.get("hidden")]
                self.model_list = [{"id": "", "name": "Default"}] + [
                    {"id": m.get("id") or m.get("model"), "name": m.get("displayName") or m.get("id")} for m in shown]
            except (RuntimeError, OSError):
                pass
        return self.model_list or [{"id": "", "name": "Default"}]

    def warm(self, chat_id, req):
        self._chat(chat_id)

    def pending(self, chat_id, req):
        chat = self.chats.get(chat_id)
        return unsent(chat.sent if chat else {}, req)

    def stop(self, chat_id, end=False):
        chat = self.chats.get(chat_id)
        if not chat:
            return
        active = chat.turn
        if active and self.proc and self.proc.poll() is None:
            try:
                self._call("turn/interrupt", {"threadId": chat.thread, "turnId": active}, timeout=5)
            except (RuntimeError, OSError):
                pass
        if end or not active:
            self.chats.pop(chat_id, None)
            if chat.thread:
                self.events.pop(chat.thread, None)

    def reap(self):
        if self.proc and self.proc.poll() is None and time.monotonic() - self.used > IDLE:
            self.close()

    def close(self):
        with self.lock:
            if self.proc:
                _end(self.proc)
            self.proc = None
            self.chats.clear()
            self.events.clear()

    def ask(self, chat_id, req):
        self.used = time.monotonic()
        try:
            chat = self._chat(chat_id)
        except (RuntimeError, OSError) as e:
            yield {"type": "error", "message": str(e)}
            return
        with chat.lock:
            box = self.events[chat.thread]
            while not box.empty():
                box.get_nowait()
            want = req.get("model") or chat.default
            switch = {"model": want} if want and want != chat.model else {}
            chat.model = want or chat.model
            yield {"type": "start", "model": chat.model}
            message = compose(chat.sent, chat.fresh, req)
            chat.fresh = False
            t0 = time.monotonic()
            try:
                r = self._call("turn/start", {"threadId": chat.thread, "effort": effort_of(req), **switch,
                                              "input": [{"type": "text", "text": message}]})
            except (RuntimeError, OSError) as e:
                yield {"type": "error", "message": str(e)}
                return
            chat.turn = r["turn"]["id"]
            streamed = False
            try:
                while True:
                    try:
                        msg = box.get(timeout=300)
                    except queue.Empty:
                        yield {"type": "error", "message": "Codex stopped answering."}
                        return
                    if msg is None:
                        yield {"type": "error", "message": "Codex stopped before answering."}
                        return
                    method, params = msg.get("method"), msg.get("params") or {}
                    if params.get("turnId", chat.turn) != chat.turn and method != "turn/completed":
                        continue
                    if method == "item/agentMessage/delta":
                        streamed = True
                        yield {"type": "text", "text": params.get("delta") or ""}
                    elif method == "item/completed" and not streamed and (params.get("item") or {}).get("type") == "agentMessage":
                        yield {"type": "text", "text": params["item"].get("text") or ""}
                    elif method == "error" and not params.get("willRetry"):
                        yield {"type": "error", "message": ((params.get("error") or {}).get("message")) or "Codex could not answer."}
                        return
                    elif method == "turn/completed" and (params.get("turn") or {}).get("id") == chat.turn:
                        turn = params["turn"]
                        if turn.get("error"):
                            yield {"type": "error", "message": turn["error"].get("message") or "Codex could not answer."}
                        else:
                            yield {"type": "done", "ms": round((time.monotonic() - t0) * 1000)}
                        return
            finally:
                chat.turn = None
                chat.used = self.used = time.monotonic()


# ------------------------------------------------------------------ Unified Assistant Orchestrator

def _build_providers(root):
    classes = (GeminiCli, AntigravityCli, Claude, Codex, CopilotCli, OpenCodeCli, LocalOpenAI)
    return {p.id: p for p in (cls(root) for cls in classes)}


def discover_providers():
    """Full discovery snapshot for setup.html (mfv_helper.py `tools` command)."""
    tmp = tempfile.mkdtemp(prefix="mfv-ai-probe-")
    try:
        provs = _build_providers(tmp)
        out = []
        for pid in PROVIDER_ORDER:
            p = provs[pid]
            exe = p.exe
            meta = PROVIDER_META[pid]
            installed = bool(exe)
            ver = "running" if (pid == "local" and installed) else (version_of(exe, pid) if installed else None)
            signed = True if (pid == "local" and installed) else (auth_status(pid, exe) if installed else None)
            out.append({
                "id": pid,
                "name": meta["name"],
                "what": meta["what"],
                "installed": installed,
                "version": ver,
                "signedIn": signed,
                "signIn": meta["signIn"],
                "canInstall": meta["install"],
                "models": p.models() if installed else [],
            })
        return out
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


class Assistant:
    def __init__(self):
        self.root = tempfile.mkdtemp(prefix="mule-flow-viewer-ai-")
        with open(os.path.join(self.root, "system.txt"), "w", encoding="utf-8") as f:
            f.write(SYSTEM)
        with open(os.path.join(self.root, "inline_system.txt"), "w", encoding="utf-8") as f:
            f.write("You are a fast inline code completion engine for Mule 4 XML and DataWeave 2.0. Reply ONLY with the exact code to insert at the cursor, with no prose and no markdown fences.")
        os.makedirs(os.path.join(self.root, "work"))
        self.providers = _build_providers(self.root)
        self.versions = {}
        threading.Thread(target=self._reap, daemon=True).start()

    def info(self):
        out = []
        for pid in PROVIDER_ORDER:
            if not feature_on(pid):
                continue          # switched off on the setup page
            p = self.providers[pid]
            p.refresh()
            exe = p.exe
            if exe and pid != "local" and pid not in self.versions:
                self.versions[pid] = version_of(exe, pid)
            # Hide optional CLIs that are not installed (except keep top 3 mainstream ones if NONE at all are installed so Ask can show install guide)
            out.append({
                "id": pid,
                "name": p.name,
                "installed": bool(exe),
                "version": "running" if (pid == "local" and exe) else self.versions.get(pid, ""),
                "models": p.models() if exe else [],
            })
        if any(x["installed"] for x in out):
            # Render installed CLIs first, followed by main installable ones so the dropdown stays crisp
            out.sort(key=lambda x: (not x["installed"], PROVIDER_ORDER.index(x["id"])))
        return {"providers": out, "defaults": get_defaults(), "maxConcurrent": MAX_SLOTS}

    def update_defaults(self, req):
        saved = set_defaults((req or {}).get("defaults") or [])
        return {"ok": True, "defaults": saved}

    def _provider(self, req):
        pid = str(req.get("provider") or "").strip()
        p = self.providers.get(pid)
        if p:
            p.refresh()
        ok = (p and p.exe and feature_on(p.id) and CHAT_ID.match(req.get("chat") or "")
              and MODEL_ID.match(str(req.get("model") or "")) and (req.get("effort") or "low") in EFFORTS)
        return p if ok else None

    def warm(self, req):
        """Starts the chat; {ok, models}."""
        p = self._provider(req)
        if not p:
            return {"ok": False}
        try:
            p.warm(req["chat"], req)
        except (RuntimeError, OSError) as e:
            return {"ok": False, "message": str(e)}
        return {"ok": True, "models": p.models()}

    def prime(self, req):
        """Hands the chat the files of what is on screen before any question about them: {ok, primed, ms}."""
        p = self._provider(req)
        if not p:
            return {"ok": False}
        if not p.pending(req["chat"], req):
            return {"ok": True, "primed": False}
        t0, problem = time.monotonic(), None
        for ev in p.ask(req["chat"], {**req, "text": PRIME}):
            if ev["type"] == "error":
                problem = ev["message"]
        if problem:
            return {"ok": False, "message": problem}
        return {"ok": True, "primed": True, "ms": round((time.monotonic() - t0) * 1000)}

    def stop(self, req):
        p = self._provider(req)
        if p:
            p.stop(req["chat"], end=bool(req.get("end")))

    def ask(self, req):
        """Yields the events of one answer."""
        p = self._provider(req)
        if not p:
            yield {"type": "error", "message": "That assistant is not installed or enabled on this computer."}
            return
        yield from p.ask(req["chat"], req)

    def fast_hint(self, req):
        return fast_hint(req)

    def local_vertex_info(self):
        return local_vertex_info()

    def read_fast_hints_config(self):
        return read_fast_hints_config()

    def write_fast_hints_config(self, cfg):
        return write_fast_hints_config(cfg)

    def close(self):
        for p in self.providers.values():
            p.close()
        shutil.rmtree(self.root, ignore_errors=True)

    def _reap(self):
        while True:
            time.sleep(30)
            for p in self.providers.values():
                p.reap()


_FAST_HINT_LOCK = threading.Lock()
_FAST_HINT_CONNS = {}  # (scheme, host, port) -> http.client.HTTPConnection / HTTPSConnection
_FAST_HINT_SYSTEM = (
    "You are an ultra-fast inline code autocomplete engine for Mule 4 DataWeave 2.0 and XML. "
    "Reply ONLY with the exact code to insert at ⟨CURSOR⟩: no prose, no explanation, no markdown fences, "
    "and never repeat text already before or after ⟨CURSOR⟩. Complete 1-3 concise lines matching indentation."
)
_FAST_HINT_URLS = {
    "cerebras": "https://api.cerebras.ai/v1/chat/completions",
    "groq": "https://api.groq.com/openai/v1/chat/completions",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
    "codestral": "https://codestral.mistral.ai/v1/fim/completions",
}


def _read_local_vertex():
    """Reads local Vertex options from ~/.config/opencode/opencode.json if present (never exposed to browser)."""
    path = os.path.expanduser("~/.config/opencode/opencode.json")
    try:
        with open(path, encoding="utf-8") as f:
            cfg = json.load(f)
        opts = (cfg.get("provider") or {}).get("google-vertex", {}).get("options") or {}
        base = str(opts.get("baseURL") or "").strip().rstrip("/")
        key = str(opts.get("apiKey") or "").strip()
        if base and key and base.startswith("https://"):
            return {"base_url": base, "api_key": key, "location": str(opts.get("location") or "")}
    except (OSError, ValueError, TypeError):
        pass
    return None


_FAST_HINTS_CONFIG_PATH = os.path.expanduser("~/.mule-flow-viewer/fast-hints.json")


def read_fast_hints_config():
    """Reads persisted Fast Hints config from ~/.mule-flow-viewer/fast-hints.json (user-only 0600)."""
    try:
        with open(_FAST_HINTS_CONFIG_PATH, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict):
            return data
    except (OSError, ValueError):
        pass
    return {"enabled": False, "active": "groq", "profiles": {}}


def write_fast_hints_config(cfg):
    """Persists Fast Hints config locally (0600) so keys survive helper/browser restarts."""
    if not isinstance(cfg, dict):
        return {"error": "Invalid config."}
    folder = os.path.dirname(_FAST_HINTS_CONFIG_PATH)
    os.makedirs(folder, mode=0o700, exist_ok=True)
    tmp = _FAST_HINTS_CONFIG_PATH + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    os.replace(tmp, _FAST_HINTS_CONFIG_PATH)
    return {"ok": True}


def local_vertex_info():
    """Safe metadata for the UI (never returns the API key)."""
    v = _read_local_vertex()
    if not v:
        return {"found": False}
    return {"found": True, "location": v["location"], "model": "gemini-3.5-flash-lite"}


def fast_hint(req):
    """Direct persistent-keep-alive HTTPS inline completion (~150-650ms) — zero CLI subprocess."""
    provider = str(req.get("provider") or "").strip().lower()
    model = str(req.get("model") or "").strip()
    prompt = str(req.get("prompt") or "")
    suffix = str(req.get("suffix") or "")
    api_key = str(req.get("apiKey") or "").strip()
    base_url = str(req.get("baseUrl") or "").strip()
    use_local_vertex = bool(req.get("useLocalVertex"))
    if not prompt or not model:
        return {"error": "Missing prompt or model."}

    if provider == "vertex":
        if use_local_vertex:
            v = _read_local_vertex()
            if not v:
                return {"error": "Local Vertex config not found (~/.config/opencode/opencode.json)."}
            base_url = v["base_url"]
            api_key = v["api_key"]
        if not base_url.startswith("https://") or not api_key:
            return {"error": "Vertex requires an https:// base URL and API key."}
        url = f"{base_url.rstrip('/')}/models/{urllib.parse.quote(model, safe='')}:generateContent?key={urllib.parse.quote(api_key, safe='')}"
        kind = "gemini"
    elif provider == "gemini":
        if not api_key:
            return {"error": "Gemini AI Studio requires an API key."}
        url = _FAST_HINT_URLS["gemini"].format(model=urllib.parse.quote(model, safe="")) + f"?key={urllib.parse.quote(api_key, safe='')}"
        kind = "gemini"
    elif provider == "codestral":
        if not api_key:
            return {"error": "Codestral requires an API key."}
        url = _FAST_HINT_URLS["codestral"]
        kind = "fim"
    elif provider in ("cerebras", "groq"):
        if not api_key:
            return {"error": f"{provider.title()} requires an API key."}
        url = _FAST_HINT_URLS[provider]
        kind = "openai"
    elif provider == "custom":
        u_chk = urllib.parse.urlparse(base_url)
        if not (u_chk.scheme == "https" or (u_chk.scheme == "http" and u_chk.hostname in ("127.0.0.1", "localhost"))):
            return {"error": "Custom endpoint must be https:// or http://127.0.0.1 / localhost."}
        url = base_url
        kind = "openai"
    else:
        return {"error": f"Unknown fast-hint provider: {provider}"}

    headers = {"Content-Type": "application/json", "Connection": "keep-alive"}
    if kind == "gemini":
        payload = {
            "systemInstruction": {"parts": [{"text": _FAST_HINT_SYSTEM}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.0, "maxOutputTokens": 72, "thinkingConfig": {"thinkingBudget": 0}},
        }
    elif kind == "fim":
        headers["Authorization"] = f"Bearer {api_key}"
        payload = {"model": model, "prompt": prompt, "suffix": suffix, "temperature": 0.0, "max_tokens": 72, "stop": ["\n\n"]}
    else:
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        payload = {
            "model": model,
            "temperature": 0.0,
            "messages": [
                {"role": "system", "content": _FAST_HINT_SYSTEM},
                {"role": "user", "content": prompt},
            ],
        }
        ml = model.lower()
        if provider in ("groq", "cerebras") and "qwen" in ml:
            payload["reasoning_effort"] = "none"
            payload["max_completion_tokens"] = 72
        elif provider in ("groq", "cerebras") and "gpt-oss" in ml:
            payload["reasoning_effort"] = "low"
            payload["max_completion_tokens"] = 200
        else:
            payload["max_tokens"] = 72

    u = urllib.parse.urlparse(url)
    path_q = u.path + (f"?{u.query}" if u.query else "")
    body_bytes = json.dumps(payload).encode("utf-8")
    conn_key = (u.scheme, u.hostname, u.port or (443 if u.scheme == "https" else 80))

    t0 = time.monotonic()
    last_err = None
    with _FAST_HINT_LOCK:
        for attempt in range(2):
            conn = _FAST_HINT_CONNS.get(conn_key)
            if conn is None:
                cls = http.client.HTTPSConnection if u.scheme == "https" else http.client.HTTPConnection
                conn = cls(u.hostname, u.port, timeout=8)
                _FAST_HINT_CONNS[conn_key] = conn
            try:
                conn.request("POST", path_q, body=body_bytes, headers=headers)
                resp = conn.getresponse()
                raw = resp.read().decode("utf-8", "replace")
                ms = round((time.monotonic() - t0) * 1000)
                if resp.status != 200:
                    try:
                        ej = json.loads(raw)
                        msg = (ej.get("error") or {}).get("message") if isinstance(ej.get("error"), dict) else ej.get("message")
                    except ValueError:
                        msg = ""
                    return {"error": f"HTTP {resp.status}: {msg or raw[:160]}", "ms": ms}
                data = json.loads(raw)
                if kind == "gemini":
                    parts = ((data.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
                    text = "".join(p.get("text", "") for p in parts)
                else:
                    ch = (data.get("choices") or [{}])[0]
                    text = (ch.get("message") or {}).get("content") if isinstance(ch.get("message"), dict) else ch.get("text", "")
                return {"text": str(text or ""), "ms": ms}
            except (http.client.HTTPException, OSError, ValueError) as e:
                last_err = str(e)
                try:
                    conn.close()
                except Exception:
                    pass
                _FAST_HINT_CONNS.pop(conn_key, None)
                if attempt == 0:
                    continue
    return {"error": last_err or "Fast hint request failed."}
