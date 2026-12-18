#!/usr/bin/env python3
"""
MIDNIGHT RUN — static server with a small leaderboard API.

The game itself is a single self-contained HTML file; this process only
serves it (with caching disabled) and exposes the leaderboard endpoints
that the game talks to:

    GET  /leaderboard.json   -> {endpoint, updated, entries[]}
    GET  /api/leaderboard    -> same
    POST /api/leaderboard    -> {name, score, dist, city, skin}

Scores are stored in the archon durable state store (project scoped,
revision tracked, audited) and mirrored into leaderboard.json so a
static host such as GitHub Pages can serve the same board.
"""
import http.server
import socketserver
import os
import json
import time
import subprocess
import pathlib
import urllib.parse
import threading
import tempfile
import re
import ipaddress
import datetime
import gzip
import sys

ROOT = pathlib.Path(__file__).resolve().parent
DOC = os.environ.get('LEADERBOARD_DOC', 'leaderboard')
STORE = os.environ.get('LEADERBOARD_STORE', 'archon').lower()   # archon | file | memory
STORE_FILE = pathlib.Path(os.environ.get(
    'LEADERBOARD_STORE_FILE',
    str(ROOT / ('leaderboard.store.json' if DOC == 'leaderboard' else f'{DOC}.store.json'))))
MAX_ENTRIES = 50
MAX_DAILY_ENTRIES = 25
MAX_TOTAL_ENTRIES = MAX_ENTRIES + MAX_DAILY_ENTRIES
MAX_BODY = 4096
# One journal per document: a test document must never touch the live journal.
WAL = pathlib.Path(os.environ.get(
    'LEADERBOARD_WAL',
    str(ROOT / ('leaderboard.wal.jsonl' if DOC == 'leaderboard' else f'{DOC}.wal.jsonl'))))
COMMIT_EVERY = 300.0     # seconds between leaderboard.json commits

VALID_CITIES = {'neo', 'kowloon', 'shibuya', 'offshore'}
VALID_SKINS = {'noir', 'vapor', 'ember', 'ghost', 'toxic'}
# Plausibility bounds for public submissions (deliberately generous: a normal
# run is ~2.4 score/m plus near-miss bonuses).
MAX_DIST = 10_000_000
MAX_SCORE = 100_000_000
MAX_SCORE_PER_M = 200
MAX_SCORE_BONUS = 10_000


def _env_num(name, default):
    try:
        return float(os.environ.get(name, default))
    except (TypeError, ValueError):
        return float(default)


RATE_LIMIT_MAX = int(_env_num('LEADERBOARD_RATE_LIMIT_MAX', 30))
RATE_LIMIT_WINDOW = _env_num('LEADERBOARD_RATE_LIMIT_WINDOW', 60)
RATE_LIMIT_MAX_KEYS = max(1, int(_env_num('LEADERBOARD_RATE_LIMIT_MAX_KEYS', 2048)))
RATE_LIMIT_GLOBAL_MAX = int(_env_num('LEADERBOARD_RATE_LIMIT_GLOBAL_MAX', 600))
SOCKET_TIMEOUT = _env_num('LEADERBOARD_SOCKET_TIMEOUT', 10)
MAX_CONNECTIONS = max(1, int(_env_num('LEADERBOARD_MAX_CONNECTIONS', 64)))
STORE_FAIL_COOLDOWN = _env_num('ARCHON_FAIL_COOLDOWN', 15)
TRUSTED_PROXIES = {p.strip() for p in os.environ.get('LEADERBOARD_TRUSTED_PROXIES', '127.0.0.1,::1').split(',') if p.strip()}
LOGGING = os.environ.get('LEADERBOARD_LOG', '1').lower() not in ('0', 'false', 'no', 'off', '')
_metrics = {'requests': 0, 'posts': 0, 'rejected': 0, 'rate_limited': 0, 'duplicates': 0,
            'wal_errors': 0, 'git_ok': 0, 'git_err': 0, 'last_persist_ok': 1}


