"""Opt-in real inference probe. Only accepts a fresh, dedicated test profile."""
import argparse
from contextlib import suppress
import fcntl
import hashlib
from datetime import datetime, timezone
import os
from pathlib import Path
import secrets
import signal
import stat
import subprocess
import sys
import tempfile

from native import CODEX, WEB, check, env, server, terminal, wait_tui
from schema import check_contract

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
    with tempfile.TemporaryDirectory(dir=ROOT, prefix='schema-') as out:
        subprocess.run([CODEX, 'app-server', 'generate-json-schema', '--out', out],
                       cwd=PROJECT, env=env(ROOT), capture_output=True, check=True, timeout=60)
        check_contract(Path(out))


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


def webui(args):
    if not args.app_root or not args.chromium:
        raise SystemExit('Specify --app-root and --chromium')
    app = Path(args.app_root).resolve(strict=True)
    chromium = Path(args.chromium).resolve(strict=True)
    if not chromium.is_file() or not os.access(chromium, os.X_OK):
        raise SystemExit('Expected the absolute path of an executable Chromium')
    manifest = app / 'SHA256SUMS'
    build = app / 'BUILD.txt'
    if not all((app / file).is_file() for file in
               ('BUILD.txt', 'SHA256SUMS', 'apps/bff/main.mts', 'apps/bff/open.mts', 'apps/web/dist/index.html')):
        raise SystemExit('Expected an installed candidate with a manifest')
    checked = subprocess.run(['sha256sum', '--strict', '--quiet', '-c', 'SHA256SUMS'],
                             cwd=app, capture_output=True, timeout=40)
    if checked.returncode != 0:
        raise SystemExit('Installed candidate manifest did not verify')
    commit = next((line for line in build.read_text().splitlines() if line.startswith('Commit: ')), None)
    version_label = next((line for line in build.read_text().splitlines() if line.startswith('Version: ')), None)
    if not commit or not version_label:
        raise SystemExit('Installed candidate identity is incomplete')
    manifest_id = hashlib.sha256(manifest.read_bytes()).hexdigest()
    print(version_label + '\n' + commit + '\nManifest SHA-256: ' + manifest_id, flush=True)

    project = HOME / 'project'
    with open(ROOT / 'webui-run.lock', 'a', encoding='utf-8') as lease:
        try:
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('An acceptance run already holds the dedicated test profile') from None
        if (project.is_symlink() or project.exists() or any(
                (PROFILE / name).exists() or (PROFILE / name).is_symlink() for name in (
                    'config.toml', 'AGENTS.md', 'sessions', 'archived_sessions',
                    'skills.local', 'projects.json', 'webui'))):
            raise SystemExit('Expected a fresh dedicated test profile; keep existing evidence unchanged')
        try:
            credentials = (PROFILE / 'auth.json').lstat()
        except FileNotFoundError:
            credentials = None
        if not credentials:
            print('No dedicated login; no model request sent', flush=True)
            raise SystemExit(3)
        if (not stat.S_ISREG(credentials.st_mode) or credentials.st_uid != os.getuid() or
                credentials.st_nlink != 1 or stat.S_IMODE(credentials.st_mode) != 0o600):
            raise SystemExit('Expected a private login file created by the dedicated login command')
        probe = subprocess.run([CODEX, '-c', 'cli_auth_credentials_store="file"', 'login', 'status'],
                               cwd=PROJECT,
                               env=env(ROOT), capture_output=True, timeout=20)
        if probe.returncode != 0:
            print('No dedicated login; no model request sent', flush=True)
            raise SystemExit(3)
        if args.action == 'webui-check':
            print('Candidate and dedicated login verified; no model request sent', flush=True)
            return
        if not args.log:
            raise SystemExit('Specify a new --log file for the acceptance receipt')
        with open(Path(args.log).absolute(), 'x', encoding='utf-8') as report:
            print(version_label, commit, 'Manifest SHA-256: ' + manifest_id,
                  'Real provider run: dedicated profile, default provider, read-only, no approvals',
                  sep='\n', file=report, flush=True)
            project.mkdir(mode=0o700)
            with (PROFILE / 'config.toml').open('x') as config:
                config.write('cli_auth_credentials_store = "file"\nmodel_provider = "openai"\n'
                             'default_permissions = ":read-only"\napproval_policy = "never"\n')
            with server(ROOT) as native:
                config = native.call('config/read', cwd=str(project))['config']
                accounts = native.call('account/read', refreshToken=False)
                if (accounts['account'] is None or config.get('model_provider') != 'openai' or
                        config.get('default_permissions') != ':read-only' or
                        config.get('approval_policy') != 'never' or
                        (config.get('model_providers') or {}).get('openai') is not None or
                        config.get('openai_base_url') not in (None, 'https://api.openai.com/v1') or
                        config.get('chatgpt_base_url') not in (None, 'https://chatgpt.com/backend-api/')):
                    print('Effective auth, provider or permissions failed the native precheck; no model request sent',
                          file=report, flush=True)
                    raise SystemExit(4)
            runtime = env(ROOT)
            runtime.update(CODEX_BIN=CODEX, TEST_APP_ROOT=str(app), CHROMIUM=str(chromium))
            runner = Path(__file__).resolve().parents[1] / 'delivery' / 'run-web-chat.mjs'
            with subprocess.Popen(['node', str(runner)], env=runtime, cwd=project,
                                  stdout=report, stderr=subprocess.STDOUT, start_new_session=True) as proc:
                try:
                    status = proc.wait(timeout=420)
                except (subprocess.TimeoutExpired, KeyboardInterrupt) as exc:
                    with suppress(ProcessLookupError):
                        os.killpg(proc.pid, signal.SIGTERM)
                    try:
                        proc.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        with suppress(ProcessLookupError):
                            os.killpg(proc.pid, signal.SIGKILL)
                        proc.wait()
                    status = 124 if isinstance(exc, subprocess.TimeoutExpired) else 130
                print('exit=' + str(status), file=report, flush=True)
        raise SystemExit(status)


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
    parser.add_argument('action', choices=['prepare', 'login', 'status', 'run-one-turn', 'webui-login', 'webui-check', 'webui-run'])
    parser.add_argument('--app-root')
    parser.add_argument('--chromium')
    parser.add_argument('--log')
    args = parser.parse_args()
    if args.action == 'prepare':
        prepare()
    else:
        profile()
        if args.action in ('webui-check', 'webui-run'):
            webui(args)
            sys.exit(0)
        if args.action in ('login', 'webui-login'):
            if not sys.stdin.isatty():
                raise SystemExit('Login only from an interactive terminal')
            command = [CODEX]
            if args.action == 'webui-login':
                command += ['-c', 'cli_auth_credentials_store="file"']
            sys.exit(subprocess.call(command + ['login'], cwd=PROJECT, env=env(ROOT)))
        if args.action == 'status':
            status = subprocess.run([CODEX, 'login', 'status'], cwd=PROJECT, env=env(ROOT),
                                    capture_output=True, timeout=20)
            print('Dedicated login present' if status.returncode == 0 else 'No dedicated login')
            sys.exit(status.returncode)
        try:
            run()
        except Exception as exc:
            raise SystemExit('Live probe failed: ' + type(exc).__name__) from None
