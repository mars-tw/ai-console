"""Only adapters registered in this module are available to the desktop API."""
from __future__ import annotations

from collections import Counter
from functools import partial
from types import MappingProxyType
import sys

from .base import Action, ConnectorSpec, PLATFORMS

TOOL_GUIDES = (
    ('qwen', 'Qwen Code', 'https://qwenlm.github.io/qwen-code-docs/en/',
     '開啟官方安裝指引，完成安裝後在 Qwen 內登入，再回來重新檢查。'),
    ('kimi', 'Kimi Code', 'https://www.kimi.ai/zh-hant/help/kimi-code/cli-getting-started',
     '依官方指引安裝，在 Kimi 內完成登入，再回來重新檢查。'),
    ('grok', 'Grok', 'https://grok.com/',
     '先安裝並登入 Grok 工具；控制台只檢查程式是否可啟動，不會讀取登入憑證。'),
    ('codex', 'Codex', 'https://developers.openai.com/codex/cli/',
     '依官方指引安裝 Codex，開啟後完成登入，再回來重新檢查。'),
    ('claude', 'Claude Code', 'https://code.claude.com/docs/en/quickstart',
     '依官方指引安裝 Claude Code，開啟後完成登入，再回來重新檢查。'),
    ('gemini', 'ANTIGRAVITY', 'https://antigravity.google/download',
     '先完成 Antigravity 的安裝與登入，再回來檢查工具狀態。'),
    ('cursor', 'Cursor', 'https://cursor.com/download',
     '安裝並登入 Cursor；終端工具需要在開啟後繼續操作。'),
)

# Discovery of a CLI and reading an existing history are separate capabilities.
INDEX_SOURCES = frozenset({'codex', 'claude', 'qwen', 'kimi'})


def _call(factory, method, *args):
    return getattr(factory(), method)(*args)


def _actions(factory, capability, methods):
    if factory is None:
        return {}
    return {name: Action(capability, partial(_call, factory, name)) for name in methods}


class Registry:
    def __init__(self, specs, platform):
        specs = tuple(specs)
        counts = Counter(spec.id for spec in specs)
        self.duplicates = frozenset(name for name, total in counts.items() if total > 1)
        # Reject *all* copies of an ambiguous id without dropping healthy providers.
        self.specs = MappingProxyType({spec.id: spec for spec in specs if counts[spec.id] == 1})
        self.platform = platform

    def invoke(self, name, action, *args):
        spec = self.specs.get(name)
        if spec is None:
            raise PermissionError('Unknown or ambiguous connector')
        return spec.invoke(action, self.platform, *args)

    def tools(self):
        return [{'id': spec.id, 'label': spec.label, 'installed': spec.inspect(self.platform),
                 'authStatus': 'unknown', 'installUrl': spec.install_url, 'setupHint': spec.setup_hint,
                 'capabilities': {**{key: self.platform in spec.platforms and key in spec.capabilities
                                      for key in ('discover', 'chat', 'index', 'project', 'pair')},
                                  'dispatch': False}}
                for spec in self.specs.values() if spec.install_url]


def load_connectors(available, *, connections=None, devspace=None, tailscale=None,
                    extra=(), platform=sys.platform):
    """Bind local providers lazily. A catalog read never initializes a service."""
    specs = [ConnectorSpec(name, label, PLATFORMS,
                           frozenset({'discover', 'index'} if name in INDEX_SOURCES else {'discover'}),
                           partial(available, name), {}, url, hint)
             for name, label, url, hint in TOOL_GUIDES]
    specs.extend([
        ConnectorSpec('openai-compatible', 'OpenAI-compatible API', PLATFORMS, frozenset({'chat'}),
                      lambda: None, _actions(connections, 'chat',
                          ('probe', 'save', 'test', 'delete', 'chat', 'catalog', 'import_profile'))),
        ConnectorSpec('devspace', 'DevSpace MCP', PLATFORMS, frozenset({'project'}),
                      lambda: None, _actions(devspace, 'project',
                          ('summary', 'status', 'doctor', 'start', 'stop', 'tasks', 'show', 'check_workspace'))),
        ConnectorSpec('tailscale', 'Tailscale', PLATFORMS, frozenset({'discover', 'pair'}),
                      tailscale or (lambda: None), {}),
    ])
    return Registry([*specs, *extra], platform)


def disabled_dispatch(snapshot: dict) -> dict:
    """Keep historical tool details but remove every possible execution hint."""
    reason = '舊派工已停用，請在 DevSpace 準備對話指示。'
    def disabled(row):
        metadata = {key: row[key] for key in ('id', 'label', 'mode', 'limited', 'installed') if key in row}
        return {**metadata, 'ready': False, 'state': 'disabled', 'readiness': 'unavailable',
                'reason': row.get('reason') if row.get('limited') and row.get('reason') else reason,
                'nextAction': 'chatgpt_conversation'}
    rows = [disabled(row) for row in snapshot.get('tools', []) if isinstance(row, dict)]
    return {'ok': True, 'auto': None, 'ready': False, 'reason': reason, 'tools': rows,
            'local': disabled(snapshot.get('local') or {}), 'nextAction': 'chatgpt_conversation',
            'limited': sorted(row['id'] for row in rows if row.get('limited') is True)}
