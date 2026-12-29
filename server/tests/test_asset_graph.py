from pathlib import Path
import hashlib
import json
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from asset_graph import inspect_graph, mobile_assets, audit_assets, MOBILE, ROOT


def graph():
    return {
        ROOT: {'name': 'index', 'isEntry': True, 'file': 'assets/index-abcdefgh.js',
               'dynamicImports': ['desktop', MOBILE], 'css': ['assets/index-abcdefgh.css']},
        MOBILE: {'file': 'assets/MobileApp-01234567.js', 'name': 'MobileApp', 'imports': [ROOT, 'shared']},
        'shared': {'file': 'assets/devspace-bcdefghi.js', 'name': 'devspace'},
        'desktop': {'file': 'assets/App-00000000.js', 'name': 'App', 'imports': [ROOT, 'shared'],
                    'dynamicImports': ['map']},
        'map': {'file': 'assets/map-00000000.js', 'name': 'WorkMindMapView'},
    }


class TestAssetGraph(unittest.TestCase):
    def test_graph_separates_eager_and_lazy_and_phone_files(self):
        result = inspect_graph(graph())
        self.assertEqual(len(result['all']), 6)
        self.assertEqual(len(result['mobile']), 4)
        self.assertEqual(len(result['desktop']), 4)
        self.assertNotIn('assets/App-00000000.js', result['mobile'])
        self.assertNotIn('assets/map-00000000.js', result['desktop'])

    def test_missing_or_malformed_entries_never_enable_arbitrary_assets(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for change in [{'file': 'assets/../secret.js'}, {'file': 'assets/index-Z.json'},
                           {'imports': ['desktop']}, {'imports': ['absent']}, {'css': None}]:
                with self.subTest(change=change):
                    data = graph()
                    data[MOBILE].update(change)
                    (root / 'asset-manifest.json').write_text(json.dumps(data))
                    self.assertEqual(mobile_assets(root), set())
            (root / 'asset-manifest.json').unlink()
            self.assertEqual(mobile_assets(root), set())

    def test_audit_rejects_corrupt_static_assets_missing_lazy_files_and_unexpected_modules(self):
        data = graph()
        files = {name: hashlib.sha256(b'x').hexdigest() for name in [
            'm/icon.svg', 'm/manifest.webmanifest', 'm/sw.js', 'logo.png', 'favicon.png',
            'office/rpg/manifest.json', 'office/sprites/manifest.json', 'office/props/manifest.json',
            'office/illustrated/desk-banner.webp']}
        meta = {'dist/index.html': b'<script src="./assets/index-abcdefgh.js"></script><link href="./assets/index-abcdefgh.css">',
                'dist/asset-manifest.json': json.dumps(data).encode(),
                'dist/static-files.json': json.dumps({'version': 1, 'files': files}).encode()}
        digests = {'dist/' + k: v for k, v in files.items()}
        sizes = {**{f: 1 for f in (*meta, *digests)}, **{'dist/' + ref: 7 for ref in inspect_graph(data)['all']}}
        self.assertEqual(audit_assets('', sizes, digests, meta)['initialJsBytes'], 21)
        image = 'office/illustrated/desk-banner.webp'
        for bad in ('office/notes.webp', 'office/illustrated/child/image.webp',
                    'office/illustrated/theme.js', 'office/illustrated/../copy.webp'):
            with self.subTest(name=bad), self.assertRaisesRegex(ValueError, 'static-asset-mismatch'):
                changed = {**files, bad: files[image]}
                manifest = json.dumps({'version': 1, 'files': changed}).encode()
                audit_assets('', {**sizes, 'dist/' + bad: 24}, {**digests, 'dist/' + bad: files[image]},
                             {**meta, 'dist/static-files.json': manifest})
        for key, value in [('dist/assets/map-00000000.js', 0), ('dist/assets/App-00000000.js', 500000),
                           ('dist/assets/extra-12345678.js', 21)]:
            with self.assertRaises(ValueError):
                audit_assets('', {**sizes, key: value}, digests, meta)
        with self.assertRaises(ValueError):
            audit_assets('', sizes, {**digests, 'dist/logo.png': 'bad'}, meta)
        with self.assertRaises(ValueError):
            audit_assets('', sizes, digests, {**meta, 'dist/index.html': b'<div></div>'})