def _log_err(msg):
    try:
        print('MIDNIGHT RUN error: ' + str(msg), file=sys.stderr, flush=True)
    except Exception:
        pass


ARCHON_TIMEOUT = float(os.environ.get('ARCHON_TIMEOUT', '25'))


def _archon(*args, stdin=None):
    """Run an archon state command. Never blocks forever: a locked or slow
    store must not hang the HTTP request."""
    try:
        return subprocess.run(['archon', 'state', *args], input=stdin, capture_output=True,
                              text=True, cwd=str(ROOT), timeout=ARCHON_TIMEOUT)
    except subprocess.TimeoutExpired:
        return None
    except OSError:
        return None


_lock = threading.Lock()          # guards _board / _board_seq / _pending
_rate_lock = threading.Lock()
_rate_hits = {}
_rate_global = []
_store_fail_until = 0.0
_store_lock = threading.Lock()
_mem_store = {'revision': 0, 'value': {'entries': [], 'updated': 0}}


class _Result:
    def __init__(self, returncode, stdout=''):
        self.returncode = returncode
        self.stdout = stdout


def _store_get():
    """Raw store document {revision, value}; None on I/O failure."""
    if STORE == 'memory':
        with _store_lock:
            return json.loads(json.dumps(_mem_store))
    if STORE == 'file':
        with _store_lock:
            try:
                j = json.loads(STORE_FILE.read_text())
                return j if isinstance(j, dict) else None
            except FileNotFoundError:
                return {'revision': 0, 'value': {'entries': [], 'updated': 0}}
            except (OSError, json.JSONDecodeError):
                return None
    r = _archon('get', DOC)
    if r is None or r.returncode != 0:
        return None
    try:
        return json.loads(r.stdout)
    except json.JSONDecodeError:
        return None


def _store_put(rev, payload):
    """Optimistic write at revision *rev*. Returns an object with returncode."""
    if STORE == 'memory':
        with _store_lock:
            if int(_mem_store.get('revision', 0) or 0) != rev:
                return _Result(1)
            _mem_store['revision'] = rev + 1
            _mem_store['value'] = payload
            return _Result(0)
    if STORE == 'file':
        with _store_lock:
            cur = {'revision': 0}
            try:
                cur = json.loads(STORE_FILE.read_text())
            except FileNotFoundError:
                pass
            except (OSError, json.JSONDecodeError):
                return _Result(1)
            if int(cur.get('revision', 0) or 0) != rev:
                return _Result(1)
            new = {'name': DOC, 'revision': rev + 1, 'value': payload, 'deleted': False}
            try:
                _atomic_write(STORE_FILE, json.dumps(new))
            except OSError:
                return _Result(1)
            return _Result(0)
    r = _archon('put', DOC, '--if-revision', str(rev), stdin=json.dumps(payload))
    return r if r is not None else _Result(1)
_wal_lock = threading.Lock()      # guards every read/write/trim of the WAL file
_load_lock = threading.Lock()     # serialises store reads (the CLI is slow and lock-hungry)
_persist_lock = threading.Lock()  # serialises store writes, mirroring and WAL trimming
_board = None            # {'entries': [...], 'revision': n, 'updated': ms, 'store_loaded': bool}
_board_seq = 0           # bumped on every accepted post
_pending = False         # True when the latest board may not be in the store yet
_sub_lock = threading.Lock()   # serialises submission idempotency + WAL append + insert
_seen_sids = {}          # bounded recent submission_id -> True (insertion-ordered)


def _score(e):
    v = e.get('score', 0) if isinstance(e, dict) else 0
    if isinstance(v, bool):
        return 0
    try:
        return int(v)
    except (TypeError, ValueError, OverflowError):
        return 0


def _ts(e):
    v = e.get('ts', 0) if isinstance(e, dict) else 0
    if isinstance(v, bool):
        return 0
    try:
        return int(v)
    except (TypeError, ValueError, OverflowError):
        return 0


