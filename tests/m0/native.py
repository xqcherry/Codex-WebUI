"""Real Codex offline storage contract. Requires externally enforced network denial."""
import contextlib
import errno
import json
import os
from pathlib import Path
import queue
import shutil
import socket
import subprocess
import tempfile
import threading
import time

import pexpect

WEB = 'codex_webui_local'
CODEX = os.environ.get('CODEX_BIN', shutil.which('codex'))
CONFIG = '''model_provider = "offline"
model = "m0-offline"
[model_providers.offline]
name = "M0 disconnected"
base_url = "http://127.0.0.1:1/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
'''


def check(ok, label):
    if not ok:
        raise AssertionError(label)
    print('OK', label, flush=True)


def setup(root):
    for family in [socket.AF_INET, socket.AF_INET6]:
        try:
            with socket.socket(family):
                raise RuntimeError('Run in an offline sandbox denying IP sockets')
        except OSError as error:
            if error.errno not in (errno.EPERM, errno.EACCES, errno.EAFNOSUPPORT):
                raise
    os.umask(0o077)
    (root / 'project').mkdir()
    for slot in ['A', 'B']:
        home = root / slot
        home.mkdir()
        (home / '.codex').mkdir()
        (home / '.codex/config.toml').write_text(CONFIG)
    check(version(root).startswith('codex-cli '), 'CLI identified, IP sockets denied')


def env(root, slot='A'):
    home = root / slot
    return dict(PATH=os.environ['PATH'], HOME=str(home), TERM='xterm-256color',
                CODEX_HOME=str(home / '.codex'), LANG='C.UTF-8')


def version(root):
    return subprocess.check_output([CODEX, '--version'], cwd=root / 'project',
                                   env=env(root), stderr=subprocess.DEVNULL, text=True).strip()


class RpcError(Exception):
    def __init__(self, data):
        self.data = data
        super().__init__('native RPC error ' + str(data['code']))


class Server:
    def __init__(self, proc):
        self.p = proc
        self.serial = 0
        self.q = queue.Queue()
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        try:
            for line in self.p.stdout:
                self.q.put(json.loads(line))
        finally:
            self.q.put(None)

    def send(self, msg):
        self.p.stdin.write(json.dumps(msg) + '\n')
        self.p.stdin.flush()

    def receive(self, predicate, timeout=15):
        deadline = time.monotonic() + timeout
        while True:
            msg = self.q.get(timeout=max(0, deadline - time.monotonic()))
            if msg is None:
                raise RuntimeError('unexpected app-server exit')
            if predicate(msg):
                return msg
            if 'id' in msg and 'method' in msg:
                raise RuntimeError('unexpected reverse request')

    def call(self, method, **params):
        self.serial += 1
        self.send(dict(method=method, params=params, id=self.serial))
        out = self.receive(lambda m: m.get('id') == self.serial and 'method' not in m)
        if 'error' in out:
            raise RpcError(out['error'])
        return out['result']

    def listing(self, **args):
        return self.call('thread/list', modelProviders=[], currentAccountOnly=False,
                         sourceKinds=['cli', 'vscode', 'exec', 'appServer'], **args)['data']

    def turn(self, tid, marker):
        out = self.call('turn/start', threadId=tid, input=[dict(type='text', text=marker)])
        turn_id = out['turn']['id']
        try:
            self.call('turn/interrupt', threadId=tid, turnId=turn_id)
        except RpcError as e:
            if 'no active' not in e.data['message'].lower():
                raise
        return turn_id


@contextlib.contextmanager
def server(root, name=WEB, slot='A', *, experimental=False, trace=None):
    setup_env = env(root, slot)
    cmd = [CODEX, 'app-server', '--stdio']
    if trace is not None:
        cmd = ['strace', '-qq', '-f', '-ttt', '-e', 'trace=socket,connect',
               '-o', str(trace), *cmd]
    p = subprocess.Popen(cmd, cwd=root / 'project',
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, text=True, env=setup_env,
                         start_new_session=True)
    try:
        rpc = Server(p)
        info = rpc.call('initialize', clientInfo=dict(name=name, version='1.0.0'), capabilities={'experimentalApi': True} if experimental else None)
        if Path(info['codexHome']).resolve() != Path(setup_env['CODEX_HOME']):
            raise RuntimeError('wrong server home')
        rpc.send(dict(method='initialized'))
        yield rpc
    finally:
        p.stdin.close()
        try:
            p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, 15)
            p.wait(timeout=5)
        p.stdout.close()


@contextlib.contextmanager
def terminal(root, *args, daemon=False):
    mode = [] if daemon else ['--no-daemon']
    p = pexpect.spawn(CODEX, [*mode, '--no-alt-screen', *args],
                      cwd=str(root / 'project'), env=env(root), dimensions=(40, 140),
                      encoding='utf8', codec_errors='ignore')
    try:
        yield p
    finally:
        if p.isalive():
            p.sendcontrol('c')
            time.sleep(.25)
            p.sendcontrol('c')
        p.close(force=True)


