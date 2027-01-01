# launcher.py
"""Dedicated entrypoint for the standalone Windows portable launcher.

Handles:
- Immediate GUI splash screen creation using tkinter.
- Suppressing console stream crashes in windowed GUI mode via NullWriter.
- Spawning system tray icon via pystray and Pillow (lazy-loaded).
- Auto-opening default browser pointing to the running backend.
- Launching the FastAPI server (importing and running app.py).
"""
import os
import runpy
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser

_INTERP_FLAGS = {"-I", "-u", "-B", "-E", "-s", "-S", "-O", "-q"}
_INTERP_FLAGS_WITH_ARG = {"-X", "-W"}


def parse_interpreter_args(argv):
    """Describe an interpreter-style run requested by argv (without argv[0]), or None."""
    flags = set()
    i = 0
    while i < len(argv):
        if argv[i] in _INTERP_FLAGS:
            flags.add(argv[i])
            i += 1
        elif argv[i] in _INTERP_FLAGS_WITH_ARG and i + 1 < len(argv):
            i += 2
        else:
            break
    rest = argv[i:]
    if not rest:
        return None
    head, tail = rest[0], rest[1:]
    if head == "-c" and tail:
        return {"kind": "code", "target": tail[0], "argv": ["-c"] + tail[1:], "flags": flags}
    if head == "-":
        return {"kind": "stdin", "target": None, "argv": ["-"] + tail, "flags": flags}
    if head == "-m" and tail:
        return {"kind": "module", "target": tail[0], "argv": tail, "flags": flags}
    if head.lower().endswith(".py"):
        return {"kind": "script", "target": head, "argv": rest, "flags": flags}
    return None


def run_interpreter(spec):
    """Run the described interpreter-style request; return the exit status."""
    import traceback
    import types

    flags = spec["flags"]
    # A windowed build has no stream when the parent passed no handle.
    for name, mode in (("stdin", "r"), ("stdout", "w"), ("stderr", "w")):
        if getattr(sys, name) is None:
            setattr(sys, name, open(os.devnull, mode))
    # Callers decode child output as UTF-8; a frozen interpreter ignores PYTHONIOENCODING.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass

    kind, target = spec["kind"], spec["target"]
    # A script that is not on disk but lives in the bundle runs as its bundled module.
    bundle = getattr(sys, "_MEIPASS", None)
    if kind == "script" and bundle and not os.path.isfile(target):
        try:
            rel = os.path.relpath(os.path.abspath(target), bundle)
        except ValueError:  # Windows: the two paths are on different drives
            rel = ".."
        if not rel.startswith(".."):
            kind, target = "module", os.path.splitext(rel)[0].replace(os.sep, ".")

    extra = []
    if not (flags & {"-I", "-E"}):
        extra = [p for p in os.environ.get("PYTHONPATH", "").split(os.pathsep) if p]
    first = []
    if "-I" not in flags:
        first = [os.path.dirname(os.path.abspath(target))] if kind == "script" else [os.getcwd()]
    sys.path[0:0] = first + extra
    sys.argv = list(spec["argv"])

    status = 0
    try:
        if kind == "script":
            runpy.run_path(target, run_name="__main__")
        elif kind == "module":
            runpy.run_module(target, run_name="__main__", alter_sys=True)
        else:
            if kind == "code":
                source, filename = target, "<string>"
            else:
                source, filename = sys.stdin.buffer.read(), "<stdin>"
            main = types.ModuleType("__main__")
            sys.modules["__main__"] = main
            exec(compile(source, filename, "exec"), main.__dict__)
    except SystemExit as exc:
        if isinstance(exc.code, int):
            status = exc.code
        elif exc.code is not None:
            print(exc.code, file=sys.stderr)
            status = 1
    except BaseException:
        traceback.print_exc()
        status = 1
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.flush()
        except Exception:
            pass
    return status


