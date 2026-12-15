// Native process startup only. Does not touch the synthetic or hour-long runners.
import { mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { codexLauncher } from "../../apps/bff/compat.mts";
import { offlineProbe } from "../offline.mjs";
const cli = await codexLauncher();
const root = await mkdtemp(join(homedir(), "webui-handshake-"));
try {
  offlineProbe(
    root,
    cli,
  )(`
import sys,time,json,math
from native import Path,setup,server,version
root=Path(sys.argv[1])
setup(root)
samples=[]
for i in range(30):
    start=time.monotonic_ns()
    with server(root) as s:
        result=s.call('thread/loaded/list')
        assert result['data']==[]
        samples.append(round((time.monotonic_ns()-start)/1e6,1))
print(json.dumps(dict(cli=version(root), startupToLoadedMs=samples,
                      p95=sorted(samples)[math.ceil(.95*len(samples))-1])))
`);
} finally {
  await rm(root, { recursive: true, force: true });
}
