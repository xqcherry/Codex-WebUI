"""Record offline syscall counts by phase, never request contents or raw endpoints."""
import collections
from pathlib import Path
import re
import tempfile
import time

from native import WEB, check, history, server, setup


def run(root):
    setup(root)
    trace = root / 'sockets'
    with server(root) as s:
        tid = s.call('thread/start', threadSource=WEB, ephemeral=False, sandbox='read-only')['thread']['id']
        s.turn(tid, 'M0-network')
        time.sleep(.6)
    phases = []

    def mark(label):
        phases.append((time.time(), label))

    mark('startup')
    with server(root, trace=trace) as s:
        time.sleep(1)
        mark('read')
        row, = s.listing()
        check(row['id'] == tid and history(s, tid) == ['M0-network'],
              'traced read persisted input')
        s.call('thread/read', threadId=tid)
        time.sleep(.5)
        mark('archive')
        s.call('thread/archive', threadId=tid)
        s.call('thread/unarchive', threadId=tid)
        time.sleep(.5)
        mark('resume')
        s.call('thread/resume', threadId=tid)
        time.sleep(.5)
        mark('turn')
        turn = s.call('turn/start', threadId=tid, input=[dict(type='text', text='M0-network-2')])
        time.sleep(2)
        s.call('turn/interrupt', threadId=tid, turnId=turn['turn']['id'])
        mark('shutdown')

    counts = {name: collections.Counter() for _, name in phases}
    events = 0
    for line in trace.read_text().splitlines():
        match = re.search(r'(\d{10}\.\d+) (socket|connect)\(', line)
        if not match:
            continue
        events += 1
        timestamp, method = match.groups()
        phase = next(name for at, name in reversed(phases) if at <= float(timestamp))
        if 'AF_INET' in line:
            counts[phase][method] += 1
        if 'AF_UNIX' in line:
            counts[phase]['unix-' + method] += 1
    check(events > 0, 'independent syscall observer running')
    for phase, count in counts.items():
        print(phase, 'IP sockets:', count['socket'], 'IP connect:', count['connect'],
              'Unix connect:', count['unix-connect'])
    check(counts['turn']['socket'] > 0, 'network attempt detected during explicit turn')
    check(not any(c['connect'] for c in counts.values()), 'no IP connect while socket creation denied')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='webui-m0-', dir=Path.home()) as tmp:
        run(Path(tmp))
