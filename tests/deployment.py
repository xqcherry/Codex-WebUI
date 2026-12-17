"""Run with python3 tests/deployment.py; never address the real user bus."""
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'deploy/codex-webui'


class Deployment(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="web ui ")
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        binary = self.home / 'codex'
        binary.write_text('#!/bin/sh\ncase "$1" in\n--version) echo codex-cli 0.178.0;;\nlogin) echo secret; exit "${LOGIN:-0}";;\nesac\n')
        binary.chmod(0o700)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        self.env = dict(HOME=tmp.name, PATH=os.environ['PATH'], CODEX_HOME=tmp.name,
                        CODEX_BIN=str(binary), PORT=str(port), XDG_RUNTIME_DIR=tmp.name,
                        DBUS_SESSION_BUS_ADDRESS='unix:path=/nonexistent/webui-test-bus')

    def invoke(self, *args, code=0, exe=CLI):
        result = subprocess.run([exe, *args], env=self.env, text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=20)
        self.assertEqual(result.returncode, code, result.stdout)
        self.assertNotIn('secret', result.stdout)
        return result.stdout

    def test_doctor(self):
        self.assertIn('SKIP GTK', self.invoke('doctor'))
        self.env['LOGIN'] = '1'
        self.assertIn('ERROR authentication', self.invoke('doctor', code=1))
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', int(self.env['PORT'])))
            self.assertIn('ERROR port', self.invoke('doctor', code=1))
        self.env['CODEX_HOME'] = '/'
        self.assertIn('ERROR CODEX_HOME', self.invoke('doctor', code=1))

    def test_management(self):
        self.invoke('stop', '--foreground', code=2)
        self.assertIn('absent', self.invoke('status'))
        self.assertIn('--foreground', self.invoke('start', code=1))
        path = self.home / '.config/systemd/user/codex-webui.service'
        path.parent.mkdir(parents=True)
        path.write_text('custom')
        self.assertIn('Custom', self.invoke('stop', code=1))
        self.assertEqual(path.read_text(), 'custom')


if __name__ == '__main__':
    unittest.main()
