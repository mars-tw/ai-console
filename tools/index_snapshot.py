"""Content-addressed conversation details and a bounded incremental input cache.

Only index.json publishes a generation. Old message files remain readable until
that atomic replace succeeds. User-owned source folders are never written.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import stat
from datetime import datetime, timezone

DETAIL = re.compile(r'd-[0-9a-f]{64}\Z')
RETRY = re.compile(r'(?:codex|claude|kimi|qwen|cursor|grok|extra-[0-9a-f]{16})\Z')
MAX_INDEX = 128 * 1024 * 1024
MAX_DETAIL = 4 * 1024 * 1024


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def linked(path):
    return (path.is_symlink() or
            (path.exists() and bool(getattr(path.lstat(), 'st_file_attributes', 0) & 0x400)))


def source_id(source):
    if not source.get('discovered'):
        return source['tool']
    value = os.path.normcase(os.path.abspath(source['root']))
    return 'extra-' + hashlib.sha256(value.encode('utf-8')).hexdigest()[:16]


def valid_retry(values):
    if (not isinstance(values, list) or len(values) > 32 or
            any(not isinstance(value, str) or not RETRY.fullmatch(value) for value in values)
            or len(set(values)) != len(values)):
        raise ValueError('無法辨識要重試的來源。')
    return set(values)


def fingerprint(path: Path, *, sqlite=False):
    """Combine file identity, nanosecond dates and bounded content samples.

    A SQLite WAL is part of the input. Never open linked files or non-files.
    """
    h = hashlib.sha256(b'index-v2.1')
    for item in ([path, Path(str(path) + '-wal')] if sqlite else [path]):
        if item != path and not item.exists():
            h.update(b'no-wal')
            continue
        st = item.lstat()
        if not stat.S_ISREG(st.st_mode) or linked(item):
            raise OSError('Unsafe input')
        h.update(str((st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)).encode())
        if not sqlite:
            with item.open('rb') as fh:
                h.update(fh.read(32768))
                if st.st_size > 32768:
                    fh.seek(max(32768, st.st_size - 32768))
                    h.update(fh.read(32768))
    return h.hexdigest()


def read_previous(path):
    if not path.exists():
        return {}
    if linked(path) or path.stat().st_size > MAX_INDEX:
        raise ValueError('舊索引無法安全讀取，已保留原有內容。')
    data = json.loads(path.read_text(encoding='utf-8'))
    if (not isinstance(data, dict) or not isinstance(data.get('conversations'), list)
            or any(not isinstance(row, dict) or not isinstance(row.get('id'), str)
                   or not isinstance(row.get('tool'), str) for row in data['conversations'])):
        raise ValueError('舊索引格式不正確，已保留原有內容。')
    return data


def _read_blob(path, key):
    if not DETAIL.fullmatch(key) or linked(path) or path.stat().st_size > MAX_DETAIL:
        return None
    encoded = path.read_bytes()
    if 'd-' + hashlib.sha256(encoded).hexdigest() != key:
        return None
    return json.loads(encoded)


def _ref(row):
    return row.get('sourceId') or row.get('tool')


class Batch:
    def __init__(self, directory: Path, write_json, retry):
        self.directory = directory
        self.write_json = write_json
        self.index_file = directory.parent / 'index.json'
        if linked(directory) or linked(directory.parent):
            raise ValueError('拒絕連結至其他位置的索引資料夾。')
        self.previous = read_previous(self.index_file)
        self.retry = valid_retry(retry)
        self.reports = {r['sourceId']: r for r in self.previous.get('sourceReports', [])
                        if isinstance(r, dict) and isinstance(r.get('sourceId'), str)}
        if self.retry and (not self.previous or not self.retry <= self.reports.keys()):
            raise ValueError('找不到先前的來源，請先重新搜尋。')
        self.old_rows = self.previous.get('conversations', [])
        self.by_file = {}
        self.new_files = set()
        self.published = False
        self.observed = now_iso()
        for row in self.old_rows:
            if (row.get('fileFingerprint') and not row.get('metadataOnly')
                    and isinstance(row.get('path'), str) and row.get('hasMessages')):
                self.by_file.setdefault((_ref(row), row['path']), []).append(row)

    def __enter__(self):
        self.directory.mkdir(parents=True, exist_ok=True)
        return self

    def __exit__(self, *_):
        if not self.published:
            for path in self.new_files:
                self._retire(path)

    @staticmethod
    def _retire(path):
        # Only remove known, application-generated content in this batch's directory.
        try:
            if DETAIL.fullmatch(path.stem) and not linked(path):
                path.unlink(missing_ok=True)
        except OSError:
            pass  # An open reader can defer removal on Windows.

    def kept(self):
        return [dict(row) for row in self.old_rows if self.retry and _ref(row) not in self.retry]

    def cached(self, source, path, stamp):
        rows = self.by_file.get((source, str(path)), [])
        result = []
        for row in rows:
            key = row.get('detailKey')
            if not isinstance(key, str) or not DETAIL.fullmatch(key) or row.get('fileFingerprint') != stamp:
                return None
            try:
                data = _read_blob(self.directory / (key + '.json'), key)
                if (not isinstance(data, dict) or data.get('id') != row['id']
                        or not isinstance(data.get('messages'), list)
                        or data.get('fileDocuments') != len(rows)):
                    return None
                facts = data['parseFacts']
                if (not isinstance(facts, dict) or not isinstance(facts['firstUser'], str)
                        or not isinstance(facts['cwd'], str) or type(facts['spawn']) is not bool
                        or not isinstance(facts['lastTs'], str) or type(facts['count']) is not int):
                    return None
                result.append((data.get('databaseId'), {
                    'cachedFacts': (data['messages'], facts['firstUser'], facts['lastTs'],
                                    facts['count'], facts['spawn'], facts['cwd']),
                    'fingerprint': stamp, 'fileDocuments': len(rows), 'records': [],
                }))
            except (OSError, ValueError, KeyError, TypeError, RecursionError):
                return None
        return result or None

    def detail(self, row, messages, facts, truncated, database_id, file_documents):
        value = {'id': row['id'], 'tool': row['tool'], 'title': row['title'], 'messages': messages,
                 'truncated': truncated, 'parseFacts': facts, 'databaseId': database_id,
                 'fileDocuments': file_documents}
        encoded = json.dumps(value, ensure_ascii=False).encode('utf-8')
        key = 'd-' + hashlib.sha256(encoded).hexdigest()
        path = self.directory / (key + '.json')
        if linked(path):
            raise ValueError('拒絕連結至其他位置的對話檔。')
        if not path.exists():
            self.new_files.add(path)
            self.write_json(path, value)
        elif path.read_bytes() != encoded:
            self.write_json(path, value)  # repair only the exact hashed object
        row['detailKey'] = key

    def finish_sources(self, reports, rows, scan):
        old_by_source = {}
        for item in self.old_rows:
            old_by_source.setdefault(_ref(item), []).append(item)
        seen = {row['id']: row for row in rows}
        for row in rows:
            row.setdefault('sourceId', row['tool'])
        groups = {}
        for row in rows:
            groups.setdefault(row['sourceId'], []).append(row)
        for sid, report in reports.items():
            previous = self.reports.get(sid, {})
            old = old_by_source.get(sid, [])
            if any(row.get('metadataErrors') for row in groups.get(sid, [])):
                report['reasons'].append('index-metadata-error')
            if report.get('missing') and old:
                report['reasons'].append('index-source-missing')
            reasons = list(dict.fromkeys(report['reasons']))
            retain = report.pop('failedFiles', set())
            retained = 0
            # A damaged or unreadable file should not turn a previous full
            # transcript into an empty sidebar card. Only preserve affected rows.
            uncertain = any(reason in ('index-time-limit', 'index-file-limit', 'index-directory-limit',
                'index-depth-limit', 'index-directory-read-error', 'index-source-missing') for reason in reasons)
            for prior in old:
                if not uncertain and prior.get('path') not in retain:
                    continue
                current = seen.get(prior['id'])
                if current and not current.get('metadataOnly'):
                    continue
                stale = {**prior, 'retained': True}
                if current:
                    current.clear()
                    current.update(stale)
                else:
                    rows.append(stale)
                    seen[stale['id']] = stale
                retained += 1
            optional = report.get('missing') and not old and not groups.get(sid)
            self.reports[sid] = {
                'sourceId': sid, 'label': report['label'], 'observedAt': self.observed,
                'state': 'partial' if reasons else 'optional' if optional else 'ready',
                'lastSuccessAt': previous.get('lastSuccessAt') if reasons or optional else self.observed,
                'partialReason': reasons[0] if reasons else None, 'reasons': reasons,
                'readFiles': report.get('readFiles', 0), 'reusedFiles': report.get('reusedFiles', 0),
                'retained': retained,
            }
        if not self.retry:
            self.reports = {sid: report for sid, report in self.reports.items() if sid in reports}
        scan['reasons'] = list(dict.fromkeys([*scan.get('discoveryReasons', []),
            *(reason for report in self.reports.values() for reason in report.get('reasons', []))]))
        scan['complete'] = not scan['reasons'] and scan.get('discoveryComplete') is True
        scan['retried'] = sorted(self.retry)
        for row in rows:
            for key in ('dup', 'dupCount', 'dupOf', 'dupOfTool'):
                row.pop(key, None)

    def publish(self, index):
        index['sourceReports'] = list(self.reports.values())
        index['detailSchema'] = 2
        # Never commit a snapshot too large for a subsequent read.
        if len(json.dumps(index, ensure_ascii=False).encode('utf-8')) > MAX_INDEX:
            raise ValueError('新索引超過讀取上限，請縮小來源範圍。')
        try:
            self.write_json(self.index_file, index)
        except OSError:
            # A directory fsync can fail after replace. The now-visible snapshot
            # must still have all of its details even when the caller sees an error.
            try:
                self.published = read_previous(self.index_file) == index
            except (OSError, ValueError):
                self.published = True
            raise
        self.published = True
        active = {row.get('detailKey') for row in index['conversations']}
        for row in self.old_rows:
            key = row.get('detailKey')
            if isinstance(key, str) and DETAIL.fullmatch(key) and key not in active:
                self._retire(self.directory / (key + '.json'))