def _today_utc():
    return datetime.datetime.now(datetime.timezone.utc).date()


def _sid(e):
    raw = e.get('submission_id') if isinstance(e, dict) else ''
    return re.sub(r'[^A-Za-z0-9_-]', '', raw)[:64] if isinstance(raw, str) else ''


def _key(e):
    """Dedup identity: submission_id when present, else (name, score)."""
    sid = _sid(e)
    if sid:
        return ('sid', sid)
    return ('ns', e.get('name'), _score(e))


def _remember_sid(sid):
    """Caller must hold _lock. Keep a bounded LRU-ish set of recent ids."""
    if not sid:
        return
    _seen_sids.pop(sid, None)
    _seen_sids[sid] = True
    while len(_seen_sids) > 512:
        _seen_sids.pop(next(iter(_seen_sids)), None)


def _wal_id(e):
    """Exact journal line identity, including the timestamp."""
    return (e.get('name'), _score(e), _ts(e))


def _merge_entries(*lists):
    """De-duplicate (by submission_id, else name+score), keep newest ts, sort,
    and retain the global top MAX_ENTRIES plus today's top MAX_DAILY_ENTRIES so
    Daily scores are not evicted by a full global board."""
    by = {}
    for lst in lists:
        for e in lst or ():
            if not isinstance(e, dict) or 'name' not in e:
                continue
            k = _key(e)
            prev = by.get(k)
            if prev is None or _ts(e) >= _ts(prev):
                by[k] = e
    ranked = sorted(by.values(), key=lambda e: (-_score(e), str(e.get('name') or '')))
    chosen = ranked[:MAX_ENTRIES]
    chosen_keys = {_key(e) for e in chosen}
    today = _today_utc().isoformat()
    for e in ranked:
        if len([x for x in chosen if x.get('daily') == today]) >= MAX_DAILY_ENTRIES:
            break
        if e.get('daily') == today and _key(e) not in chosen_keys:
            chosen.append(e)
            chosen_keys.add(_key(e))
    return chosen


def _read_store():
    """Read the board straight from the archon store (no cache involved).

    Returns (entries, revision, updated, ok). ok is False when the store could
    not be read - the caller must never treat that as an empty board. A missing
    document is reported as ok=True with revision 0 (archon creates on rev 0).
    After a failure a short circuit-breaker cooldown avoids piling requests onto
    a slow/locked store."""
    global _store_fail_until
    if time.time() < _store_fail_until:
        return [], 0, 0, False
    j = _store_get()
    if j is None:
        _store_fail_until = time.time() + STORE_FAIL_COOLDOWN
        return [], 0, 0, False
    try:
        value = j.get('value') or {}
        if not isinstance(value, dict):
            return [], 0, 0, False
        entries = value.get('entries', [])
        if not isinstance(entries, list):
            return [], 0, 0, False
        revision = int(j.get('revision', 0) or 0)
        updated = int(value.get('updated', 0) or 0)
    except (json.JSONDecodeError, TypeError, ValueError):
        _store_fail_until = time.time() + STORE_FAIL_COOLDOWN
        return [], 0, 0, False
    _store_fail_until = 0.0
    return entries, revision, updated, True


def load_board(force=False):
    """Return (entries, revision, updated_ms). Cached: the archon CLI costs ~6s.

    A failed store read never locks the cache: the next call retries the store.
    A merge is always performed so journalled / in-memory scores are never lost.
    """
    global _board
    with _lock:
        if _board is not None and _board.get('store_loaded') and not force:
            return list(_board['entries']), _board['revision'], _board['updated']
    with _load_lock:
        with _lock:
            if _board is not None and _board.get('store_loaded') and not force:
                return list(_board['entries']), _board['revision'], _board['updated']
        entries, revision, updated, ok = _read_store()
        wal = _read_wal()
        with _lock:
            if _board is None:
                _board = {'entries': [], 'revision': 0, 'updated': 0, 'store_loaded': False}
            if ok:
                _board['entries'] = _merge_entries(entries, _board['entries'], wal)
                _board['revision'] = revision
                _board['updated'] = max(_board.get('updated') or 0, updated or 0)
                _board['store_loaded'] = True
            else:
                _board['entries'] = _merge_entries(_board['entries'], wal)
            for e in _board['entries']:
                _remember_sid(_sid(e))
            return list(_board['entries']), _board['revision'], _board['updated']


