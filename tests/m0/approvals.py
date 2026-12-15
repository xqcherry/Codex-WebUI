"""Local model, real native approvals and two browser tabs. No account."""
from http.server import HTTPServer
import json
import os
from pathlib import Path
import subprocess
import tempfile
from threading import Thread

from loopback import Responses, paired_server
from native import CONFIG, check, env, history, server

COMMAND = "python3 -I -S -c 'print(19+23)'"
PROMPTS = ['Reject the arithmetic example.', 'Allow the arithmetic example once.',
           'Reject the same arithmetic example again.']


class Arithmetic(Responses):
    def do_POST(self):
        if self.path != '/v1/responses' or self.server.calls >= len(PROMPTS) * 2:
            return self.send_error(409)
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        step, reply = divmod(self.server.calls, 2)
        token = 'math_' + str(step)
        last = body['input'][-1]
        if not reply:
            if (last.get('role') != 'user' or last['content'][-1]['text'] != PROMPTS[step]
                    or not any(t.get('name') == 'exec_command' for t in body['tools'])):
                return self.send_error(400)
            item = dict(type='function_call', id='fc_' + token, call_id='call_' + token,
                        name='exec_command', arguments=json.dumps(dict(cmd=COMMAND, login=False)))
        else:
            result, = [r['output'] for r in body['input'] if r.get('type') == 'function_call_output'
                       and r.get('call_id') == 'call_' + token]
            if step == 1:
                check('Process exited with code 0' in result and result.strip().endswith('Output:\n42'),
                      'approved tool returned 42')
            else:
                check('rejected by user' in result and 'Output:' not in result,
                      'native rejection without output')
            item = dict(type='message', role='assistant', id='msg_' + token, status='completed',
                        content=[dict(type='output_text', text='Done ' + token)])
        self.server.calls += 1
        self.stream(item, str(self.server.calls))


def run(root, model):
    profile = root / 'A/.codex'
    profile.mkdir(parents=True)
    (profile / "rules").mkdir()
    (profile / "rules/default.rules").write_text('prefix_rule(pattern=["python3"], decision="prompt")\n')
    endpoint = '127.0.0.1:' + str(model.server_port)
    config = 'sandbox_mode = "read-only"\napproval_policy = "on-request"\n'
    (profile / 'config.toml').write_text(config + CONFIG.replace('127.0.0.1:1/', endpoint + '/'))
    project = root / 'project'
    project.mkdir()
    browser_env = dict(env(root), CHROMIUM=os.environ['CHROMIUM'],
                       TEST_BROWSER=os.environ.get('TEST_BROWSER', 'chromium'),
                       PLAYWRIGHT_BROWSERS_PATH=os.environ.get(
                           'PLAYWRIGHT_BROWSERS_PATH', str(Path.home() / '.cache/ms-playwright')))
    with paired_server(root) as (origin, code):
        fixture = dict(origin=origin, code=code, project=str(project), prompts=PROMPTS)
        result = subprocess.run(['node', str(Path(__file__).with_suffix('.mjs'))],
                                input=json.dumps(fixture), text=True, stdout=subprocess.PIPE,
                                check=True, timeout=65, env=browser_env)
        tid = json.loads(result.stdout)
    check(model.calls == 6, 'three function requests and three results')
    with server(root) as s:
        row, = s.listing()
        check(row['id'] == tid and history(s, tid) == PROMPTS, 'three prompts once on original ID')
        page = s.call('thread/turns/list', threadId=tid, itemsView='full', sortDirection='asc')
        turns = page['data']
        check(not page['nextCursor'] and len(turns) == len({t['id'] for t in turns}) == 3,
              'three distinct turns after restart')
        for step, turn in enumerate(turns):
            command, = [i for i in turn['items'] if i['type'] == 'commandExecution']
            answer, = [i for i in turn['items'] if i['type'] == 'agentMessage']
            check(turn['status'] == 'completed' and answer['text'] == 'Done math_' + str(step)
                  and command['cwd'] == str(project) and COMMAND in command['command'],
                  'cold command and response match the turn')
            actual = (command['status'], command.get('exitCode'), command.get('aggregatedOutput'))
            expected = ('completed', 0, '42\n') if step == 1 else ('declined', None, None)
            check(actual == expected, 'persisted ' + str(expected))
    check(not list(project.iterdir()), 'empty project unchanged')


if __name__ == '__main__':
    os.umask(0o077)
    with HTTPServer(('127.0.0.1', 0), Arithmetic) as model:
        model.calls = 0
        Thread(target=model.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory(dir=Path.home(), prefix='webui-approval-') as path:
                run(Path(path), model)
        finally:
            model.shutdown()
