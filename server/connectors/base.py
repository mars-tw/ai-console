"""Immutable, deny-by-default connector descriptors.

A probe reports a single installation fact without contacting a provider. Actions
are invoked only by an explicitly authorized route, never while listing tools.
"""
from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
import re
from types import MappingProxyType

CAPABILITIES = frozenset({'discover', 'chat', 'index', 'project', 'pair'})
PLATFORMS = frozenset({'win32', 'darwin', 'linux'})
_NAME = re.compile(r'[a-z][a-z0-9_-]{0,63}\Z')


@dataclass(frozen=True)
class Action:
    capability: str
    handler: Callable[..., dict]


@dataclass(frozen=True)
class ConnectorSpec:
    id: str
    label: str
    platforms: frozenset[str]
    capabilities: frozenset[str]
    probe: Callable[[], bool | None]
    actions: Mapping[str, Action]
    install_url: str = ''
    setup_hint: str = ''

    def __post_init__(self):
        if (not isinstance(self.id, str) or not _NAME.fullmatch(self.id)
                or not isinstance(self.label, str) or not self.label.strip()
                or len(self.label) > 100 or not callable(self.probe)):
            raise ValueError('Invalid connector identity or probe')
        platforms, capabilities = frozenset(self.platforms), frozenset(self.capabilities)
        if not platforms or not platforms <= PLATFORMS or not capabilities <= CAPABILITIES:
            raise ValueError('Unknown platform or capability')
        actions = dict(self.actions)
        for key, action in actions.items():
            if (not isinstance(key, str) or not _NAME.fullmatch(key)
                    or not isinstance(action, Action) or action.capability not in capabilities
                    or not callable(action.handler)):
                raise ValueError('Undeclared connector action')
        object.__setattr__(self, 'platforms', platforms)
        object.__setattr__(self, 'capabilities', capabilities)
        object.__setattr__(self, 'actions', MappingProxyType(actions))

    def inspect(self, platform: str) -> bool | None:
        if platform not in self.platforms or 'discover' not in self.capabilities:
            return None
        try:
            value = self.probe()
        except (OSError, ValueError, RuntimeError):
            return None
        return value if type(value) is bool else None

    def invoke(self, action: str, platform: str, *args) -> dict:
        entry = self.actions.get(action)
        if platform not in self.platforms or entry is None or entry.capability not in self.capabilities:
            raise PermissionError('Unsupported connector operation')
        return entry.handler(*args)
