"""Resolve the static entry graphs for the desktop build and the phone server."""
from __future__ import annotations

import json
from pathlib import Path
import re

ASSET = re.compile(r'assets/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|woff2?|png|jpe?g|webp|gif|svg|ico|avif)\Z')
MOBILE = 'src/mobile/MobileApp.tsx'
ROOT = 'index.html'


def inspect_graph(manifest):
    """Only the mobile entry and its static imports are part of the phone UI."""
    if not isinstance(manifest, dict) or not 2 <= len(manifest) <= 256:
        raise ValueError('invalid-asset-manifest')
    for key, entry in manifest.items():
        if (not isinstance(entry, dict) or not isinstance(entry.get('file'), str)
                or not ASSET.fullmatch(entry['file'])):
            raise ValueError('invalid-asset-name')
        for field in ('imports', 'dynamicImports', 'css', 'assets'):
            refs = entry.get(field, [])
            if not isinstance(refs, list) or not all(isinstance(item, str) for item in refs):
                raise ValueError('invalid-asset-dependencies')
            for ref in refs:
                if field in ('imports', 'dynamicImports'):
                    if ref not in manifest:
                        raise ValueError('missing-chunk-dependency')
                elif not ASSET.fullmatch(ref):
                    raise ValueError('invalid-asset-dependency')
    if (ROOT not in manifest or MOBILE not in manifest or manifest[ROOT].get('isEntry') is not True
            or MOBILE not in manifest[ROOT].get('dynamicImports', [])):
        raise ValueError('missing-phone-or-main-entry')

    def closure(seeds, dynamic=False):
        pending = list(seeds)
        seen, files = set(), set()
        while pending:
            key = pending.pop()
            if key in seen:
                continue
            seen.add(key)
            item = manifest[key]
            files.update([item['file'], *item.get('css', []), *item.get('assets', [])])
            pending.extend(item.get('imports', []))
            if dynamic:
                pending.extend(item.get('dynamicImports', []))
        return files

    phones = closure([MOBILE, ROOT])
    allowed = {'index', 'MobileApp', 'controlReceipt', 'devspace', 'dispatchState', 'remoteApi', 'dispatchSnapshot'}
    if any(item['file'] in phones and item['file'].endswith('.js') and item.get('name') not in allowed
           for item in manifest.values()):
        raise ValueError('unexpected-phone-module')
    desktop = [key for key in manifest[ROOT]['dynamicImports'] if manifest[key].get('name') == 'App']
    if len(desktop) != 1:
        raise ValueError('missing-desktop-entry')
    return {'mobile': phones, 'desktop': closure([ROOT, desktop[0]]), 'all': closure([ROOT], dynamic=True)}


def mobile_assets(root: Path):
    manifest = root / 'asset-manifest.json'
    try:
        if manifest.is_symlink() or manifest.stat().st_size > 512 * 1024:
            return frozenset()
        return inspect_graph(json.loads(manifest.read_bytes()))['mobile']
    except (OSError, ValueError, RecursionError, TypeError):
        return frozenset()


def audit_assets(prefix, sizes, digests, collected):
    """Audit a directory or ZIP without extracting trust-sensitive contents."""
    base = prefix + 'dist/'
    try:
        manifest = json.loads(collected[base + 'asset-manifest.json'])
        static = json.loads(collected[base + 'static-files.json'])
        html = collected[base + 'index.html'].decode('utf-8')
        graph = inspect_graph(manifest)
        if (not isinstance(static, dict) or static.get('version') != 1
                or not isinstance(static.get('files'), dict)):
            raise ValueError('invalid-static-inventory')
        if not {'m/manifest.webmanifest', 'm/icon.svg', 'm/sw.js', 'favicon.png', 'logo.png',
                'office/props/manifest.json', 'office/sprites/manifest.json',
                'office/rpg/manifest.json'} <= static['files'].keys():
            raise ValueError('incomplete-static-inventory')
        for name, digest in static['files'].items():
            if (not re.fullmatch(r'(?:office/[\w/-]+(?:\.png|/manifest\.json)|office/illustrated/[a-z0-9-]+\.webp|m/(?:icon\.svg|manifest\.webmanifest|sw\.js)|(?:logo|favicon)\.png)', name)
                    or digests.get(base + name) != digest):
                raise ValueError('static-asset-mismatch')
        for ref in [manifest[ROOT]['file'], *manifest[ROOT].get('css', [])]:
            if './' + ref not in html:
                raise ValueError('unlinked-entry')
        for ref in re.findall(r'(?:src|href)=["\']([^"\']+)["\']', html):
            if not ref.startswith('./') or ref[2:] not in graph['all'] | static['files'].keys():
                raise ValueError('unknown-html-reference')
        files = {name[len(base):] for name in sizes if name.startswith(base)}
        expected = graph['all'] | set(static['files']) | {'index.html', 'asset-manifest.json', 'static-files.json'}
        if files != expected or any(not sizes[base + f] for f in expected):
            raise ValueError('missing-or-unexpected-asset')
        startup = sum(sizes[base + name] for name in graph['desktop'] if name.endswith('.js'))
        if startup >= 500000:
            raise ValueError('desktop-entry-budget')
        return {'initialJsBytes': startup, 'mobileFiles': len(graph['mobile']), 'assets': len(expected)}
    except (KeyError, UnicodeError, TypeError, RecursionError, json.JSONDecodeError) as exc:
        raise ValueError('unreadable-asset-inventory') from exc
