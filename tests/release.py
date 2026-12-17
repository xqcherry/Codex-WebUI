"""Check a local candidate archive and its clean extract against both manifests."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tarfile


ARCH = {"x86_64": "x64", "aarch64": "arm64"}[os.uname().machine]


def require(ok, reason):
    if not ok:
        raise SystemExit(reason)


def check_desktop(root):
    launcher = root / 'deploy/desktop.py'
    shortcut = root / 'Codex Web UI'
    require(shortcut.is_symlink() and shortcut.readlink() == Path('deploy/desktop.py'),
            'desktop shortcut mismatch')
    require(launcher.is_file() and not launcher.is_symlink()
            and launcher.stat().st_mode & 0o100
            and launcher.read_bytes().startswith(b'#!/usr/bin/python3 -I\n'),
            'launcher missing or not executable')
    for name in ('START.md', 'LICENSE', 'README.md', 'README.zh-CN.md', 'apps/web/dist/index.html',
                 'apps/web/dist/local.svg', 'apps/bff/main.mts', 'apps/bff/open.mts',
                 'deploy/service.mjs', 'deploy/codex-webui.service.in',
                 'node_modules/node-pty/build/Release/pty.node'):
        require((root / name).is_file(), 'missing desktop dependency: ' + name)

    for doc in (root / 'README.md', root / 'README.zh-CN.md', root / 'START.md', *(root / 'docs').rglob('*.md')):
        for link in re.findall(r'\]\(([^)]+)\)', doc.read_text()):
            target = link.split('#', 1)[0]
            if not target or target.startswith(('https://', 'http://')):
                continue
            dest = (doc.parent / target).resolve()
            require(dest.is_relative_to(root) and dest.is_file(),
                    f'broken local link in {doc.relative_to(root)}: {link}')


def audit(archive, root):
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    require(Path(str(archive) + '.sha256').read_text() == f'{digest}  {archive.name}\n',
            'external digest mismatch')
    require(archive.name == root.name + '.tar.gz', 'extract directory mismatch')
    version = json.loads((root / 'package.json').read_text())['version']
    require(root.name == f'codex-webui-{version}-linux-{ARCH}', 'version mismatch')
    require((root / 'BUILD.txt').read_text().splitlines()[0] == 'Version: ' + version,
            'BUILD.txt version mismatch')
    desktop = int(version.split('.')[0]) >= 2
    if desktop:
        check_desktop(root)
    if (root / 'apps/bff/syntax-theme.mts').is_file():
        palettes = root / 'packages/protocol/generated/codex-syntax-themes.json'
        require(palettes.is_file() and len(json.loads(palettes.read_text())) == 38,
                'missing native syntax palettes')
        require((root / 'docs/third-party/syntax-themes.md').is_file(),
                'missing syntax theme notices')
    files = {}
    for line in (root / 'SHA256SUMS').read_text().splitlines():
        match = re.fullmatch(r'([0-9a-f]{64})  \./(.+)', line)
        require(match and match[2] not in files, 'invalid or duplicate manifest entry')
        files[match[2]] = match[1]
    seen = set()
    links = 0
    with tarfile.open(archive, 'r:gz') as package:
        for entry in package:
            if entry.isdir() and entry.name == root.name:
                continue
            relative = Path(entry.name).relative_to(root.name)
            name = relative.as_posix()
            require('..' not in relative.parts and name not in seen, 'duplicate or invalid path')
            seen.add(name)
            path = root / relative
            require(path.resolve(strict=True).is_relative_to(root), 'external link: ' + name)
            if desktop and name == 'deploy/desktop.py':
                require(entry.isfile() and entry.mode & 0o100,
                        'launcher not executable in archive')
            if entry.issym():
                require(path.is_symlink() and not Path(entry.linkname).is_absolute()
                        and str(path.readlink()) == entry.linkname, 'invalid link: ' + name)
                links += 1
                continue
            require(not path.is_symlink(), 'unexpected symlink: ' + name)
            if entry.isdir():
                require(path.is_dir(), 'missing directory: ' + name)
                continue
            require(path.is_file(), 'missing file: ' + name)
            if entry.islnk():
                target = Path(entry.linkname).relative_to(root.name)
                require(target.as_posix() in seen and path.samefile(root / target)
                        and target != relative, 'invalid hardlink: ' + name)
                data = path.read_bytes()
            else:
                require(entry.isfile(), 'invalid file: ' + name)
                data = package.extractfile(entry).read()
            require(data == path.read_bytes(), 'extract mismatch: ' + name)
            if name == 'SHA256SUMS':
                continue
            require(files.pop(name, None) == hashlib.sha256(data).hexdigest(),
                    'manifest mismatch: ' + name)
            require(relative.parts[0] not in ('tests', 'release', '.git', '.codex')
                    and path.name not in ('auth.json', '.env', 'config.toml', '07-handoff-and-roadmap.md')
                    and not name.endswith(('.jsonl', '.log', '.sqlite'))
                    and (str(Path.home()) + '/').encode() not in data,
                    'private build input: ' + name)
    require(not files, 'manifest contains missing files')
    require(seen == {p.relative_to(root).as_posix() for p in root.rglob('*')},
            'unexpected extracted entries')
    print(f'{version}: {digest}; complete archive/extract and SHA256SUMS match, {links} internal links')


if __name__ == '__main__':
    audit(Path(sys.argv[1]), Path(sys.argv[2]).resolve(strict=True))
