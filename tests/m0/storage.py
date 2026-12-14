"""Exercise the native read adapter with independent, offline app-server sessions."""
import json
from pathlib import Path
import subprocess
import tempfile
import time

from native import CONFIG, RpcError, WEB, history, check, env, server, setup, terminal, wait_tui


def run(root):
    setup(root)
    ids = {}
    for label, name, tag in [
        ('owned', WEB, WEB), ('archive', WEB, WEB),
        ('foreign', 'm0_external', None), ('untagged', WEB, None),
    ]:
        with server(root, name) as s:
            t = s.call('thread/start', ephemeral=False, sandbox='read-only',
                       **({'threadSource': tag} if tag else {}))['thread']
            ids[label] = t['id']
            s.turn(t['id'], 'M0-scope-' + label)
            time.sleep(.5)
    with terminal(root, 'resume') as tui:
        wait_tui(tui, 'M0-scope-owned')
        check(tui.isalive(), 'default CLI picker shows tagged Web session at same cwd')
    with server(root) as s:
        s.call('thread/archive', threadId=ids['archive'])
    with server(root, 'm0_external') as s:
        ids['foreignFork'] = s.call('thread/fork', threadId=ids['owned'])['thread']['id']
    with server(root) as s:
        ids['ownFork'] = s.call('thread/fork', threadId=ids['owned'], threadSource=WEB)['thread']['id']
    # Reset only the test configuration. Default provider and no login must
    # not hide already persisted records under another provider.
    (root / 'A/.codex/config.toml').unlink()
    with server(root) as s:
        check(s.call('account/read', refreshToken=False)['account'] is None,
              'default provider has no logged-in account')
        check(ids['owned'] in [row['id'] for row in s.listing()],
              'cold cross-provider history visible without credentials')
        check(history(s, ids['owned']) == ['M0-scope-owned'],
              'full history readable while original provider is missing')
        try:
            s.call('thread/resume', threadId=ids['owned'])
        except RpcError as e:
            check(e.data['code'] == -32600 and 'no longer configured' in e.data['message'],
                  'missing provider blocks resume without model substitution')
        else:
            raise AssertionError('unexpected provider substitution')
    (root / 'A/.codex/config.toml').write_text(CONFIG)
    script = str(Path(__file__).with_name('check-storage.mjs').resolve())
    for slot in ('A', 'B'):
        subprocess.run(['node', script, slot], cwd=root / 'project', env=env(root, slot),
                       text=True, input=json.dumps(ids), check=True, timeout=40)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='webui-m0-', dir=Path.home()) as tmp:
        run(Path(tmp))
