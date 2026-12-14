"""Verify source metadata survives forks and cold starts across genuine clients."""
from pathlib import Path
import json
import subprocess
import tempfile
import time

from native import WEB, check, env, server, setup, terminal, wait_tui

TAG = 'codex_webui_local'
OTHER = 'm0_other_client'


def fields(t):
    return t['source'], t['originator'], t['threadSource'], bool(t['forkedFromId'])


def run(root):
    setup(root)
    with terminal(root, 'M0-parent') as tui:
        wait_tui(tui, 'M0-parent')
        time.sleep(.8)
    with server(root) as s:
        parent, = s.listing()
        print('tui root:', fields(s.call('thread/read', threadId=parent['id'])['thread']))
        web = s.call('thread/start', sandbox='read-only', threadSource=TAG)['thread']
        s.turn(web['id'], 'M0-own')
        time.sleep(.6)
    with terminal(root, 'fork', web['id'], 'M0-tui-fork') as tui:
        wait_tui(tui, 'M0-tui-fork')
        time.sleep(1)
    with server(root) as s:
        fork, = [r for r in s.listing() if r['id'] not in (parent['id'], web['id'])]
        print('tui fork from web:', fields(s.call('thread/read', threadId=fork['id'])['thread']))
    cases = [(web['id'], 'web root', TAG, False)]
    for label, client, tag, base in [
        ('web from cli', WEB, TAG, parent),
        ('other from cli', OTHER, None, parent),
        ('other from web', OTHER, None, web),
        ('other tagged from web', OTHER, OTHER, web),
        ('web from web', WEB, TAG, web),
    ]:
        with server(root, client) as s:
            child = s.call('thread/fork', threadId=base['id'], ephemeral=False,
                           **({'threadSource': tag} if tag else {}))['thread']
            print(label, 'created', fields(child))
            cases.append((child['id'], label, tag, True))
    failures = []
    samples = []
    def sample(tid, label, expected):
        d = s.call('thread/read', threadId=tid)['thread']
        keys = ('id', 'source', 'originator', 'threadSource', 'forkedFromId', 'parentThreadId', 'ephemeral')
        samples.append(dict(detail={k: d[k] for k in keys}, label=label, expected=expected))
    with server(root) as s:
        sample(parent['id'], 'TUI root', 'terminal')
        sample(fork['id'], 'TUI fork of Web', 'terminal')
        for tid, label, tag, fork in cases:
            sample(tid, label, 'web' if label.startswith('web') else None)
            row, = s.listing(includedThreadIds=[tid])
            detail = s.call('thread/read', threadId=tid)['thread']
            print(label, 'cold list/read', fields(row), fields(detail))
            if (fields(row)[:2] != fields(detail)[:2] or
                    detail['threadSource'] != tag or bool(detail['forkedFromId']) != fork):
                failures.append(label)
    subprocess.run(['node', str(Path(__file__).with_name('check-origins.mjs').resolve())],
                   input=json.dumps(samples), text=True, check=True, env=env(root), cwd=root / 'project')
    check(not failures, 'native classification retained: drift=' + str(failures))


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='webui-m0-', dir=Path.home()) as tmp:
        run(Path(tmp))