# PyInstaller multiprocessing children re-enter this executable with a private
# bootstrap argument. Consume it before splash/UI or application imports so a
# spawn-based worker does not relaunch the full desktop application.
if __name__ == "__main__":
    import multiprocessing
    multiprocessing.freeze_support()
    # The frozen executable doubles as the interpreter for child processes.
    if getattr(sys, "frozen", False):
        _interp_spec = parse_interpreter_args(sys.argv[1:])
        if _interp_spec:
            sys.exit(run_interpreter(_interp_spec))

# Define a dummy NullWriter to suppress standard stream crashes (isatty etc.) in GUI mode
class NullWriter:
    def __init__(self):
        self._devnull_fd = None
    def write(self, text):
        pass
    def flush(self):
        pass
    def isatty(self):
        return False
    def fileno(self):
        # MCP servers start with stderr=sys.stderr, and subprocess asks it for
        # a real descriptor. Without one, no server starts at all.
        if self._devnull_fd is None:
            self._devnull_fd = os.open(os.devnull, os.O_WRONLY)
        return self._devnull_fd

if sys.stdout is None:
    sys.stdout = NullWriter()
if sys.stderr is None:
    sys.stderr = NullWriter()


splash_root = None

INSTANCE_MUTEX = "OdysseusDesktopApp"
ERROR_ALREADY_EXISTS = 183
STARTUP_TIMEOUT = 180

# If running from a frozen PyInstaller bundle, launch the splash screen IMMEDIATELY
if getattr(sys, 'frozen', False):
    import tkinter as tk

    def show_splash_instantly():
        global splash_root
        try:
            splash_root = tk.Tk()
            splash_root.title("Odysseus")
            splash_root.overrideredirect(True)
            splash_root.configure(bg="#1a1c23")

            # Accented borders
            splash_root.config(highlightbackground="#e06c75", highlightcolor="#e06c75", highlightthickness=1)

            w, h = 360, 160
            ws = splash_root.winfo_screenwidth()
            hs = splash_root.winfo_screenheight()
            x = (ws - w) // 2
            y = (hs - h) // 2
            splash_root.geometry(f"{w}x{h}+{x}+{y}")

            tk.Label(splash_root, text="⛵ Odysseus", font=("Segoe UI", 22, "bold"), bg="#1a1c23", fg="#e06c75").pack(pady=(22, 2))
            tk.Label(splash_root, text="Launching background services...", font=("Segoe UI", 10), bg="#1a1c23", fg="#d1d4e0").pack(pady=2)
            tk.Label(splash_root, text="Please wait, this will take a few seconds.", font=("Segoe UI", 8, "italic"), bg="#1a1c23", fg="#5c6370").pack(pady=(12, 0))

            splash_root.attributes("-topmost", True)
            splash_root.mainloop()
        except Exception:
            pass

    # Launch the GUI splash screen immediately on a background thread
    threading.Thread(target=show_splash_instantly, daemon=True).start()


def create_tray_image():
    # Generate a beautiful 64x64 icon matching Odysseus brand red accent (#e06c75)
    from PIL import Image, ImageDraw
    image = Image.new('RGBA', (64, 64), (0, 0, 0, 0))
    dc = ImageDraw.Draw(image)
    accent_red = (224, 108, 117, 255)
    light_red = (224, 108, 117, 150)

    # Draw premium sailing boat
    dc.polygon([(32, 10), (32, 45), (12, 45)], fill=accent_red)
    dc.polygon([(32, 18), (32, 45), (48, 45)], fill=light_red)
    dc.polygon([(8, 48), (56, 48), (44, 56), (20, 56)], fill=accent_red)
    return image


def on_open_browser(icon, item, url):
    webbrowser.open(url)


def on_exit(icon, item):
    icon.stop()
    os._exit(0)