def add_entry(entry):
    """Insert a score atomically and return (entries, updated, duplicate).

    The idempotency check, WAL append and in-memory insert are serialised so two
    concurrent retries with the same submission_id can never both be accepted."""
    global _board, _board_seq
    now = int(time.time() * 1000)
    load_board()          # make sure the cache holds the stored board first
    sid = _sid(entry)
    with _sub_lock:
        with _lock:
            if _board is None:
                _board = {'entries': [], 'revision': 0, 'updated': 0, 'store_loaded': False}
            if sid and (sid in _seen_sids or any(_sid(e) == sid for e in _board['entries'])):
                return list(_board['entries']), _board['updated'], True
        if not _append_wal(entry):    # durable before we acknowledge the post
            raise OSError('could not write leaderboard journal')
        with _lock:
            entries = _merge_entries(_board['entries'], [entry])
            _board['entries'] = entries
            _board['updated'] = now
            _board_seq += 1
            _remember_sid(sid)
            return list(entries), now, False


def save_board():
    """Persist the CURRENT board to archon, mirror it and publish it.

    Must be called from a worker thread. The board is snapshotted and merged
    inside _persist_lock, so concurrent workers can never overwrite newer
    scores with an older snapshot.
    """
    global _board_seq, _pending
    persisted = False
    with _persist_lock:
        with _lock:
            if _board is None:
                return False
            current = list(_board['entries'])
            updated = _board['updated']
        for _attempt in range(3):
            stored, rev, _stored_updated, ok = _read_store()
            if not ok:
                time.sleep(0.5)
                continue
            wal_snapshot = _read_wal()
            with _lock:
                latest = list(_board['entries']) if _board else current
                latest_seq = _board_seq
                latest_updated = _board['updated'] if _board else updated
            payload_entries = _merge_entries(stored, latest, wal_snapshot)
            payload = {'entries': payload_entries,
                       'updated': max(int(time.time() * 1000), latest_updated or 0)}
            r = _store_put(rev, payload)
            if r is not None and r.returncode == 0:
                with _lock:
                    if _board is not None:
                        _board['revision'] = rev + 1
                        _board['updated'] = max(_board['updated'] or 0, payload['updated'])
                        # the store may hold scores this process has not seen yet
                        # (e.g. after a transient startup read failure): merge them in
                        _board['entries'] = _merge_entries(payload_entries, _board['entries'])
                        _board['store_loaded'] = True
                _trim_wal(wal_snapshot)
                write_mirror(payload_entries, payload['updated'])
                with _lock:
                    # only clear the pending flag if no newer post arrived
                    _pending = _board_seq != latest_seq
                    _metrics['last_persist_ok'] = 0 if _pending else 1
                persisted = True
                break
            time.sleep(0.3)
        if not persisted:
            with _lock:
                latest = list(_board['entries']) if _board else current
                latest_updated = _board['updated'] if _board else updated
                _pending = True
                _metrics['last_persist_ok'] = 0
            # keep the static mirror current even while the store is unavailable
            write_mirror(latest, latest_updated)
            return False
    # git add/commit/push can take up to ~2 minutes: never hold the persist lock
    threading.Thread(target=_commit_worker, daemon=True).start()
    return True


