"""Synthetic loopback model; real CLI shell tool, TUI and cold history. No login."""
from contextlib import contextmanager
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import tempfile
from threading import Thread

from native import CODEX, CONFIG, WEB, check, env, server, terminal, wait_tui
from live import verify_turn


class Responses(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != '/v1/responses':
            return self.send_error(404)
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        last = body['input'][-1]
        prompt = ''.join(c.get('text', '') for c in last.get('content', []) if c.get('type') == 'input_text')
        if not body.get('tools') and prompt.startswith('Generate a concise, single-line task title'):
            self.server.titles = getattr(self.server, 'titles', 0) + 1
            suffix = 'title_' + str(self.server.titles)
            item = dict(type='message', role='assistant', id='msg_' + suffix, status='completed',
                        content=[dict(type='output_text', text='Read marker')])
            return self.stream(item, suffix)
        if self.server.calls >= getattr(self.server, 'max_calls', 2):
            return self.send_error(409)
        self.server.calls += 1
        turn = (self.server.calls + 1) // 2
        call_id = 'call_read_' + str(turn)
        if self.server.calls % 2:
            expected = (f'Read marker.txt once. Step {turn}' if hasattr(self.server, 'max_calls')
                        else 'Read marker.txt once and report its value.')
            if last.get('role') != 'user' or prompt != expected:
                return self.send_error(400)
            tools = [t.get('name') for t in body['tools']]
            if 'exec_command' not in tools:
                raise AssertionError(tools)
            item = dict(type='function_call', id='fc_read_' + str(turn), call_id=call_id,
                        name='exec_command', arguments=json.dumps(dict(cmd='cat marker.txt', login=False)))
        else:
            out, = [i for i in body['input'] if i.get('type') == 'function_call_output'
                    and i.get('call_id') == call_id]
            marker, = re.findall(r'M0-[0-9a-f]{12}', str(out['output']))
            item = dict(type='message', role='assistant', id='msg_answer_' + str(turn), status='completed',
                        content=[dict(type='output_text', text=marker)])
        self.stream(item, str(self.server.calls))

    def stream(self, item, suffix):
        rid = 'resp_' + suffix
        events = [dict(type='response.created', response=dict(id=rid)),
                  dict(type='response.output_item.done', output_index=0, item=item),
                  dict(type='response.completed', response=dict(id=rid, status='completed'))]
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        for event in events:
            self.wfile.write(('data: ' + json.dumps(event) + '\n\n').encode())


@contextmanager
def paired_server(root):
    cwd = Path(os.environ.get('TEST_APP_ROOT', Path(__file__).resolve().parents[2]))
    with socket.socket() as reserved:
        reserved.bind(('127.0.0.1', 0))
        port = reserved.getsockname()[1]
    if port == 43101:
        raise RuntimeError('reserved port')
    origin = f'http://127.0.0.1:{port}'
    isolated = dict(env(root), CODEX_BIN=CODEX, PORT=str(port))
    child = subprocess.Popen(['node', 'apps/bff/main.mts'], cwd=cwd,
                             env=isolated, stdout=subprocess.PIPE, text=True)
    try:
        if not child.stdout.readline().startswith(origin + ' '):
            raise RuntimeError('unexpected listener')
        url, ticket = subprocess.check_output(['node', 'apps/bff/open.mts'], cwd=cwd,
                                              env=isolated, text=True, timeout=8).splitlines()
        if url != origin:
            raise RuntimeError('unexpected launcher')
        yield origin, ticket.split('：')[1]
    finally:
        child.terminate()
        child.wait(timeout=36)


def web_history(root, tid, turn_id, marker):
    with paired_server(root) as (origin, code):
        conn = HTTPConnection('127.0.0.1', int(origin.split(':')[-1]), timeout=10)
        headers = {'origin': origin, 'content-type': 'application/json',
                   'sec-fetch-site': 'same-origin', 'x-webui': '1'}
        conn.request('POST', '/api/v1/session', json.dumps(dict(code=code)), headers)
        response = conn.getresponse()
        headers['cookie'] = response.getheader('set-cookie').split(';')[0]
        headers['x-page'] = json.load(response)['page']
        conn.request('POST', '/api/v1/history', json.dumps(dict(threadId=tid)), headers)
        page = json.load(conn.getresponse())
        conn.close()
        turn, = page['turns']
        tool, = [i for i in turn['items'] if i['type'] == 'commandExecution']
        check(page['thread']['id'] == tid and turn['id'] == turn_id and tool['exitCode'] == 0
              and marker in tool['aggregatedOutput'], 'BFF retained original turn and tool output')


def run(root, endpoint):
    profile = root / 'A/.codex'
    profile.mkdir(parents=True)
    (profile / 'config.toml').write_text(CONFIG.replace('127.0.0.1:1/', endpoint + '/'))
    project = root / 'project'
    project.mkdir()
    marker = 'M0-' + secrets.token_hex(6)
    (project / 'marker.txt').write_text(marker + '\n')
    with server(root) as s:
        result = s.call('thread/start', threadSource=WEB, sandbox='read-only',
                        ephemeral=False, approvalPolicy='on-request', cwd=str(project))
        check(result['sandbox'] == {'type': 'readOnly', 'networkAccess': False}
              and result['approvalPolicy'] == 'on-request'
              and result['thread']['modelProvider'] == 'offline', 'local read-only runtime')
        tid = result['thread']['id']
        turn = s.call('turn/start', threadId=tid,
                      input=[dict(type='text', text='Read marker.txt once and report its value.')])['turn']
        done = s.receive(lambda m: m.get('method') == 'turn/completed'
                         and m['params']['threadId'] == tid and m['params']['turn']['id'] == turn['id'])
        check(done['params']['turn']['status'] == 'completed', 'loopback response completed')
        verify_turn(s, tid, turn['id'], marker)
    with terminal(root, 'resume', tid) as tui:
        wait_tui(tui, marker)
    with server(root) as s:
        row, = s.listing()
        check(row['id'] == tid, 'TUI resume retained one thread')
        verify_turn(s, tid, turn['id'], marker)

    web_history(root, tid, turn['id'], marker)


if __name__ == '__main__':
    os.umask(0o077)
    with HTTPServer(('127.0.0.1', 0), Responses) as model:
        model.calls = 0
        Thread(target=model.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory(dir=Path.home(), prefix='webui-tool-') as path:
                run(Path(path), '127.0.0.1:' + str(model.server_port))
                check(model.calls == 2, 'one function call and one synthetic answer')
        finally:
            model.shutdown()
