"""Public, non-secret setup guidance for the desktop AI connection wizard."""
from __future__ import annotations

import shutil
import sys

from connectors.registry import TOOL_GUIDES, disabled_dispatch, load_connectors


def chat_counts(catalog: dict) -> dict | None:
    """Project only counts. Missing data is different from an empty catalogue."""
    if not isinstance(catalog, dict) or catalog.get('ok') is not True or catalog.get('loadError'):
        return None
    rows = catalog.get('connections')
    if not isinstance(rows, list):
        return None
    verified = needs_key = 0
    for row in rows:
        if not isinstance(row, dict):
            return None
        credential = row.get('credentialStatus')
        model = row.get('model')
        if credential == 'missing':
            needs_key += 1
        elif (credential in ('memory', 'environment', 'not_set')
              and row.get('status') == 'reply_verified'
              and isinstance(model, str) and model.strip() and row.get('verifiedModel') == model):
            verified += 1
    return {'saved': len(rows), 'verified': verified, 'needsKey': needs_key}


def setup_catalog(available, models, connections, *, lmstudio_installed=False,
                  tailscale_available=False, readiness=None, tool_rows=None):
    """Executable discovery is deliberately not promoted to login/inference proof."""
    tools = load_connectors(available).tools() if tool_rows is None else tool_rows
    result = {
        'ok': True,
        'tools': tools,
        'connections': connections,
        'local': {'models': models, 'available': bool(models), 'installed': lmstudio_installed},
        'requirements': [
            {'id': 'python', 'label': 'Python', 'ready': True,
             'hint': '控制台後端已在 Python 執行。',
             'version': f'{sys.version_info.major}.{sys.version_info.minor}',
             'url': 'https://www.python.org/downloads/'},
            {'id': 'node', 'label': 'Node.js（部分 AI 工具需要）', 'ready': bool(shutil.which('node')),
             'hint': '如果選用的 AI 安裝指引需要 Node.js，請先安裝再回來檢查。',
             'url': 'https://nodejs.org/en/download'},
            {'id': 'lmstudio', 'label': 'LM Studio（地端問答）', 'ready': bool(models),
             'hint': '安裝 LM Studio 並下載完整模型；送出問題後由控制台準備模型。',
             'url': 'https://lmstudio.ai/download'},
            {'id': 'tailscale', 'label': 'Tailscale（手機遙控）', 'ready': tailscale_available,
             'hint': '只用電腦時可略過；手機與電腦需登入同一個 Tailscale 網路。',
             'url': 'https://tailscale.com/download'},
        ],
    }
    # The install catalogue keeps its own filesystem facts, while callers may
    # attach the shared dispatch contract.  This avoids recreating an optimistic
    # local-ready decision in the setup surface.
    if isinstance(readiness, dict):
        local = readiness.get('local')
        if isinstance(local, dict):
            result['local'] = dict(local)
        legacy = disabled_dispatch(readiness)
        result.update({key: legacy[key] for key in ('auto', 'ready', 'reason', 'nextAction')})
        result['dispatch'] = legacy
    return result
