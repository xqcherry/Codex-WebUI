"""Exercise the default terminal daemon inside the disposable offline profile."""
import json
from pathlib import Path
import subprocess
import tempfile
import time

from native import CODEX, WEB, check, env, history, server, setup, terminal, wait_tui, version
from locks import contested


def manage(root, action):
    result = subprocess.run([CODEX, 'app-server', 'daemon', action], cwd=root / 'project',
                            env=env(root), timeout=100, check=True, capture_output=True)
    return json.loads(result.stdout)


def run(root):
    setup(root)
    profile = root / 'A/.codex'
    started = manage(root, 'start')
    if started['status'] != 'started' or not Path(started['socketPath']).is_relative_to(profile):
        raise RuntimeError('unexpected daemon ownership')
    try:
        check(started['appServerVersion'] == version(root).removeprefix('codex-cli '), 'isolated daemon matches CLI')
        with server(root) as s:
            own = s.call('thread/start', threadSource=WEB, sandbox='read-only')['thread']['id']
            s.turn(own, 'M0-daemon-web')
            time.sleep(.6)
        with terminal(root, 'resume', own, daemon=True) as tui:
            wait_tui(tui, 'M0-daemon-web')
            check(tui.isalive(), 'default daemon TUI reads Web thread')
        with terminal(root, 'M0-daemon-cli', daemon=True) as tui:
            wait_tui(tui, 'M0-daemon-cli')
            with server(root) as s:
                deadline = time.monotonic() + 8
                while time.monotonic() < deadline:
                    found = [r for r in s.listing() if r['preview'] == 'M0-daemon-cli']
                    if found:
                        break
                    time.sleep(.2)
                row, = found
                detail = s.call('thread/read', threadId=row['id'])['thread']
                print('daemon list/read sources:', [(t['source'],t['originator'],t['threadSource']) for t in (row,detail)])
                check(row['source'] == 'vscode' and row['originator'] == 'codex-tui' and
                      detail['threadSource'] == 'user' and detail['forkedFromId'] is None,
                      'daemon TUI preserved source')
                tid = row['id']
                check(contested(s, tid, 'M0-daemon-conflict') != 'accepted',
                      'dedicated app-server respects daemon writer')
            tui.send('\x1b')
            time.sleep(1)
        with terminal(root, 'fork', tid, 'M0-fork-daemon', daemon=True) as tui:
            wait_tui(tui, 'M0-fork-daemon')
            time.sleep(1)
            tui.send('\x1b')
            time.sleep(1)
        with server(root, 'm0_other_client') as s:
            rows = [r for r in s.listing() if r['id'] not in (tid, own)]
            check(len(rows) == 1, 'one daemon fork')
            child = s.call('thread/read', threadId=rows[0]['id'])['thread']
            print('daemon fork:', child['source'], child['originator'], child['threadSource'],
                  child['forkedFromId'] == tid)
            alternate = s.call('thread/fork', threadId=tid, threadSource='user')['thread']
            print('standalone fork with generic user tag:', alternate['source'], alternate['originator'],
                  alternate['threadSource'], alternate['forkedFromId'] == tid)
        with server(root) as s:
            samples = []
            for label, expected, item in [('daemon root', 'terminal', detail),
                                          ('ambiguous daemon fork', None, child),
                                          ('other client fork', None, alternate)]:
                cold = s.call('thread/read', threadId=item['id'])['thread']
                keys = ('id', 'source', 'originator', 'threadSource', 'forkedFromId', 'parentThreadId', 'ephemeral')
                samples.append(dict(label=label, expected=expected, detail={k: cold[k] for k in keys}))
            a, b = [x['detail'] for x in samples[1:]]
            check(a['id'] != b['id'] and all(a[k] == b[k] for k in a if k != 'id'),
                  'distinct clients collide in all stable origin fields after restart')
            subprocess.run(['node', str(Path(__file__).with_name('check-origins.mjs').resolve())],
                           input=json.dumps(samples), text=True, check=True, env=env(root), cwd=root / 'project')
    finally:
        check(manage(root, 'stop')['status'] == 'stopped', 'isolated daemon stopped')
    with server(root) as s:
        check(history(s, tid) == ['M0-daemon-cli'], 'no contested input persisted')
        s.call('thread/resume', threadId=tid)
        s.turn(tid, 'M0-after-daemon')
        time.sleep(.5)
    with server(root) as s:
        check(history(s, tid) == ['M0-daemon-cli', 'M0-after-daemon'],
              'dedicated writer acquired after daemon exit')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='webui-m0-', dir=Path.home()) as tmp:
        run(Path(tmp))
