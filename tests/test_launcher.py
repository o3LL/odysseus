# tests/test_launcher.py
import sys
import os
import socket
import subprocess
from pathlib import Path
from unittest import mock
import pytest

import launcher
from launcher import NullWriter, create_tray_image, on_open_browser, on_exit, open_browser


def test_frozen_multiprocessing_bootstrap_precedes_gui_and_app_imports():
    source = Path("launcher.py").read_text(encoding="utf-8")

    freeze = source.index("multiprocessing.freeze_support()")
    splash = source.index("if getattr(sys, 'frozen', False):")
    app_import = source.index("from app import app")
    assert freeze < splash < app_import


def test_null_writer():
    writer = NullWriter()
    # writing and flushing should not raise any exceptions
    writer.write("hello")
    writer.flush()
    assert writer.isatty() is False


def test_null_writer_can_be_the_stderr_of_a_child_process():
    child = subprocess.run([sys.executable, "-c", "import sys; sys.stderr.write('x')"], stderr=NullWriter())
    assert child.returncode == 0


def test_create_tray_image():
    try:
        from PIL import Image
        img = create_tray_image()
        assert isinstance(img, Image.Image)
        assert img.size == (64, 64)
    except ImportError:
        pytest.skip("Pillow/PIL not installed in test environment")


def test_on_open_browser():
    with mock.patch("webbrowser.open") as mock_open:
        icon_mock = mock.Mock()
        item_mock = mock.Mock()
        url = "http://127.0.0.1:7000"
        on_open_browser(icon_mock, item_mock, url)
        mock_open.assert_called_once_with(url)


def test_on_exit():
    with mock.patch("os._exit") as mock_exit:
        icon_mock = mock.Mock()
        item_mock = mock.Mock()
        on_exit(icon_mock, item_mock)
        icon_mock.stop.assert_called_once()
        mock_exit.assert_called_once_with(0)


@pytest.fixture
def window(monkeypatch):
    """Record the launcher's window, splash and message calls in order."""
    calls = []
    monkeypatch.setattr(launcher, "open_app_window", lambda url: calls.append(("window", url)))
    monkeypatch.setattr(launcher, "close_splash", lambda: calls.append(("splash closed",)))
    monkeypatch.setattr(launcher, "show_error", lambda message: calls.append(("error", message)))
    return calls


@pytest.fixture
def listener():
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        server.listen()
        yield server.getsockname()[1]


def test_window_opens_only_after_the_server_answers(window, monkeypatch):
    answers = iter([False, False, True])
    monkeypatch.setattr(launcher, "port_answers", lambda host, port: next(answers))
    monkeypatch.setattr(launcher.time, "sleep", lambda seconds: window.append(("wait",)))

    open_browser("http://127.0.0.1:7011", "127.0.0.1", 7011)

    assert window == [("wait",), ("wait",), ("splash closed",), ("window", "http://127.0.0.1:7011")]


def test_server_that_never_answers_gives_a_message_instead_of_a_window(window, monkeypatch):
    monkeypatch.setattr(launcher, "wait_for_server", lambda host, port: False)

    open_browser("http://127.0.0.1:7011", "127.0.0.1", 7011)

    assert [call[0] for call in window] == ["error"]


def test_close_splash_destroys_it_on_its_own_thread(monkeypatch):
    splash = mock.Mock()
    monkeypatch.setattr(launcher, "splash_root", splash)

    launcher.close_splash()

    splash.after.assert_called_once_with(0, splash.destroy)


def test_port_in_use_is_not_free(listener):
    assert launcher.port_answers("127.0.0.1", listener)
    assert not launcher.port_is_free("127.0.0.1", listener)


def test_unused_port_is_free():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    assert launcher.port_is_free("127.0.0.1", port)


@pytest.mark.skipif(sys.platform != "win32", reason="Windows mutex")
def test_second_start_finds_the_first(monkeypatch):
    monkeypatch.setattr(launcher, "INSTANCE_MUTEX", f"OdysseusTest{os.getpid()}")

    assert launcher.claim_single_instance()
    assert not launcher.claim_single_instance()
