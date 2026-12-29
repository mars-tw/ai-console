"""Smoke-test the real desktop entry point in a disposable profile.

Requires npm ci, an installed Electron binary and npm run build. This script
uses an isolated loopback backend and never connects to an existing console.
"""
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parents[1]
APP = json.loads((ROOT / 'package.json').read_bytes())
CANDIDATE = APP.get('releaseChannel') == 'candidate'
PORT = 5187 if CANDIDATE else 5177
BINARY = {
    'darwin': 'Electron.app/Contents/MacOS/Electron',
    'win32': 'electron.exe',
    'linux': 'electron',
}


def desktop():
    exe = ROOT / 'node_modules/electron/dist' / BINARY[sys.platform]
    if not exe.is_file() or not (ROOT / 'dist/index.html').is_file():
        raise RuntimeError('Install Electron and build the app before running this check.')
    client = build_opener(ProxyHandler({}))
    with tempfile.TemporaryDirectory(prefix='ai-console-check-') as folder:
        home = Path(folder)
        for name in ('roaming', 'local', 'cache', 'devspace', 'profile'):
            (home / name).mkdir()
        env = {key: value for key, value in os.environ.items() if key.upper() in {
            'SYSTEMROOT', 'WINDIR', 'PATH', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL',
            'DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR',
            'SYSTEMDRIVE', 'USER', 'LOGNAME', 'HOMEDRIVE',
        }}
        env.update(HOME=folder, USERPROFILE=folder, APPDATA=str(home / 'roaming'),
                   LOCALAPPDATA=str(home / 'local'), XDG_CONFIG_HOME=str(home / 'local'),
                   XDG_CACHE_HOME=str(home / 'cache'), PYTHONDONTWRITEBYTECODE='1',
                   AI_CONSOLE_CHECK_HOME=folder, AI_CONSOLE_PYTHON=sys.executable,
                   DEVSPACE_CONFIG_DIR=str(home / 'devspace'), TEMP=folder, TMP=folder, TMPDIR=folder)
        if CANDIDATE:
            env['AI_CONSOLE_PREVIEW'] = '1'
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', PORT))
        hidden = {}
        if os.name == 'nt':
            opts = subprocess.STARTUPINFO()
            opts.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            opts.wShowWindow = 0
            hidden = dict(startupinfo=opts, creationflags=subprocess.CREATE_NO_WINDOW)
        run = dict(cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, **hidden)
        # Check the actual listener in a fresh process and an isolated home.
        # Minimal packaged verification kits may omit the source test suite.
        listener_tests = CANDIDATE and (ROOT / 'server/tests/test_remote.py').is_file()
        if listener_tests:
            subprocess.run([sys.executable, '-B', '-X', 'utf8', '-m', 'unittest', 'discover',
                            '-s', 'server/tests', '-p', 'test_remote.py', '-k', 'TestBoundAddress'],
                           check=True, timeout=45, **run)
        # On macOS exercise the same first launch as a user. Keep the desktop
        # and the backend it spawns in their own process group for cleanup.
        # On Windows and Linux retain the independent test-owned server.
        cold = sys.platform == 'darwin'
        child, desktop_process = None, None
        try:
            started = time.monotonic()
            if not cold:
                child = subprocess.Popen([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'server/api.py')], **run)
                deadline = started + 90
                while time.monotonic() < deadline and child.poll() is None:
                    try:
                        with client.open(f'http://127.0.0.1:{PORT}/api/health', timeout=2) as r:
                            health = json.loads(r.read(8192))
                        if health.get('ok') is True and health.get('version') == APP['version']:
                            break
                    except (OSError, ValueError):
                        pass
                    time.sleep(.15)
                else:
                    raise RuntimeError('Isolated local server did not start')
                if child.poll() is not None:
                    raise RuntimeError('Isolated server exited early')
            command = [str(exe), str(ROOT / 'scripts/adventure-probe.cjs'),
                       '--disable-background-networking', '--disable-gpu', '--no-first-run']
            if CANDIDATE:
                command.append('--connectivity')
            desktop_process = subprocess.Popen(command, start_new_session=cold, **run)
            code = desktop_process.wait(timeout=70)
            path = home / 'proof.json'
            if code or not path.is_file():
                raise RuntimeError('Desktop startup failed or returned no receipt')
            receipt = json.loads(path.read_bytes())
            required = ('hiddenStartup', 'desktopIpc', 'folderPicker', 'adventure', 'camp', 'saveReload', 'backendIdentity')
            if CANDIDATE:
                required += ('office',)
            if any(receipt.get(key) is not True for key in required):
                raise RuntimeError('Desktop checks failed: ' + ', '.join(key for key in required if receipt.get(key) is not True))
            return {'schema': 1, 'platform': sys.platform, 'arch': platform.machine(), 'native': True,
                    'os': platform.mac_ver()[0] or platform.release(), 'version': APP['version'],
                    'python': platform.python_version(), 'node': subprocess.check_output(
                        [shutil.which('node'), '--version'], text=True).strip(), 'runtimeReady': True,
                    'coldStart': cold, 'listenerTests': listener_tests, 'desktopVerified': True, 'elapsedSeconds': round(time.monotonic() - started, 2),
                    'pickerMode': 'simulated-dialog-real-ipc', **receipt}
        finally:
            if cold and desktop_process:
                try:
                    os.killpg(desktop_process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            for proc in (desktop_process, child):
                if proc and proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(timeout=6)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait(timeout=6)


if __name__ == '__main__':
    print(json.dumps(desktop(), sort_keys=True))