def _read_wal():
    """Entries journalled locally but not yet confirmed in the store."""
    with _wal_lock:
        try:
            text = WAL.read_text()
        except OSError:
            return []
    out = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            e = json.loads(line)
            if isinstance(e, dict) and 'name' in e:
                out.append(e)
        except json.JSONDecodeError:
            continue
    return out


def _append_wal(entry):
    with _wal_lock:
        try:
            with WAL.open('a') as f:
                f.write(json.dumps(entry) + '\n')
                f.flush()
                os.fsync(f.fileno())
            return True
        except OSError as exc:
            with _lock:
                _metrics['wal_errors'] = _metrics.get('wal_errors', 0) + 1
            _log_err('WAL append failed: %s' % exc)
            return False


def _trim_wal(snapshot):
    """Drop exactly the journalled lines that were snapshotted before a
    successful PUT (atomic). Lines appended during the PUT stay for the next
    save; scores that fell outside the top-50 are dropped too, so the journal
    cannot grow without bound."""
    ids = {_wal_id(e) for e in (snapshot or [])}
    if not ids:
        return
    with _wal_lock:
        try:
            lines = WAL.read_text().splitlines()
        except OSError:
            return
        keep = []
        for line in lines:
            line = line.strip()
            if not line:
                continue
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(e, dict) or _wal_id(e) not in ids:
                keep.append(line)
        try:
            _atomic_write(WAL, '\n'.join(keep) + ('\n' if keep else ''))
        except OSError as exc:
            with _lock:
                _metrics['wal_errors'] = _metrics.get('wal_errors', 0) + 1
            _log_err('WAL trim failed: %s' % exc)


def _atomic_write(path, text):
    fd, tmp = tempfile.mkstemp(prefix=path.name + '.', suffix='.tmp', dir=str(path.parent))
    try:
        with os.fdopen(fd, 'w') as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        try:
            if os.path.exists(tmp):
                os.unlink(tmp)
        except OSError:
            pass


def tunnel_endpoint():
    """The public base URL other devices can post scores to."""
    p = ROOT / 'TUNNEL_URL.txt'
    try:
        u = p.read_text().strip()
        return u if u.startswith('http') else ''
    except OSError:
        return ''


def write_mirror(entries, updated):
    """Mirror the board into the repository so static hosts can serve it."""
    if DOC != 'leaderboard':
        return                      # never publish a test document
    doc = {'endpoint': tunnel_endpoint(), 'updated': updated, 'entries': entries[:MAX_TOTAL_ENTRIES]}
    try:
        _atomic_write(ROOT / 'leaderboard.json', json.dumps(doc, indent=2) + '\n')
    except OSError as exc:
        _log_err('mirror write failed: %s' % exc)


_last_commit = 0.0


def _persist_retry_worker():
    """Retry a write that could not reach the store (locked, slow, ...)."""
    while True:
        time.sleep(20)
        with _lock:
            pending = _pending
        if not pending:
            continue
        save_board()


_persist_event = threading.Event()


def _drain_persist_events(save_fn, event):
    """Drain coalesced persist requests. *event* is cleared before every save so a
    request that arrives during a save triggers exactly one more save instead of
    leaving the event permanently set (which would spin forever)."""
    while True:
        event.wait()
        while True:
            event.clear()
            save_fn()
            if not event.is_set():
                break


def _persist_loop():
    """Single coalescing persist worker: many concurrent posts collapse into
    one or two saves instead of unbounded parallel Archon writes."""
    _drain_persist_events(save_board, _persist_event)


def _start_retry_worker():
    threading.Thread(target=_persist_retry_worker, daemon=True).start()
    threading.Thread(target=_persist_loop, daemon=True).start()


def _persist_worker(entries=None, updated=None):
    """Request a coalesced background persist after an accepted POST."""
    _persist_event.set()


def _startup_sync():
    """Load the store first, then replay any journalled scores. Never the reverse:
    replaying the journal before loading the store would overwrite the board."""
    load_board()
    if _read_wal():
        save_board()


_commit_lock = threading.Lock()


