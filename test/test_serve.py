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


class StoreStub:
    returncode = 0


class ServeUnitTests(unittest.TestCase):
    def setUp(self):
        self.wal = pathlib.Path(tempfile.mkstemp(prefix='mr-wal-', suffix='.jsonl')[1])
        self.wal.write_text('')
        self._orig_wal = serve.WAL
        serve.WAL = self.wal
        serve._board = None
        serve._board_seq = 0
        serve._pending = False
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
             'daily': '2026-12-17', 'submission_id': 'abc_123!'})
        self.assertIsNone(err)
        self.assertEqual(e['name'], 'BOB')
        self.assertEqual(e['city'], 'neo')
        self.assertEqual(e['skin'], '')
        self.assertEqual(e['daily'], '2026-12-17')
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

    def test_static_allowlist_has_no_repo_internals(self):
        for name in serve.STATIC:
            self.assertNotIn('.git', name)
            self.assertNotIn('serve.py', name)
            self.assertNotIn('wal', name)


if __name__ == '__main__':
    unittest.main(verbosity=1)
