import pytest

from launcher import parse_interpreter_args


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
