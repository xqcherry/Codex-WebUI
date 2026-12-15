"""Opt-in real inference probe. Only accepts a fresh, dedicated test profile."""
import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import secrets
import stat
import subprocess
import sys

from native import CODEX, WEB, check, env, server, terminal, version, wait_tui

ROOT = Path.home() / '.local/state/codex-webui/m0-live'
HOME = ROOT / 'A'
PROFILE = HOME / '.codex'
PROJECT = ROOT / 'project'
STAMP = ROOT / 'profile-v1'
RECIPE = 'codex-webui isolated M0 profile 1\n'


def private(path):
    st = path.lstat()
    return (stat.S_ISDIR(st.st_mode) and path.resolve() == path and
            st.st_uid == os.getuid() and stat.S_IMODE(st.st_mode) == 0o700)


def profile():
    if not all(private(p) for p in (ROOT, HOME, PROFILE, PROJECT)):
        raise SystemExit('Unsafe test directory')
    if STAMP.is_symlink() or STAMP.read_text() != RECIPE:
        raise SystemExit('Missing isolated profile marker')
    if not (Path(__file__).parent / ('protocol-' + version(ROOT).removeprefix('codex-cli ') + '.json')).is_file():
        raise SystemExit('Revalidate protocol for this CLI version first')


def prepare():
    if not ROOT.exists():
        ROOT.mkdir(parents=True, mode=0o700)
        for path in HOME, PROFILE, PROJECT:
            path.mkdir(mode=0o700)
        STAMP.write_text(RECIPE)
    profile()
    print('Prepared dedicated M0 environment:', ROOT)


def stage(name):
    print(datetime.now(timezone.utc).isoformat(timespec='milliseconds'), name, flush=True)


def verify_turn(s, tid, turn_id, marker):
    page = s.call('thread/turns/list', threadId=tid, itemsView='full', sortDirection='asc')
    check(page['nextCursor'] is None and len(page['data']) == 1, 'single original turn')
    turn, = page['data']
    check(turn['id'] == turn_id and turn['status'] == 'completed', 'same completed turn')
    items = turn['items']
    tool = [i for i in items if i['type'] == 'commandExecution']
    check(len(tool) == 1 and tool[0]['status'] == 'completed' and tool[0]['exitCode'] == 0
          and marker in (tool[0]['aggregatedOutput'] or ''), 'real local tool result')
    check(any(i['type'] == 'agentMessage' and marker in i['text'] for i in items),
          'assistant reported unpredictable file content')


def run():
    if any(PROJECT.iterdir()) or any((PROFILE / p).exists() for p in (
            'config.toml', 'AGENTS.md', 'sessions', 'archived_sessions', 'skills.local')):
        raise SystemExit('Expected a fresh test project and no existing user configuration or history')
    stage('startup')
    with server(ROOT) as s:
        stage('local history')
        check(not s.listing() and not s.listing(archived=True), 'empty dedicated profile')
        stage('account status')
        if s.call('account/read', refreshToken=False)['account'] is None:
            raise SystemExit('No dedicated login; no model request sent')
        stage('thread creation')
        result = s.call('thread/start', threadSource=WEB, sandbox='read-only',
                        ephemeral=False, approvalPolicy='on-request', cwd=str(PROJECT))
        thread = result['thread']
        tid = thread['id']
        check(result['sandbox'] == {'type': 'readOnly', 'networkAccess': False} and
              result['approvalPolicy'] == 'on-request' and result['instructionSources'] == [] and
              result['modelProvider'] == 'openai' and thread['originator'] == WEB and
              thread['source'] == 'vscode' and thread['threadSource'] == WEB and
              thread['environments'] == [dict(environmentId='local', cwd=str(PROJECT),
                                               runtimeWorkspaceRoots=[str(PROJECT)])],
              'local read-only test runtime')
        marker = 'M0-' + secrets.token_hex(6)
        with (PROJECT / 'marker.txt').open('x') as fixture:
            fixture.write(marker + '\n')
        stage('one explicit model turn')
        prompt = ('Run exactly one local shell command: cat marker.txt . '
                  'Reply with only the value it printed. No other tools.')
        turn = s.call('turn/start', threadId=tid, input=[dict(type='text', text=prompt)])['turn']
        result = s.receive(lambda m: m.get('method') == 'turn/completed' and
                           m['params']['threadId'] == tid and m['params']['turn']['id'] == turn['id'],
                           timeout=180)
        check(result['params']['turn']['status'] == 'completed', 'model completed')
        verify_turn(s, tid, turn['id'], marker)
    stage('TUI resume')
    with terminal(ROOT, 'resume', tid) as p:
        wait_tui(p, marker)
    stage('cold read')
    with server(ROOT) as s:
        row, = s.listing()
        check(row['id'] == tid and row['originator'] == WEB, 'TUI retained the Web thread')
        verify_turn(s, tid, turn['id'], marker)
    stage('end; independent network evidence still required')


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['prepare', 'login', 'status', 'run-one-turn'])
    args = parser.parse_args()
    if args.action == 'prepare':
        prepare()
    else:
        profile()
        if args.action == 'login':
            if not sys.stdin.isatty():
                raise SystemExit('Login only from an interactive terminal')
            sys.exit(subprocess.call([CODEX, 'login'], cwd=PROJECT, env=env(ROOT)))
        if args.action == 'status':
            status = subprocess.run([CODEX, 'login', 'status'], cwd=PROJECT, env=env(ROOT),
                                    capture_output=True, timeout=20)
            print('Dedicated login present' if status.returncode == 0 else 'No dedicated login')
            sys.exit(status.returncode)
        try:
            run()
        except Exception as exc:
            raise SystemExit('Live probe failed: ' + type(exc).__name__) from None
