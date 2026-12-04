"""Verify state() exposes python-shogi legal_moves without side effects."""
import http.client
import json
import sys
import threading
import unittest
from pathlib import Path

import shogi

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
import server


class ScreenPreviewStateTests(unittest.TestCase):
    def setUp(self):
        server.board = shogi.Board()
        server.ai_side = shogi.WHITE
        server.pending = None
        server.engine_error = None
        server.baseline = None
        server.sim_job = {'status': 'idle'}
        server.robot_job = {'status': 'idle'}
        server.auto = {'status': 'idle'}
        server.teach_session = None
        server.game_revision = 0
        self.httpd = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join()

    def post_state(self):
        host = f'127.0.0.1:{self.httpd.server_port}'
        conn = http.client.HTTPConnection('127.0.0.1', self.httpd.server_port, timeout=10)
        conn.request(
            'POST',
            '/api',
            json.dumps({'action': 'state'}),
            {'Host': host, 'Origin': 'http://' + host, 'X-Token': server.TOKEN, 'Content-Type': 'application/json'},
        )
        response = conn.getresponse()
        data = json.loads(response.read())
        conn.close()
        return response.status, data

    def test_initial_state_legal_moves_match_python_shogi(self):
        expected_board = shogi.Board()
        expected_moves = [m.usi() for m in expected_board.legal_moves]

        status, data = self.post_state()
        self.assertEqual(status, 200)
        self.assertEqual(data['sfen'], expected_board.sfen())
        self.assertEqual(data['turn'], '先手')
        self.assertEqual(data['legal_count'], len(expected_moves))
        self.assertEqual(data['legal_moves'], expected_moves)
        self.assertEqual(set(data['legal_moves']), set(expected_moves))
        self.assertIn('7g7f', data['legal_moves'])

    def test_state_enumerates_legal_moves_once_including_drops_and_promotions(self):
        # Reachable legal position where every move is checked against board.legal_moves before pushing,
        # 8h bishop has optional promotion pairs (8h2b/8h2b+, 8h3c/8h3c+), and P*5f / P*5e drops are legal.
        real_board = shogi.Board()
        for usi in ['7g7f', '3c3d', '5g5f', '4a3b', '5f5e', '5c5d', '5e5d', '1c1d', '5d5c+', '9c9d']:
            move = shogi.Move.from_usi(usi)
            self.assertIn(move, real_board.legal_moves)
            real_board.push(move)
        sfen = real_board.sfen()
        expected = [m.usi() for m in real_board.legal_moves]

        class SinglePassMoves:
            def __init__(self, moves):
                self._moves = moves
                self.calls = 0

            def __iter__(self):
                self.calls += 1
                return iter(self._moves)

        counter = SinglePassMoves([shogi.Move.from_usi(u) for u in expected])

        class BoardProxy:
            def __getattr__(self, name):
                if name == 'legal_moves':
                    return counter
                return getattr(real_board, name)

        server.board = BoardProxy()
        try:
            data = server.state()
        finally:
            server.board = real_board

        self.assertEqual(counter.calls, 1)
        self.assertEqual(data['sfen'], sfen)
        self.assertEqual(data['turn'], '先手')
        self.assertEqual(data['legal_count'], len(expected))
        self.assertEqual(data['legal_moves'], expected)
        self.assertEqual(set(data['legal_moves']), set(expected))
        self.assertIn('8h2b', data['legal_moves'])
        self.assertIn('8h2b+', data['legal_moves'])
        self.assertIn('8h3c', data['legal_moves'])
        self.assertIn('8h3c+', data['legal_moves'])
        self.assertIn('P*5f', data['legal_moves'])
        self.assertIn('P*5e', data['legal_moves'])

        status, http_data = self.post_state()
        self.assertEqual(status, 200)
        self.assertEqual(http_data['legal_moves'], expected)
        self.assertEqual(http_data['legal_count'], len(expected))
        self.assertEqual(server.board.sfen(), sfen)


if __name__ == '__main__':
    unittest.main()
