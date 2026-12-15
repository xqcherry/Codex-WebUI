"""Container-only test driver; both services and their launchers are unprivileged."""
import json
import os
import subprocess
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path
from select import select


class Profile:
    def __init__(self, uid):
        self.uid = uid
        self.home = f'/home/test-{uid}'
        self.profile = self.home + '/.codex'
        self.env = dict(HOME=self.home, CODEX_HOME=self.profile,
                        PATH='/usr/local/bin:/usr/bin:/bin', LANG='C.UTF-8')
        self.proc = dict(user=uid, group=uid, extra_groups=[], env=self.env)
        self.run('mkdir', '-m', '700', self.home)
        self.run('mkdir', '-m', '700', self.profile)

    def run(self, *args):
        return subprocess.check_output(args, **self.proc, text=True, timeout=15)

    @contextmanager
    def serving(self, port):
        self.port = port
        self.origin = f'http://127.0.0.1:{port}'
        self.env['PORT'] = str(port)
        child = subprocess.Popen(['node', 'apps/bff/main.mts'], **self.proc,
                                 text=True, stdout=subprocess.PIPE)
        try:
            assert select([child.stdout], [], [], 30)[0], 'startup timeout'
            assert child.stdout.readline().startswith(self.origin + ' ')
            url, ticket = self.run('node', 'apps/bff/open.mts').splitlines()
            assert url == self.origin
            response, data = self.post('session', {'code': ticket.split('：')[1]}, {})
            assert response.status == 200
            self.auth = {'cookie': response.getheader('set-cookie').split(';')[0],
                         'x-page': data['page']}
            self.factor = data['factor']
            status = self.read('status')
            assert status['profile']['uid'] == self.uid and status['online']
            yield status['profile']
        finally:
            child.terminate()
            assert child.wait(timeout=40) == 0

    def post(self, route, body, auth):
        conn = HTTPConnection('127.0.0.1', self.port, timeout=10)
        try:
            headers = {'origin': self.origin, 'content-type': 'application/json',
                       'sec-fetch-site': 'same-origin', 'x-webui': '1', **auth}
            conn.request('POST', '/api/v1/' + route, json.dumps(body), headers)
            response = conn.getresponse()
            return response, json.load(response)
        finally:
            conn.close()

    def read(self, route, **body):
        response, data = self.post(route, body, self.auth)
        assert response.status == 200, (route, response.status)
        return data

    def reject(self, other):
        for route, body in [('status', {}), ('list', {}), ('preferences', {'theme': 'system'}),
                            ('session', {'factor': other.factor})]:
            assert self.post(route, body, other.auth)[0].status == 401
        assert self.read('status')['profile']['uid'] == self.uid

    def reject_launcher(self, other):
        env = dict(self.env, CODEX_HOME=other.profile)
        res = subprocess.run(['node', 'apps/bff/open.mts'], **{**self.proc, 'env': env},
                             capture_output=True, timeout=10)
        assert res.returncode != 0 and not res.stdout


def main():
    assert Path('/.dockerenv').exists() and os.getuid() == 0 and __debug__
    a, b = Profile(33), Profile(65534)
    print('CLI', a.run('codex', '--version').strip(), 'Node', b.run('node', '-v').strip())
    with a.serving(47111) as pa, b.serving(47112) as pb:
        assert not pa['widePermissions'] and not pb['widePermissions']
        a.read('preferences', theme='light')
        b.read('preferences', theme='dark')
        for owner, other in [(a, b), (b, a)]:
            owner.reject(other)
            owner.reject_launcher(other)
        assert a.read('preferences')['theme'] == 'light'
        assert b.read('preferences')['theme'] == 'dark'
        print('UID 33 + 65534: independent native services, pairing and preferences; cross-access denied')
    # A named ACL allows traversal only. The owner must receive a warning,
    # not an automatic chmod. Even with traversal, a foreign launcher must fail.
    b.run('setfacl', '-m', 'u:33:--x', b.home, b.profile)
    before = b.run('stat', '-c', '%a', b.profile)
    assert before.strip() == '710'
    with b.serving(47111) as profile:
        assert profile['widePermissions']
        b.reject(a)
        a.reject_launcher(b)
        assert b.read('preferences')['theme'] == 'dark'
    assert b.run('stat', '-c', '%a', b.profile) == before
    print('port reused across UIDs, stale auth denied; ACL warning, permissions and preferences retained')


if __name__ == '__main__':
    main()
