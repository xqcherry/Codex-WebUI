"""Recompute the installed CLI fingerprint; generated bindings stay in the test sandbox."""
import contextlib
import sys
from hashlib import sha256
import json
from pathlib import Path
import platform
import re
import subprocess
import tempfile

from native import CODEX, env, setup, version


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def check_contract(out):
    """Validate what the live probe uses, not a version-specific tree hash."""
    requests = json.loads((out / 'ClientRequest.json').read_text())
    methods = {entry['properties']['method']['enum'][0] for entry in requests['oneOf']}
    required = set('initialize account/read config/read thread/start thread/list thread/read '
                   'thread/turns/list thread/resume turn/start'.split())
    if not required <= methods:
        raise RuntimeError('missing live RPCs: ' + str(required - methods))
    for name, fields in {
        'ThreadStartParams': 'threadSource sandbox ephemeral approvalPolicy cwd',
        'ThreadStartResponse': 'thread sandbox approvalPolicy instructionSources modelProvider',
        'ThreadTurnsListParams': 'threadId itemsView sortDirection',
        'ThreadTurnsListResponse': 'data nextCursor',
        'TurnStartParams': 'threadId input',
        'TurnStartResponse': 'turn',
        'ConfigReadParams': 'cwd',
        'ConfigReadResponse': 'config',
        'GetAccountResponse': 'account',
    }.items():
        schema = json.loads((out / 'v2' / (name + '.json')).read_text())
        missing = set(fields.split()) - schema['properties'].keys()
        if missing:
            raise RuntimeError(f'missing {name} fields: {missing}')


def manifest(root):
    with contextlib.redirect_stdout(sys.stderr):
        setup(root)
    cli = Path(CODEX).resolve()
    candidates = list(cli.parents[1].glob('node_modules/@openai/codex-linux-*/vendor/*/bin/codex'))
    binary = candidates[0] if len(candidates) == 1 else cli
    result = dict(version=version(root), arch=platform.machine(), linux=platform.system(),
                  binarySha256=digest(binary), launcherSha256=digest(cli))
    requests = {}
    for experimental in (False, True):
        for kind in ('ts', 'json-schema'):
            key = ('experimental-' if experimental else 'stable-') + kind
            out = root / key
            cmd = [CODEX, 'app-server', 'generate-' + kind, '--out', str(out)]
            if experimental:
                cmd.append('--experimental')
            subprocess.run(cmd, cwd=root / 'project', env=env(root), capture_output=True,
                           check=True, timeout=60)
            files = sorted(p for p in out.rglob('*') if p.is_file())
            if not files:
                raise RuntimeError('empty protocol generation')
            sums = ''.join(f'{digest(p)}  {p.relative_to(out)}\n' for p in files)
            result[key] = dict(files=len(files), treeSha256=sha256(sums.encode()).hexdigest())
            if kind == 'ts':
                requests[experimental] = set(re.findall(r'"method": "([^"]+)"',
                    (out / 'ClientRequest.ts').read_text()))
            else:
                for p in files:
                    json.loads(p.read_text())
                if not experimental:
                    check_contract(out)
    required = set('initialize thread/start thread/list thread/read thread/turns/list thread/items/list thread/resume thread/archive thread/unarchive thread/name/set thread/fork turn/start turn/steer turn/interrupt'.split())
    if not required <= requests[False]:
        raise RuntimeError('missing stable methods: ' + str(required - requests[False]))
    result['stableRequests'] = sorted(requests[False])
    result['experimentalOnlyRequests'] = sorted(requests[True] - requests[False])
    return result


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(dir=Path.home(), prefix='webui-m0-') as tmp:
        observed = manifest(Path(tmp))
    if sys.argv[1:] == ['--print']:
        print(json.dumps(observed, indent=2))
    else:
        print('OK', observed['version'], 'generated bindings, required RPCs and fields')
