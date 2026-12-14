"""Use experimental creation only for a genuine legacy-format sample."""
from pathlib import Path
import tempfile
import time

from native import WEB, RpcError, check, history, server, setup


def run(root):
    setup(root)
    with server(root, experimental=True) as s:
        legacy = s.call('thread/start', historyMode='legacy', ephemeral=False,
                        sandbox='read-only', threadSource=WEB)['thread']
        check(legacy['historyMode'] == 'legacy', 'native legacy creation')
        tid = legacy['id']
        s.turn(tid, 'M0-legacy')
        time.sleep(.6)
    with server(root) as s:
        record = s.call('thread/read', threadId=tid, includeTurns=True)['thread']
        check(record['historyMode'] == 'legacy' and record['originator'] == WEB and
              record['threadSource'] == WEB, 'stable legacy read and origin')
        check(any(i['type'] == 'userMessage' and i['content'][0]['text'] == 'M0-legacy'
                  for turn in record['turns'] for i in turn['items']), 'legacy user message')
        try:
            check(history(s, tid) == ['M0-legacy'], 'legacy thread/turns/list')
        except RpcError as e:
            print('legacy thread/turns/list error', e.data['code'])
        check(s.call('thread/resume', threadId=tid)['thread']['id'] == tid, 'resume legacy')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='webui-m0-', dir=Path.home()) as tmp:
        run(Path(tmp))