def _commit_worker():
    """Push the mirrored board to the repository, at most every few minutes."""
    global _last_commit
    if DOC != 'leaderboard':
        return                      # never publish a test document
    now = time.time()
    with _lock:
        if now - _last_commit < COMMIT_EVERY:
            return
        _last_commit = now
    if not _commit_lock.acquire(blocking=False):
        return                      # another push is already running
    try:
        def run(args, timeout):
            r = subprocess.run(args, cwd=str(ROOT), capture_output=True, text=True, timeout=timeout)
            if r.returncode != 0:
                _log_err('git %s failed: %s' % (' '.join(args[:2]), (r.stderr or r.stdout or '').strip()[:300]))
            return r
        run(['git', 'add', '--', 'leaderboard.json'], 20)
        st = run(['git', 'status', '--porcelain', '--', 'leaderboard.json'], 20)
        if not st.stdout.strip():
            return
        if run(['git', 'commit', '-m', 'chore: sync leaderboard', '--', 'leaderboard.json'], 30).returncode != 0:
            with _lock:
                _metrics['git_err'] = _metrics.get('git_err', 0) + 1
            return
        run(['git', 'fetch', 'origin', 'main'], 45)
        rb = run(['git', 'rebase', 'origin/main'], 45)
        if rb.returncode != 0:
            run(['git', 'rebase', '--abort'], 20)
            with _lock:
                _metrics['git_err'] = _metrics.get('git_err', 0) + 1
            return
        pushed = run(['git', 'push', 'origin', 'HEAD:main'], 60)
        with _lock:
            if pushed.returncode == 0:
                _metrics['git_ok'] = _metrics.get('git_ok', 0) + 1
            else:
                _metrics['git_err'] = _metrics.get('git_err', 0) + 1
    except Exception as exc:
        _log_err('commit worker failed: %s' % exc)
        with _lock:
            _metrics['git_err'] = _metrics.get('git_err', 0) + 1
    finally:
        _commit_lock.release()


def sanitise_submission(data):
    """Validate and normalise a POST body. Returns (entry, error, status)."""
    if not isinstance(data, dict):
        return None, 'bad json', 400
    raw_name = data.get('name', '')
    raw_name = raw_name if isinstance(raw_name, str) else ''
    name = re.sub(r'[^A-Z0-9 _-]', '', raw_name.upper()).strip()[:12] or 'ANON'
    raw_score = data.get('score', 0)
    raw_dist = data.get('dist', 0)
    if isinstance(raw_score, bool) or isinstance(raw_dist, bool):
        return None, 'bad fields', 400
    try:
        score = int(raw_score)
        dist = int(raw_dist)
    except (TypeError, ValueError, OverflowError):
        return None, 'bad fields', 400
    if score < 0 or dist < 0:
        return None, 'bad values', 400
    if score > MAX_SCORE or dist > MAX_DIST:
        return None, 'bad values', 400
    if score > dist * MAX_SCORE_PER_M + MAX_SCORE_BONUS:
        return None, 'implausible score', 400
    raw_city = data.get('city', '')
    raw_skin = data.get('skin', '')
    city = raw_city.strip().lower() if isinstance(raw_city, str) else ''
    skin = raw_skin.strip().lower() if isinstance(raw_skin, str) else ''
    city = city if city in VALID_CITIES else ''
    skin = skin if skin in VALID_SKINS else ''
    raw_daily = data.get('daily', '')
    daily = ''
    if isinstance(raw_daily, str):
        txt = raw_daily.strip()
        try:
            day = datetime.date.fromisoformat(txt)
            today = _today_utc()
            if today - datetime.timedelta(days=1) <= day <= today:
                daily = txt
        except ValueError:
            pass
    raw_sid = data.get('submission_id', '')
    sid = re.sub(r'[^A-Za-z0-9_-]', '', raw_sid)[:64] if isinstance(raw_sid, str) else ''
    entry = {'name': name, 'score': score, 'dist': dist,
             'city': city, 'skin': skin, 'ts': int(time.time() * 1000)}
    if daily:
        entry['daily'] = daily
    if sid:
        entry['submission_id'] = sid
    return entry, None, 200