def wait_tui(p, marker):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        i = p.expect_exact([marker, '\x1b[6n', pexpect.TIMEOUT], timeout=.5)
        if i == 0:
            return
        if i == 1:
            p.send('\x1b[1;1R')
    raise RuntimeError('TUI did not display expected text')


def create(root, name, marker):
    with server(root, name) as s:
        t = s.call('thread/start', ephemeral=False, sandbox='read-only',
                   cwd=str(root / 'project'))['thread']
        check(t['source'] == 'vscode' and t['originator'] == name and not t['ephemeral'],
              name + ' native source vscode + originator')
        s.turn(t['id'], marker)
        time.sleep(.5)
        return t['id']


def history(s, tid):
    page = s.call('thread/turns/list', threadId=tid, itemsView='full', sortDirection='asc')
    return [part['text'] for turn in page['data'] for item in turn['items']
            if item['type'] == 'userMessage' for part in item['content'] if part['type'] == 'text']


def run(root):
    setup(root)
    with terminal(root, 'M0-terminal') as tui:
        wait_tui(tui, 'M0-terminal')
        time.sleep(1)
    own = create(root, WEB, 'M0-web')
    foreign = create(root, 'm0_other_client', 'M0-other')
    with server(root) as s:
        rows = s.listing()
        print('source observations:', [(t['source'], t['originator'], t['historyMode']) for t in rows])
        cli, = [t['id'] for t in rows if t['source'] == 'cli' and t['originator'] == 'codex-tui']
        for tid, origin, marker in [(cli, 'codex-tui', 'M0-terminal'), (own, WEB, 'M0-web'),
                                    (foreign, 'm0_other_client', 'M0-other')]:
            row, = s.listing(includedThreadIds=[tid])
            read = s.call('thread/read', threadId=tid)['thread']
            check(row['originator'] == read['originator'] == origin and
                  row['source'] == read['source'] and read['id'] == tid and
                  Path(read['path']).resolve(strict=True).is_relative_to(root / 'A/.codex/sessions'),
                  origin + ' list/read/native path after restart')
            check(history(s, tid) == [marker], origin + ' user input persisted')
        try:
            s.listing(originators=[WEB])
        except RpcError as e:
            check(e.data['code'] == -32602, 'local originators filter rejected')
        else:
            raise AssertionError('unexpected originators support')
        resumed = s.call('thread/resume', threadId=cli)['thread']
        check(resumed['id'] == cli and resumed['originator'] == 'codex-tui', 'resume TUI thread')
        s.turn(cli, 'M0-continuation')
        time.sleep(.5)
    with terminal(root, 'resume', own) as tui:
        wait_tui(tui, 'M0-web')
        print('OK TUI recovered Web input by native ID')
        tui.send('M0-terminal-reply')
        time.sleep(.4)
        tui.send('\r')
        time.sleep(1.2)
    with server(root, slot='B') as s:
        check(not s.listing(), 'isolated home B empty at same cwd')
        try:
            s.call('thread/read', threadId=own)
        except RpcError as e:
            print('home B direct read denied:', e.data['code'])
        else:
            raise AssertionError('cross-home read')
    with server(root) as s:
        check(history(s, cli) == ['M0-terminal', 'M0-continuation'], 'two user turns in order')
        check(history(s, own) == ['M0-web', 'M0-terminal-reply'], 'TUI continued original Web ID')
        check(s.call('thread/read', threadId=own)['thread']['originator'] == WEB,
              'TUI continuation preserves original Web origin')
        for method, args in [('thread/turns/list', dict(itemsView='full')), ('thread/items/list', {})]:
            page = s.call(method, threadId=own, limit=1, sortDirection='asc', **args)
            data = list(page['data'])
            while page.get('nextCursor'):
                if len(data) > 50:
                    raise RuntimeError('unexpected page loop')
                page = s.call(method, threadId=own, limit=1, sortDirection='asc',
                              cursor=page['nextCursor'], **args)
                data.extend(page['data'])
            check(len(data) >= 2 and len({(r['turnId'], r['item']['id']) if 'item' in r else r['id'] for r in data}) == len(data), method + ' pagination')
        s.call('thread/name/set', threadId=own, name='M0-local-name')
        check(s.call('thread/read', threadId=own)['thread']['name'] == 'M0-local-name',
              'rename visible')
        fork = s.call('thread/fork', threadId=cli, ephemeral=False)['thread']
        print('fork pair:', fork['source'], fork['originator'])
        check(fork['id'] not in (own, cli, foreign) and fork['forkedFromId'] == cli,
              'fork linked to TUI parent')
        check(history(s, fork['id']) == history(s, cli), 'fork inherited user inputs')
        s.call('thread/archive', threadId=own)
        check(not s.listing(includedThreadIds=[own]) and
              s.listing(archived=True, includedThreadIds=[own])[0]['originator'] == WEB,
              'archive filtered and origin retained')
        s.call('thread/unarchive', threadId=own)
        check(history(s, own) == ['M0-web', 'M0-terminal-reply'], 'restore and reread')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='webui-m0-', dir=Path.home()) as tmp:
        run(Path(tmp))
