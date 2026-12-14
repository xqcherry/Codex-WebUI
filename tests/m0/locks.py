"""Race genuine app-server processes with the TUI and one another."""
import os
import signal
import tempfile
import time
from pathlib import Path

from native import RpcError, check, history, server, setup, terminal, wait_tui


def reject_writer(e):
    reason = e.data['message']
    check(e.data['code'] == -32600 and 'already has an active writer' in reason,
          'conflict is specifically a native active writer lock')


def contested(s, tid, marker):
    try:
        s.call('thread/resume', threadId=tid)
    except RpcError as e:
        reject_writer(e)
        return 'resume'
    try:
        s.call('turn/start', threadId=tid, input=[dict(type='text', text=marker)])
    except RpcError as e:
        reject_writer(e)
        return 'turn'
    return 'accepted'


def run(root):
    setup(root)
    with server(root) as competitor:
        with terminal(root, 'M0-lock-owner') as tui:
            wait_tui(tui, 'M0-lock-owner')
            time.sleep(.8)
            row, = competitor.listing()
            tid = row['id']
            check(tui.isalive() and row['originator'] == 'codex-tui', 'independent TUI alive')
            separate = competitor.call('thread/start', ephemeral=False, sandbox='read-only')['thread']['id']
            check(separate != tid, 'separate thread created')
            competitor.turn(separate, 'M0-parallel')
            time.sleep(.5)
            check(tui.isalive() and history(competitor, separate) == ['M0-parallel'],
                  'parallel thread persisted while TUI alive')
            result = contested(competitor, tid, 'M0-conflict')
            check(result != 'accepted', 'TUI contention rejected synchronously')
    with server(root) as other:
        with server(root) as owner:
            owner.call('thread/resume', threadId=tid)
            owner.call('turn/start', threadId=tid, input=[dict(type='text', text='M0-owner')])
            time.sleep(.8)
            with terminal(root, 'resume', tid, 'M0-tui-conflict') as contender:
                wait_tui(contender, 'This conversation is open in another app')
                check(contender.isalive() and history(owner, tid) == ['M0-lock-owner', 'M0-owner'],
                      'TUI refuses occupied Web writer without appending input')
            result = contested(other, tid, 'M0-conflict-2')
            check(result != 'accepted', 'second app-server contention rejected synchronously')
            os.killpg(owner.p.pid, signal.SIGKILL)
            owner.p.wait(timeout=5)
    with server(root) as s:
        s.call('thread/resume', threadId=tid)
        check(history(s, tid) == ['M0-lock-owner', 'M0-owner'], 'after crash, only owner inputs')
        s.turn(tid, 'M0-recovered')
        time.sleep(.6)
    with server(root) as s:
        check(history(s, tid) == ['M0-lock-owner', 'M0-owner', 'M0-recovered'],
              'fresh writer acquired after crash')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='webui-m0-',dir=Path.home()) as tmp:
        run(Path(tmp))
