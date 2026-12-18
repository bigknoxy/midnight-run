#!/usr/bin/env python3
"""Fast unit tests for the pure/injectable parts of serve.py.

No Archon or network access is needed: store reads/writes are stubbed.
"""
import importlib.util
import json
import os
import pathlib
import tempfile
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
_TMP = tempfile.TemporaryDirectory(prefix='mr-serve-test-')
os.environ['LEADERBOARD_DOC'] = 'leaderboard-test'
os.environ['LEADERBOARD_WAL'] = str(pathlib.Path(_TMP.name) / 'test.wal.jsonl')
os.environ['LEADERBOARD_LOG'] = '0'
_spec = importlib.util.spec_from_file_location('mr_serve_under_test', str(ROOT / 'serve.py'))
serve = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(serve)
import datetime
_TODAY = datetime.datetime.now(datetime.timezone.utc).date().isoformat()


class StoreStub:
    returncode = 0


class ServeUnitTests(unittest.TestCase):
    def setUp(self):
        fd, wal_path = tempfile.mkstemp(prefix='mr-wal-', suffix='.jsonl')
        os.close(fd)
        self.wal = pathlib.Path(wal_path)
        self.wal.write_text('')
        self._orig_wal = serve.WAL
        serve.WAL = self.wal
        serve._board = None
        serve._board_seq = 0
        serve._pending = False
        serve._seen_sids.clear()
        serve._metrics = {'requests': 0, 'posts': 0, 'rejected': 0, 'rate_limited': 0, 'duplicates': 0}
        self._orig = (serve._read_store, serve._archon, serve.write_mirror, serve._commit_worker)
        serve.write_mirror = lambda entries, updated: None
        serve._commit_worker = lambda: None

    def tearDown(self):
        serve.WAL = self._orig_wal
        serve._read_store, serve._archon, serve.write_mirror, serve._commit_worker = self._orig
        try:
            self.wal.unlink()
        except OSError:
            pass

    def test_merge_entries_dedups_sorts_trims_and_tolerates_bad_scores(self):
        a = [{'name': 'A', 'score': 100, 'ts': 1}, {'name': 'B', 'score': 'bad', 'ts': 2}]
        b = [{'name': 'A', 'score': 100, 'ts': 5}, {'name': 'C', 'score': 50, 'ts': 3}]
        out = serve._merge_entries(a, b)
        self.assertEqual([e['name'] for e in out[:2]], ['A', 'C'])
        self.assertEqual(out[0]['ts'], 5)
        self.assertEqual(len(serve._merge_entries([{'name': str(i), 'score': i} for i in range(80)])), 50)

    def test_trim_wal_removes_only_snapshotted_lines(self):
        snap_entries = [{'name': 'A', 'score': 100, 'ts': 10}, {'name': 'LOW', 'score': 1, 'ts': 11}]
        new_entry = {'name': 'A', 'score': 100, 'ts': 20}
        self.wal.write_text('\n'.join(json.dumps(e) for e in snap_entries + [new_entry]) + '\n')
        serve._trim_wal(snap_entries)
        left = serve._read_wal()
        self.assertEqual(left, [new_entry])

    def test_save_board_merges_store_and_refreshes_in_memory_board(self):
        stored = [{'name': 'OLD', 'score': 1000, 'ts': 1}]
        serve._read_store = lambda: (list(stored), 4, 111, True)
        serve._archon = lambda *a, **k: StoreStub()
        serve._board = {'entries': [{'name': 'NEW', 'score': 500, 'ts': 2}],
                        'revision': 0, 'updated': 2, 'store_loaded': False}
        self.assertTrue(serve.save_board())
        names = {e['name'] for e in serve._board['entries']}
        self.assertEqual(names, {'OLD', 'NEW'})
        self.assertTrue(serve._board['store_loaded'])
        self.assertEqual(serve._board['revision'], 5)

    def test_save_board_merges_after_transient_read_failure(self):
        calls = {'n': 0}
        stored = [{'name': 'STORED', 'score': 900, 'ts': 1}]

        def read_store():
            calls['n'] += 1
            if calls['n'] == 1:
                return [], 0, 0, False   # transient failure at startup
            return list(stored), 2, 0, True

        serve._read_store = read_store
        serve._archon = lambda *a, **k: StoreStub()
        serve.load_board()
        self.assertFalse(serve._board['store_loaded'])
        serve.add_entry({'name': 'LOCAL', 'score': 100, 'ts': 2})
        self.assertTrue(serve.save_board())
        self.assertEqual({e['name'] for e in serve._board['entries']}, {'STORED', 'LOCAL'})
        self.assertTrue(serve._board['store_loaded'])

    def test_sanitise_submission_fields_and_bounds(self):
        e, err, code = serve.sanitise_submission(
            {'name': '  bob!@# ', 'score': 55, 'dist': 12, 'city': 'NEO', 'skin': 'evil',
             'daily': _TODAY, 'submission_id': 'abc_123!'})
        self.assertIsNone(err)
        self.assertEqual(e['name'], 'BOB')
        self.assertEqual(e['city'], 'neo')
        self.assertEqual(e['skin'], '')
        self.assertEqual(e['daily'], _TODAY)
        self.assertEqual(e['submission_id'], 'abc_123')
        e2, err2, _ = serve.sanitise_submission({'name': None, 'score': 10})
        self.assertIsNone(err2)
        self.assertEqual(e2['name'], 'ANON')
        self.assertNotIn('daily', e2)
        for bad in ({'score': True}, {'score': -5}, {'score': 999999999, 'dist': 1},
                    {'score': 10, 'dist': 99999999}, {'score': 50000, 'dist': 10}):
            _, err3, code3 = serve.sanitise_submission(bad)
            self.assertIsNotNone(err3, bad)
            self.assertEqual(code3, 400)

    def test_rate_limiter_window_and_reset(self):
        old_max, old_win = serve.RATE_LIMIT_MAX, serve.RATE_LIMIT_WINDOW
        try:
            serve._rate_hits.clear()
            serve.RATE_LIMIT_MAX, serve.RATE_LIMIT_WINDOW = 2, 0.05
            self.assertTrue(serve._rate_allowed('1.2.3.4'))
            self.assertTrue(serve._rate_allowed('1.2.3.4'))
            self.assertFalse(serve._rate_allowed('1.2.3.4'))
            self.assertTrue(serve._rate_allowed('5.6.7.8'))
            time.sleep(0.06)
            self.assertTrue(serve._rate_allowed('1.2.3.4'))
        finally:
            serve.RATE_LIMIT_MAX, serve.RATE_LIMIT_WINDOW = old_max, old_win
            serve._rate_hits.clear()

    def test_client_ip_trusted_proxy_and_ipv6_bucketing(self):
        self.assertEqual(serve._client_ip('198.51.100.9', {'CF-Connecting-IP': '1.2.3.4'}), '198.51.100.9')
        self.assertEqual(serve._client_ip('127.0.0.1', {'CF-Connecting-IP': '1.2.3.4'}), '1.2.3.4')
        self.assertEqual(serve._client_ip('::1', {'CF-Connecting-IP': '2001:db8:abcd:12::1'}), '2001:db8:abcd:12::/64')
        self.assertEqual(serve._client_ip('2001:db8:abcd:12::1', {}), '2001:db8:abcd:12::/64')
        self.assertEqual(len(serve._client_ip('127.0.0.1', {'CF-Connecting-IP': 'y' * 200})), 64)

    def test_rate_limit_state_is_bounded_and_global_cap_works(self):
        old = (serve.RATE_LIMIT_MAX, serve.RATE_LIMIT_WINDOW, serve.RATE_LIMIT_MAX_KEYS,
               serve.RATE_LIMIT_GLOBAL_MAX, dict(serve._rate_hits), list(serve._rate_global))
        try:
            serve._rate_hits.clear(); serve._rate_global.clear()
            serve.RATE_LIMIT_MAX, serve.RATE_LIMIT_WINDOW = 10, 60
            serve.RATE_LIMIT_MAX_KEYS, serve.RATE_LIMIT_GLOBAL_MAX = 3, 100
            for i in range(10):
                self.assertTrue(serve._rate_allowed(f'10.0.0.{i}'))
            self.assertLessEqual(len(serve._rate_hits), 3)
            serve.RATE_LIMIT_GLOBAL_MAX = 2
            serve._rate_global.clear(); serve._rate_hits.clear()
            self.assertTrue(serve._rate_allowed('a'))
            self.assertTrue(serve._rate_allowed('b'))
            self.assertFalse(serve._rate_allowed('c'))
        finally:
            (serve.RATE_LIMIT_MAX, serve.RATE_LIMIT_WINDOW, serve.RATE_LIMIT_MAX_KEYS,
             serve.RATE_LIMIT_GLOBAL_MAX, serve._rate_hits, serve._rate_global) = old
            serve._rate_hits.clear(); serve._rate_hits.update(old[4])
            serve._rate_global[:] = old[5]

    def test_archon_read_failure_sets_cooldown_and_skips_retries(self):
        class Fail:
            returncode = 1
        old = (serve._archon, serve._store_fail_until, serve.STORE_FAIL_COOLDOWN)
        calls = {'n': 0}
        def fake_archon(*a, **k):
            calls['n'] += 1
            return Fail()
        try:
            serve._archon = fake_archon
            serve._store_fail_until = 0.0
            serve.STORE_FAIL_COOLDOWN = 30
            self.assertFalse(serve._read_store()[3])
            self.assertFalse(serve._read_store()[3])
            self.assertEqual(calls['n'], 1, 'cooldown should skip the second Archon read')
        finally:
            serve._archon, serve._store_fail_until, serve.STORE_FAIL_COOLDOWN = old

    def test_handler_timeout_and_bounded_server_configured(self):
        self.assertGreater(serve.SOCKET_TIMEOUT, 0)
        self.assertEqual(serve.Handler.timeout, serve.SOCKET_TIMEOUT)
        self.assertTrue(hasattr(serve, 'BoundedThreadingTCPServer'))

    def test_persist_loop_clears_event_before_each_overlapping_save(self):
        import threading
        event = threading.Event()
        seen = []

        class StopLoop(Exception):
            pass

        def save_fn():
            seen.append(event.is_set())
            if len(seen) == 1:
                event.set()          # a second POST arrives while the save runs
            else:
                raise StopLoop()

        event.set()
        with self.assertRaises(StopLoop):
            serve._drain_persist_events(save_fn, event)
        self.assertEqual(len(seen), 2)
        self.assertFalse(seen[0], 'event should be cleared before the first save')
        self.assertFalse(seen[1], 'overlapping request must be cleared before the next save')

    def test_daily_date_validation_rejects_future_and_impossible(self):
        today = datetime.datetime.now(datetime.timezone.utc).date()
        for bad in ((today + datetime.timedelta(days=1)).isoformat(), '2099-99-99', 'not-a-date'):
            e, err, _ = serve.sanitise_submission({'name': 'D', 'score': 1, 'dist': 1, 'daily': bad})
            self.assertIsNone(err)
            self.assertEqual(e.get('daily', ''), '', bad)
        e, err, _ = serve.sanitise_submission({'name': 'D', 'score': 1, 'dist': 1, 'daily': (today - datetime.timedelta(days=1)).isoformat()})
        self.assertIsNone(err)
        self.assertNotEqual(e.get('daily', ''), '')

    def test_merge_retains_daily_entries_beyond_global_top_50(self):
        today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
        entries = [{'name': f'G{i}', 'score': 1000 + i, 'dist': 100, 'ts': i} for i in range(60)]
        entries.append({'name': 'DAILY1', 'score': 50, 'dist': 50, 'daily': today, 'ts': 99})
        entries.append({'name': 'DAILY2', 'score': 40, 'dist': 40, 'daily': today, 'ts': 100})
        out = serve._merge_entries(entries)
        names = {e['name'] for e in out}
        self.assertIn('DAILY1', names)
        self.assertIn('DAILY2', names)
        self.assertEqual(len([e for e in out if e['name'].startswith('G')]), 50)

    def test_same_submission_id_dedups_even_with_different_score(self):
        out = serve._merge_entries(
            [{'name': 'A', 'score': 10, 'submission_id': 'sid1', 'ts': 1}],
            [{'name': 'A', 'score': 99, 'submission_id': 'sid1', 'ts': 2}])
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]['score'], 99)

    def test_http_routes_with_memory_store(self):
        import http.client, threading
        old_store, old_doc, old_wal = serve.STORE, serve.DOC, serve.WAL
        old_limits = (serve.RATE_LIMIT_MAX, serve.RATE_LIMIT_WINDOW)
        try:
            serve.STORE = 'memory'
            serve._mem_store.update({'revision': 0, 'value': {'entries': [], 'updated': 0}})
            serve._board = None
            serve._seen_sids.clear()
            fd, wp = tempfile.mkstemp(prefix='mr-http-wal-', suffix='.jsonl'); os.close(fd)
            serve.WAL = pathlib.Path(wp); serve.WAL.write_text('')
            serve.RATE_LIMIT_MAX = 2; serve.RATE_LIMIT_WINDOW = 60
            serve._rate_hits.clear(); serve._rate_global.clear()
            srv = serve.BoundedThreadingTCPServer(('127.0.0.1', 0), serve.Handler, max_connections=16)
            port = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            host = ('127.0.0.1', port)
            def req(method, path, body=None, headers=None):
                c = http.client.HTTPConnection(*host, timeout=5)
                c.request(method, path, body=body, headers=headers or {})
                r = c.getresponse(); data = r.read(); hdr = dict(r.getheaders()); c.close()
                return r.status, data, hdr
            try:
                st, body, hdr = req('GET', '/leaderboard.json')
                self.assertEqual(st, 200); self.assertEqual(hdr.get('Access-Control-Allow-Origin'), '*')
                self.assertEqual(req('OPTIONS', '/api/leaderboard')[0], 204)
                self.assertEqual(req('GET', '/index.html')[0], 200)
                self.assertEqual(req('HEAD', '/index.html')[0], 200)
                self.assertEqual(req('GET', '/serve.py')[0], 404)
                self.assertEqual(req('GET', '/.git/HEAD')[0], 404)
                self.assertEqual(req('GET', '/HANDOFF.md')[0], 404)
                self.assertEqual(hdr.get('X-Content-Type-Options'), 'nosniff')
                self.assertEqual(hdr.get('X-Frame-Options'), 'DENY')
                self.assertIn('Content-Security-Policy', hdr)
                hst, hbody, _ = req('GET', '/api/health')
                self.assertEqual(hst, 200)
                hj = json.loads(hbody); self.assertTrue(hj['ok']); self.assertIn('metrics', hj)
                self.assertEqual(req('POST', '/api/leaderboard', 'not json', {'Content-Type': 'application/json'})[0], 400)
                self.assertEqual(req('POST', '/api/leaderboard', json.dumps({'name': 'H', 'score': 1, 'dist': 1}),
                                     {'Content-Type': 'application/json'})[0], 200)
                self.assertEqual(req('POST', '/api/leaderboard', json.dumps({'name': 'H2', 'score': 2, 'dist': 2}),
                                     {'Content-Type': 'application/json'})[0], 429)
                serve.RATE_LIMIT_MAX = 100
                self.assertEqual(req('POST', '/api/leaderboard', 'x' * 5000, {'Content-Type': 'application/json'})[0], 413)
            finally:
                srv.shutdown(); srv.server_close()
                try: os.unlink(wp)
                except OSError: pass
        finally:
            serve.STORE, serve.DOC, serve.WAL = old_store, old_doc, old_wal
            serve.RATE_LIMIT_MAX, serve.RATE_LIMIT_WINDOW = old_limits

    def test_file_store_survives_reload(self):
        old_store, old_file = serve.STORE, serve.STORE_FILE
        fd, fp = tempfile.mkstemp(prefix='mr-store-', suffix='.json'); os.close(fd); os.unlink(fp)
        try:
            serve.STORE = 'file'; serve.STORE_FILE = pathlib.Path(fp)
            self.assertEqual(serve._store_get()['revision'], 0)
            self.assertEqual(serve._store_put(0, {'entries': [{'name': 'A', 'score': 1}], 'updated': 1}).returncode, 0)
            self.assertEqual(serve._store_put(0, {'entries': [], 'updated': 2}).returncode, 1)
            j = serve._store_get()
            self.assertEqual(j['revision'], 1)
            self.assertEqual(j['value']['entries'][0]['name'], 'A')
        finally:
            serve.STORE, serve.STORE_FILE = old_store, old_file
            try: os.unlink(fp)
            except OSError: pass

    def test_static_allowlist_has_no_repo_internals(self):
        for name in serve.STATIC:
            self.assertNotIn('.git', name)
            self.assertNotIn('serve.py', name)
            self.assertNotIn('wal', name)


if __name__ == '__main__':
    unittest.main(verbosity=1)
