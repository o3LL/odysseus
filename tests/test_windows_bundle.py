"""The packaged Windows app contains the files the app reads from disk."""
from pathlib import Path, PurePosixPath
from unittest import mock

import pytest

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def analysis():
    """What Odysseus.spec passes to PyInstaller."""
    names = {name: mock.Mock() for name in ("Analysis", "PYZ", "EXE", "COLLECT")}
    exec(compile((ROOT / "Odysseus.spec").read_text(encoding="utf-8"), "Odysseus.spec", "exec"), names)
    return names["Analysis"].call_args.kwargs


@pytest.mark.parametrize("path", [
    "HARNESS_VERSION",
    ".env.example",
    "resources/skills",
    "integrations/codex",
    "integrations/claude/skills",
    "routes/cookbook/package_probe.py",
    "services/hwfit/kv_cache.py",
    "services/cookbook/llama_prebuilt.py",
    "src/live_browser_stealth.js",
    "scripts/running_models_probe.py",
    "mcp_servers/email_server.py",
])
def test_file_keeps_its_place_in_the_bundle(analysis, path):
    bundled = set()
    for source, folder in analysis["datas"]:
        # PyInstaller puts a file in `folder`, and the contents of a folder in `folder`.
        bundled.add(PurePosixPath(folder) if (ROOT / source).is_dir() else PurePosixPath(folder) / Path(source).name)
    wanted = PurePosixPath(path)
    assert (ROOT / path).exists()
    assert wanted in bundled or bundled & set(wanted.parents)


def test_servers_started_as_scripts_are_analysed_for_their_imports(analysis):
    servers = {f"mcp_servers.{path.stem}" for path in (ROOT / "mcp_servers").glob("*_server.py")}
    assert servers <= set(analysis["hiddenimports"])


def test_installer_looks_for_the_name_the_running_app_holds():
    import launcher

    setup = (ROOT / "installer" / "Odysseus.iss").read_text(encoding="utf-8").splitlines()
    assert f"AppMutex={launcher.INSTANCE_MUTEX}" in setup