def _normalise_ip(ip):
    raw = str(ip or '').strip()
    try:
        addr = ipaddress.ip_address(raw)
        if addr.version == 6:
            return str(ipaddress.ip_network(f'{addr}/64', strict=False))
        return str(addr)
    except ValueError:
        return raw[:64]


def _client_ip(peer, headers):
    """The client IP for rate limiting. Forwarded headers are trusted only from
    configured loopback/proxy peers so a public client cannot spoof them."""
    ip = str(peer or '')
    trusted = ip in TRUSTED_PROXIES or _normalise_ip(ip) in TRUSTED_PROXIES
    if trusted:
        forwarded = headers.get('CF-Connecting-IP') if hasattr(headers, 'get') else None
        if forwarded:
            ip = forwarded
    return _normalise_ip(ip)


def _rate_allowed(ip):
    if RATE_LIMIT_MAX <= 0:
        return True
    now = time.time()
    cutoff = now - RATE_LIMIT_WINDOW
    with _rate_lock:
        _rate_global[:] = [t for t in _rate_global if t > cutoff]
        if RATE_LIMIT_GLOBAL_MAX > 0 and len(_rate_global) >= RATE_LIMIT_GLOBAL_MAX:
            return False
        hits = _rate_hits.get(ip)
        if hits is None:
            if len(_rate_hits) >= RATE_LIMIT_MAX_KEYS:
                _rate_hits.pop(next(iter(_rate_hits)), None)
            hits = []
            _rate_hits[ip] = hits
        hits[:] = [t for t in hits if t > cutoff]
        if len(hits) >= RATE_LIMIT_MAX:
            return False
        hits.append(now)
        _rate_global.append(now)
        return True


def _bump_metric(name, n=1):
    with _lock:
        _metrics[name] = _metrics.get(name, 0) + n


