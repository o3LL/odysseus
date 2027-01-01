import subprocess
import sys
from pathlib import Path

import pytest

from launcher import parse_interpreter_args

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("argv, kind, target, child_argv", [
    (["-c", "print(1)", "a", "b"], "code", "print(1)", ["-c", "a", "b"]),
    (["-"], "stdin", None, ["-"]),
    (["-", "x"], "stdin", None, ["-", "x"]),
    (["-m", "pip", "--version"], "module", "pip", ["pip", "--version"]),
    ([r"C:\app\tool.py", "one", "two"], "script", r"C:\app\tool.py", [r"C:\app\tool.py", "one", "two"]),
])
def test_recognised_forms(argv, kind, target, child_argv):
    spec = parse_interpreter_args(argv)
    assert (spec["kind"], spec["target"], spec["argv"]) == (kind, target, child_argv)
    assert spec["flags"] == set()


def test_leading_flags_and_two_token_flags():
    spec = parse_interpreter_args(["-I", "-u", "-X", "utf8", "-W", "ignore", "-B", "-c", "pass"])
    assert spec["kind"] == "code" and spec["flags"] == {"-I", "-u", "-B"}
    assert spec["argv"] == ["-c"]


def test_flags_after_the_program_belong_to_the_program():
    spec = parse_interpreter_args(["-c", "pass", "-I"])
    assert spec["flags"] == set() and spec["argv"] == ["-c", "-I"]


@pytest.mark.parametrize("argv", [
    [],
    ["-I"],
    ["-c"],
    ["-m"],
    ["-X"],
    ["--multiprocessing-fork"],
    ["notes.txt"],
    ["-z", "-c", "pass"],
])
def test_other_arguments_start_the_app(argv):
    assert parse_interpreter_args(argv) is None


def run_child(*argv, **kwargs):
    """What Odysseus.exe does with `argv`, in a process of its own."""
    code = "import sys, launcher; sys.exit(launcher.run_interpreter(launcher.parse_interpreter_args(sys.argv[1:])))"
    return subprocess.run(
        [sys.executable, "-c", code, *argv], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=60, **kwargs)


def test_code_runs_and_its_exit_code_comes_back():
    child = run_child("-I", "-X", "utf8", "-c", "import sys; print('\u00e9', sys.argv); sys.exit(3)", "one")
    assert (child.stdout.strip(), child.returncode) == ("\u00e9 ['-c', 'one']", 3)


def test_script_gets_its_arguments_and_reads_stdin(tmp_path):
    script = tmp_path / "tool.py"
    script.write_text("import sys; print(sys.argv[1:], __name__, sys.stdin.read())", encoding="utf-8")
    child = run_child(str(script), "one", input="from stdin")
    assert child.stdout.strip() == "['one'] __main__ from stdin"


def test_error_in_a_child_is_reported():
    child = run_child("-m", "no_such_module_here")
    assert child.returncode == 1
    assert "no_such_module_here" in child.stderr
