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
        reference = Path(__file__).with_name('protocol-' + observed['version'].removeprefix('codex-cli ') + '.json')
        if not reference.exists():
            raise SystemExit('No historical fingerprint; inspect --print output')
        expected = json.loads(reference.read_text())
        # The standalone launcher is the native executable, not the npm wrapper.
        # Require the exact recorded native digest in that case, not an arbitrary launcher.
        if observed['launcherSha256'] == observed['binarySha256']:
            expected['launcherSha256'] = expected['binarySha256']
        if observed != expected:
            raise SystemExit('Protocol drift: review --print output before accepting a new baseline')
        print('OK binary, launcher, generated files and request sets match')