def setup_system_tray(url):
    try:
        import pystray
        icon_img = create_tray_image()
        menu = (
            pystray.MenuItem('Open Odysseus', lambda icon, item: on_open_browser(icon, item, url), default=True),
            pystray.MenuItem('Exit', on_exit)
        )
        tray_icon = pystray.Icon(
            "Odysseus",
            icon_img,
            "Odysseus",
            menu
        )
        tray_icon.run()
    except Exception:
        pass


def open_app_window(url):
    if sys.platform != "win32":
        webbrowser.open(url)
        return
    local = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("ProgramFiles", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(local, "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("ProgramFiles", ""), "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
    ]
    for exe in candidates:
        if exe and os.path.exists(exe):
            subprocess.Popen([exe, f"--app={url}", "--window-size=1280,900"])
            return
    browser = shutil.which("msedge") or shutil.which("chrome")
    if browser:
        subprocess.Popen([browser, f"--app={url}", "--window-size=1280,900"])
        return
    webbrowser.open(url)


def claim_single_instance():
    """Return False when Odysseus already runs for this user.

    The handle stays open until the process ends. The installer looks for the
    same name (AppMutex) before it replaces or removes the program.
    """
    if sys.platform != "win32":
        return True
    import ctypes
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW(None, False, INSTANCE_MUTEX)
    return ctypes.get_last_error() != ERROR_ALREADY_EXISTS


def port_answers(host, port):
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def port_is_free(host, port):
    # Windows lets two programs listen on one port when one of them uses all
    # addresses, so binding alone does not find every conflict.
    if port_answers(host, port):
        return False
    with socket.socket(socket.AF_INET6 if ":" in host else socket.AF_INET) as probe:
        try:
            probe.bind((host, port))
        except OSError:
            return False
    return True


def wait_for_server(host, port, timeout=STARTUP_TIMEOUT):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if port_answers(host, port):
            return True
        time.sleep(0.25)
    return False


def show_error(message):
    close_splash()
    if sys.platform == "win32":
        import ctypes
        # MB_ICONERROR | MB_SETFOREGROUND | MB_TOPMOST (the splash is topmost too)
        ctypes.windll.user32.MessageBoxW(None, message, "Odysseus", 0x10 | 0x10000 | 0x40000)
    else:
        print(message, file=sys.stderr)


def close_splash():
    try:
        global splash_root
        if splash_root:
            splash_root.after(0, splash_root.destroy)
    except Exception:
        pass


def open_browser(url, host, port):
    if wait_for_server(host, port):
        close_splash()
        open_app_window(url)
    else:
        show_error("Odysseus did not start in time. Close it from the tray icon, then open it again.")


if __name__ == "__main__":
    from dotenv import load_dotenv
    load_dotenv(encoding="utf-8-sig")

    bind_host = os.getenv("APP_BIND", "127.0.0.1")
    bind_port = int(os.getenv("APP_PORT", "7011"))
    # "All addresses" is not an address a browser can open.
    local_host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(bind_host, bind_host)
    url = f"http://[{local_host}]:{bind_port}" if ":" in local_host else f"http://{local_host}:{bind_port}"

    if getattr(sys, 'frozen', False):
        # Both checks come before the app import, which opens the database.
        # os._exit, because Tcl aborts when the interpreter ends under the splash.
        if not claim_single_instance():
            open_browser(url, local_host, bind_port)
            os._exit(0)
        if not port_is_free(local_host, bind_port):
            show_error(
                f"Another program is using port {bind_port}, so Odysseus cannot start.\n\n"
                "Close that program, then open Odysseus again."
            )
            os._exit(1)

    import uvicorn
    # Import the FastAPI app from app.py
    from app import app

    if getattr(sys, 'frozen', False):
        # Start browser manager thread
        threading.Thread(target=open_browser, args=(url, local_host, bind_port), daemon=True).start()
        # Start system tray manager thread
        threading.Thread(target=setup_system_tray, args=(url,), daemon=True).start()

    uvicorn.run(app, host=bind_host, port=bind_port, log_level="info")
