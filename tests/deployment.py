"""Run with python3 tests/deployment.py; never address the real user bus."""
import hashlib
import os
import tarfile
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

    def installer(self):
        path = self.home / 'install'
        script = (ROOT / 'deploy/install.sh').read_text()
        path.write_text(script.replace('@VERSION@', '1.0.0').replace(
            '# EMBED_CHECKS', (ROOT / 'deploy/checks.sh').read_text()))
        path.chmod(0o700)
        return path

    def archive(self):
        name = 'codex-webui-1.0.0-linux-x64'
        src = self.home / name
        src.mkdir()
        (src / 'deploy').mkdir()
        (src / 'deploy/codex-webui').write_text('#!/bin/sh')
        (src / 'deploy/codex-webui').chmod(0o700)
        (src / 'SHA256SUMS').write_text(subprocess.check_output(
            ['sha256sum', 'deploy/codex-webui'], cwd=src, text=True))
        archive = self.home / (name + '.tar.gz')
        with tarfile.open(archive, 'w:gz') as tar:
            tar.add(src, arcname=name)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        Path(str(archive)+'.sha256').write_text(f'{digest}  {archive.name}\n')
        return archive

    def test_install(self):
        installer = self.installer()
        before = list(self.home.iterdir())
        self.invoke('--check', exe=installer)
        self.assertEqual(before, list(self.home.iterdir()))
        self.invoke('--desktop', '--server', exe=installer, code=1)
        archive = self.archive()
        args = ['--from-dir', self.home]
        self.invoke(*args, '--desktop', exe=installer, code=1)
        entry = self.home / '.local/bin/codex-webui'
        self.assertFalse(entry.is_symlink())
        for _ in range(2):
            self.assertIn('--foreground', self.invoke(*args, exe=installer))
        self.assertTrue(entry.is_symlink())
        entry.unlink()
        entry.write_text('mine')
        self.invoke(*args, exe=installer, code=1)
        self.assertEqual(entry.read_text(), 'mine')
        archive.write_text('bad')
        self.assertIn('mismatch', self.invoke(*args, exe=installer, code=1))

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