# Explicit static allowlist: unlike SimpleHTTPRequestHandler this never serves
# .git/, serve.py, journals, or anything else in the repository.
STATIC = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/index.html': ('index.html', 'text/html; charset=utf-8'),
    '/game.html': ('index.html', 'text/html; charset=utf-8'),
    '/midnight-run.html': ('index.html', 'text/html; charset=utf-8'),
    '/landing.html': ('landing.html', 'text/html; charset=utf-8'),
    '/README.md': ('README.md', 'text/markdown; charset=utf-8'),
    '/CHANGELOG.md': ('CHANGELOG.md', 'text/markdown; charset=utf-8'),
    '/docs/screenshot.jpg': ('docs/screenshot.jpg', 'image/jpeg'),
}


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = 'MIDNIGHTRUN'
    timeout = SOCKET_TIMEOUT

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy',
                         "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
                         "img-src 'self' data: blob:; connect-src 'self' http: https:; object-src 'none'; frame-ancestors 'none'")
        super().end_headers()

    def log_message(self, fmt, *a):
        pass

    # ---- helpers ----
    def _json(self, obj, code=200):
        _bump_metric('requests')
        if LOGGING and self.command in ('GET', 'POST'):
            path = urllib.parse.urlparse(self.path).path
            if path.startswith('/api/') or path == '/leaderboard.json':
                print(f'MIDNIGHT RUN {self.command} {path} {code}', flush=True)
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.end_headers()
        self.wfile.write(body)

    def _serve_static(self, rel, ctype):
        try:
            data = (ROOT / rel).read_bytes()
        except OSError:
            return self.send_error(404)
        gz = ctype.startswith('text/html') and 'gzip' in (self.headers.get('Accept-Encoding') or '')
        if gz:
            data = gzip.compress(data, 6)
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        if gz:
            self.send_header('Content-Encoding', 'gzip')
            self.send_header('Vary', 'Accept-Encoding')
        self.end_headers()
        self.wfile.write(data)

    def _board_doc(self):
        try:
            entries, _rev, updated = load_board()
        except Exception:
            entries, updated = [], 0
        return {'endpoint': tunnel_endpoint(), 'updated': updated, 'entries': entries}

    # ---- routes ----
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path in ('/leaderboard.json', '/api/leaderboard'):
            return self._json(self._board_doc())
        if path == '/api/health':
            with _lock:
                b = _board
                pending = bool(_pending)
                loaded = bool(b and b.get('store_loaded'))
                data = {'ok': loaded and not pending, 'doc': DOC, 'store': STORE,
                        'entries': len(b['entries']) if b else 0,
                        'store_loaded': loaded,
                        'revision': b['revision'] if b else 0,
                        'pending': pending, 'metrics': dict(_metrics)}
            return self._json(data, 200 if data['ok'] else 503)
        if path in STATIC:
            rel, ctype = STATIC[path]
            return self._serve_static(rel, ctype)
        return self.send_error(404)

    def do_HEAD(self):
        path = urllib.parse.urlparse(self.path).path
        if path in STATIC:
            rel, ctype = STATIC[path]
            try:
                size = (ROOT / rel).stat().st_size
            except OSError:
                return self.send_error(404)
            self.send_response(200)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(size))
            self.end_headers()
            return
        if path in ('/leaderboard.json', '/api/leaderboard', '/api/health'):
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        return self.send_error(404)

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path != '/api/leaderboard':
            return self.send_error(404)
        _bump_metric('posts')
        ip = _client_ip(self.client_address[0] if self.client_address else '', self.headers)
        if not _rate_allowed(ip):
            _bump_metric('rate_limited')
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': 'rate limited'}, 429)
        try:
            n = int(self.headers.get('Content-Length', ''))
        except (TypeError, ValueError):
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': 'bad length'}, 400)
        if n <= 0 or n > MAX_BODY:
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': 'bad length'}, 413 if n > MAX_BODY else 400)
        try:
            data = json.loads(self.rfile.read(n))
        except Exception:
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': 'bad json'}, 400)
        entry, err, code = sanitise_submission(data)
        if err:
            _bump_metric('rejected')
            return self._json({'ok': False, 'error': err}, code)
        try:
            entries, now, duplicate = add_entry(entry)
        except OSError as exc:
            _bump_metric('rejected')
            _log_err('post not durable: %s' % exc)
            return self._json({'ok': False, 'error': 'storage unavailable'}, 503)
        if duplicate:
            _bump_metric('duplicates')
            return self._json({'ok': True, 'entries': entries, 'updated': now, 'duplicate': True})
        # the archon write and the git publish are slow: do them in the background
        _persist_worker()
        return self._json({'ok': True, 'entries': entries, 'updated': now})


class BoundedThreadingTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, server_address, handler, max_connections=None):
        self._sem = threading.BoundedSemaphore(max_connections or MAX_CONNECTIONS)
        super().__init__(server_address, handler)

    def process_request(self, request, client_address):
        if not self._sem.acquire(blocking=False):
            try:
                request.sendall(b'HTTP/1.0 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
            except OSError:
                pass
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self._sem.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._sem.release()


def main():
    os.chdir(ROOT)
    port = int(os.environ.get('PORT', '8090'))
    _start_retry_worker()
    # Load the store and replay the journal in the background (store first!).
    threading.Thread(target=_startup_sync, daemon=True).start()
    socketserver.TCPServer.allow_reuse_address = True
    with BoundedThreadingTCPServer(('0.0.0.0', port), Handler) as httpd:
        httpd.daemon_threads = True
        print(f'MIDNIGHT RUN serving {ROOT} on http://0.0.0.0:{port}', flush=True)
        httpd.serve_forever()


if __name__ == '__main__':
    main()
