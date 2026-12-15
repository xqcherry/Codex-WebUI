"""Both directions between Web and terminal: six real tool executions; only model replies are synthetic."""
from http.server import HTTPServer
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
from threading import Thread
import time

from loopback import Responses, paired_server
from native import CONFIG, check, env, history, server, terminal, wait_tui


def browser(root, markers, tid=None):
    with paired_server(root) as (origin, code):
        fixture = dict(origin=origin, code=code, project=str(root / 'project'),
                       markers=markers, tid=tid)
        result = subprocess.run(['node', str(Path(__file__).with_name('web-tool.mjs'))],
                                input=json.dumps(fixture), text=True, stdout=subprocess.PIPE,
                                check=True, timeout=55, env=dict(env(root), CHROMIUM=os.environ['CHROMIUM']))
        return json.loads(result.stdout)


def verify(root, tid, markers, previous):
    with server(root) as s:
        row, = s.listing()
        check(row['id'] == tid, 'exactly one original thread after restart')
        page = s.call('thread/turns/list', threadId=tid, itemsView='full', sortDirection='asc')
        turns = page['data']
        ids = [turn['id'] for turn in turns]
        check(page['nextCursor'] is None and len(set(ids)) == len(ids) == len(markers)
              and ids[:len(previous)] == previous, 'stable turn IDs and order')
        check(history(s, tid) == ['Read marker.txt once. Step ' + str(i+1)
                                 for i in range(len(markers))], 'original inputs exactly once')
        for turn, marker in zip(turns, markers):
            tool, = [i for i in turn['items'] if i['type'] == 'commandExecution']
            answer, = [i for i in turn['items'] if i['type'] == 'agentMessage']
            check(turn['status'] == tool['status'] == 'completed' and tool['exitCode'] == 0
                  and Path(tool['cwd']) == root / 'project' and tool['aggregatedOutput'].strip() == marker
                  and answer['text'].strip() == marker, 'native command, unique output and answer retained')
        return ids


def run(root, model, terminal_first):
    profile = root / 'A/.codex'
    profile.mkdir(parents=True)
    endpoint = '127.0.0.1:' + str(model.server_port)
    config = 'sandbox_mode = "read-only"\napproval_policy = "on-request"\n'
    (profile / 'config.toml').write_text(config + CONFIG.replace('127.0.0.1:1/', endpoint + '/'))
    project = root / 'project'
    project.mkdir()
    markers = []
    def rotate():
        markers.append('M0-' + secrets.token_hex(6))
        (project / 'marker.txt').write_text(markers[-1] + '\n')

    tid = None
    ids = []
    for step in range(1, 4):
        rotate()
        if (step % 2 == 1) == terminal_first:
            prompt = 'Read marker.txt once. Step ' + str(step)
            args = ('resume', tid) if tid else (prompt,)
            with terminal(root, *args) as tui:
                if tid:
                    wait_tui(tui, markers[-2])
                    time.sleep(.6)
                    tui.send(prompt)
                    time.sleep(.4)
                    tui.send(chr(13))
                wait_tui(tui, markers[-1])
                time.sleep(.5)
            if not tid:
                with server(root) as s:
                    row, = s.listing()
                    check(row['source'] == 'cli', 'terminal created the original thread')
                    tid = row['id']
        else:
            result = browser(root, markers, tid)
            if tid:
                check(result == tid, 'browser continued original TUI thread')
            tid = result
        ids = verify(root, tid, markers, ids)
    check(model.calls == 6, 'three tool calls and three synthetic answers')
    check(list(project.iterdir()) == [project / 'marker.txt']
          and (project / 'marker.txt').read_text() == markers[-1] + '\n', 'fixture contents unchanged')


if __name__ == '__main__':
    os.umask(0o077)
    for terminal_first in [False, True]:
        print('TUI / Web / TUI' if terminal_first else 'Web / TUI / Web', flush=True)
        with HTTPServer(('127.0.0.1', 0), Responses) as model:
            model.calls = 0
            model.max_calls = 6
            Thread(target=model.serve_forever, daemon=True).start()
            try:
                with tempfile.TemporaryDirectory(dir=Path.home(), prefix='webui-tool-roundtrip-') as path:
                    run(Path(path), model, terminal_first)
            finally:
                model.shutdown()
