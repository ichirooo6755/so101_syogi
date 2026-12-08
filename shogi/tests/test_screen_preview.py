"""Exercise the preview and screen game through the existing HTTP API."""
import http.client
import json
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import shogi

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
import server


PROMO_DROP_MOVES = ['7g7f', '3c3d', '5g5f', '4a3b', '5f5e', '5c5d', '5e5d', '1c1d', '5d5c+', '9c9d']


class ScreenPreviewStateTests(unittest.TestCase):
    def setUp(self):
        state = patch.multiple(server, board=shogi.Board(), ai_side=shogi.WHITE, game_mode='physical',
                               pending=None, engine_error=None, baseline=None, game_revision=0,
                               reset_id=None, screen_retry_ids=set(),
                               sim_job={'status': 'idle'}, robot_job={'status': 'idle'}, auto={'status': 'idle'},
                               auto_stop=threading.Event(), auto_thread=None, auto_camera=None, teach_session=None)
        state.start()
        self.addCleanup(state.stop)
        self.addCleanup(server.set_pose, **{key: server.board_pose()[key] for key in ('x', 'y', 'yaw')})
        self.httpd = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        server.auto_stop.set()
        if server.auto_thread:
            server.auto_thread.join(5)
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join()

    def post(self, action, **fields):
        host = f'127.0.0.1:{self.httpd.server_port}'
        conn = http.client.HTTPConnection('127.0.0.1', self.httpd.server_port, timeout=10)
        conn.request(
            'POST',
            '/api',
            json.dumps({'action': action, **fields}),
            {'Host': host, 'Origin': 'http://' + host, 'X-Token': server.TOKEN, 'Content-Type': 'application/json'},
        )
        response = conn.getresponse()
        data = json.loads(response.read())
        conn.close()
        return response.status, data

    def post_state(self):
        status, data = self.post('state')
        self.assertEqual(status, 200)
        return data

    def played_board(self, history, board=None):
        if board is None:
            board = shogi.Board()
        for usi in history:
            move = shogi.Move.from_usi(usi)
            self.assertIn(move, board.legal_moves)
            board.push(move)
        return board

    def assert_position(self, data, board, history, revision):
        self.assertEqual(data['mode'], 'screen')
        self.assertEqual(data['sfen'], board.sfen())
        self.assertEqual(data['board'], board.sfen().split()[0])
        self.assertEqual(data['history'], history)
        self.assertEqual(data['revision'], revision)
        self.assertEqual(data['turn'], '先手' if board.turn == shogi.BLACK else '後手')
        self.assertEqual(data['ai_turn'], data['turn'] == data['ai_side'])
        self.assertEqual(data['game_over'], board.is_game_over())
        self.assertIsNone(data['pending'])

    def assert_rejected(self, action, **fields):
        old = self.post_state()
        status, result = self.post(action, **fields)
        self.assertEqual(status, 400)
        self.assertTrue(result['error'])
        self.assertEqual(self.post_state(), old)

    def test_initial_state_legal_moves_match_python_shogi(self):
        expected_board = shogi.Board()
        expected_moves = [m.usi() for m in expected_board.legal_moves]

        data = self.post_state()
        self.assertEqual(data['mode'], 'physical')
        self.assertEqual(data['revision'], 0)
        self.assertEqual(data['history'], [])
        self.assertEqual(data['sfen'], expected_board.sfen())
        self.assertEqual(data['turn'], '先手')
        self.assertEqual(data['legal_count'], len(expected_moves))
        self.assertEqual(data['legal_moves'], expected_moves)
        self.assertEqual(set(data['legal_moves']), set(expected_moves))
        self.assertIn('7g7f', data['legal_moves'])

    def test_state_enumerates_legal_moves_once_including_drops_and_promotions(self):
        # Reachable legal position where every move is checked against board.legal_moves before pushing,
        # 8h bishop has optional promotion pairs (8h2b/8h2b+, 8h3c/8h3c+), and P*5f / P*5e drops are legal.
        real_board = self.played_board(PROMO_DROP_MOVES)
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

        http_data = self.post_state()
        self.assertEqual(http_data['legal_moves'], expected)
        self.assertEqual(http_data['legal_count'], len(expected))
        self.assertEqual(server.board.sfen(), sfen)

    def test_screen_move_passes_updated_board_and_commits_one_legal_reply(self):
        after_human = self.played_board(['7g7f'])
        history = ['7g7f', '3c3d']
        expected = self.played_board(history)
        status, initial = self.post('reset', mode='screen', ai_side='white')
        self.assertEqual(status, 200)
        revision = initial['revision']
        self.assert_position(initial, shogi.Board(), [], revision)
        self.assertFalse(initial['ai_turn'])

        def respond():
            self.assertEqual(server.board.sfen(), after_human.sfen())
            self.assertEqual(server.board.turn, shogi.WHITE)
            return '3c3d'

        payload = {'mode': 'screen', 'usi': '7g7f', 'expected_revision': revision}
        with patch.object(server, 'engine_move', side_effect=respond) as engine, \
             patch.object(server, 'build_plan') as build, patch.object(server, '_camera_frame') as camera, \
             patch.object(server, 'Arm') as arm:
            status, result = self.post('move', **payload)
            self.assertEqual(status, 200)
            self.assert_position(result, expected, history, revision + 2)
            self.assertFalse(result['ai_turn'])
            self.assertIsNone(result['engine_error'])
            self.assertEqual(self.post_state(), result)
            self.assert_rejected('move', **payload)
            engine.assert_called_once_with()
            build.assert_not_called()
            camera.assert_not_called()
            arm.assert_not_called()

    def test_screen_reset_with_ai_first_and_human_terminal_move(self):
        with patch.object(server, 'engine_move', return_value='7g7f') as engine:
            status, result = self.post('reset', mode='screen', ai_side='black')
            self.assertEqual(status, 200)
            self.assert_position(result, self.played_board(['7g7f']), ['7g7f'], 2)
            self.assertFalse(result['ai_turn'])
            self.assertEqual(self.post_state(), result)
            engine.assert_called_once_with()

        sfen = '4k4/9/4G4/4R4/9/9/9/9/4K4 b - 1'
        server.board = shogi.Board(sfen)
        server.ai_side = shogi.WHITE
        expected = self.played_board(['5c5b'], shogi.Board(sfen))
        self.assertTrue(expected.is_checkmate())
        with patch.object(server, 'engine_move') as engine:
            status, result = self.post('move', mode='screen', usi='5c5b', expected_revision=2)
            self.assertEqual(status, 200)
            self.assert_position(result, expected, ['5c5b'], 3)
            self.assertTrue(result['game_over'])
            self.assert_rejected('move', mode='screen', usi='5a4a', expected_revision=3)
            self.assert_rejected('suggest', mode='screen', expected_revision=3)
            engine.assert_not_called()

    def test_rejects_stale_or_unsupported_moves_before_engine(self):
        _, initial = self.post('reset', mode='screen')
        revision = initial['revision']
        with patch.object(server, 'engine_move') as engine:
            for usi in ('7g7e', '3c3d', 'P*5f', '7g7f+', '8h2b++', '7G7F', ' 7g7f', '', 1234, None):
                with self.subTest(usi=usi):
                    self.assert_rejected('move', mode='screen', usi=usi, expected_revision=revision)
            for invalid in ({}, {'expected_revision': revision}, {'mode': 'physical', 'expected_revision': revision},
                            {'mode': 'screen'}, {'mode': 'screen', 'expected_revision': revision - 1},
                            {'mode': 'screen', 'expected_revision': True}, {'mode': 'screen', 'expected_revision': float(revision)}):
                with self.subTest(fields=invalid):
                    self.assert_rejected('move', usi='7g7f', **invalid)
            self.assert_rejected('suggest', mode='screen', expected_revision=revision)
            self.assert_rejected('reset', mode='unknown', ai_side='black')

            server.board = self.played_board(PROMO_DROP_MOVES)
            data = self.post_state()
            self.assertTrue({'8h2b', '8h2b+', 'P*5f'}.issubset(data['legal_moves']))

            server.board = shogi.Board('4k4/8P/9/9/9/9/9/9/4K4 b - 1')
            data = self.post_state()
            self.assertIn('1b1a+', data['legal_moves'])
            self.assertNotIn('1b1a', data['legal_moves'])
            self.assert_rejected('move', mode='screen', usi='1b1a', expected_revision=revision)

            server.board = shogi.Board('4k4/9/9/9/9/9/9/8p/4K4 w - 1')
            server.ai_side = shogi.BLACK
            data = self.post_state()
            self.assertIn('1h1i+', data['legal_moves'])
            self.assertNotIn('1h1i', data['legal_moves'])
            self.assert_rejected('move', mode='screen', usi='1h1i', expected_revision=revision)
            engine.assert_not_called()

    def test_screen_drop_consumes_pawn_and_commits_one_legal_reply(self):
        _, initial = self.post('reset', mode='screen')
        revision = initial['revision']
        server.board = self.played_board(PROMO_DROP_MOVES)
        self.assertEqual(server.board.pieces_in_hand[shogi.BLACK][shogi.PAWN], 1)
        after_drop = self.played_board(PROMO_DROP_MOVES + ['P*5f'])
        history = PROMO_DROP_MOVES + ['P*5f', '3d3e']
        expected = self.played_board(history)

        def respond():
            # This test substitutes the engine's reply after checking the actual board.
            self.assertEqual(server.board.sfen(), after_drop.sfen())
            self.assertEqual(server.board.pieces_in_hand[shogi.BLACK][shogi.PAWN], 0)
            self.assertEqual(server.board.piece_at(shogi.SQUARE_NAMES.index('5f')), shogi.Piece(shogi.PAWN, shogi.BLACK))
            return '3d3e'

        payload = {'mode': 'screen', 'usi': 'P*5f', 'expected_revision': revision}
        with patch.object(server, 'engine_move', side_effect=respond) as engine:
            status, result = self.post('move', **payload)
            self.assertEqual(status, 200)
            self.assert_position(result, expected, history, revision + 2)
            self.assertFalse(result['ai_turn'])
            self.assertIsNone(result['engine_error'])
            self.assertEqual(self.post_state(), result)
            self.assert_rejected('move', **payload)
            engine.assert_called_once_with()

    def test_rejects_illegal_and_stale_drops_without_changing_state(self):
        _, initial = self.post('reset', mode='screen')
        revision = initial['revision']
        server.board = self.played_board(PROMO_DROP_MOVES)
        sfen = server.board.sfen()
        status, before = self.post('state')
        self.assertEqual(status, 200)
        self.assertIn('P*5f', before['legal_moves'])
        with patch.object(server, 'engine_move') as engine:
            # Two pawns on file 7, an occupied 5c, a piece not in hand, and lowercase USI.
            for usi in ('P*7e', 'P*5c', 'L*5f', 'p*5f'):
                with self.subTest(usi=usi):
                    self.assert_rejected('move', mode='screen', usi=usi, expected_revision=revision)
            self.assert_rejected('move', mode='screen', usi='P*5f', expected_revision=revision - 1)
            for hand in ('p', '-'):
                with self.subTest(hand=hand):
                    position, turn, _, number = sfen.split()
                    server.board = shogi.Board(f'{position} {turn} {hand} {number}')
                    self.assert_rejected('move', mode='screen', usi='P*5f', expected_revision=revision)
            engine.assert_not_called()

    def _prepare_bishop_promotion_game(self):
        _, initial = self.post('reset', mode='screen', ai_side='white')
        with patch.object(server, 'engine_move', return_value='3c3d'):
            status, opened = self.post('move', mode='screen', usi='7g7f', expected_revision=initial['revision'])
        self.assertEqual(status, 200)
        self.assertEqual(opened['history'], ['7g7f', '3c3d'])
        return opened

    def test_screen_optional_promotion_and_non_promotion_accept_explicit_usi(self):
        cases = [
            ('8h2b+', 'lnsgkgsnl/1r5+B1/p1pppp1pp/1p4p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b B 5'),
            ('8h2b', 'lnsgkgsnl/1r5B1/p1pppp1pp/1p4p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b B 5'),
        ]
        for chosen, final_sfen in cases:
            with self.subTest(chosen=chosen):
                opened = self._prepare_bishop_promotion_game()
                after_human = self.played_board(['7g7f', '3c3d', chosen])
                history = ['7g7f', '3c3d', chosen, '8c8d']
                expected = self.played_board(history)
                self.assertEqual(expected.sfen(), final_sfen)
                self.assertEqual(expected.pieces_in_hand[shogi.BLACK][shogi.BISHOP], 1)

                def respond():
                    self.assertEqual(server.board.sfen(), after_human.sfen())
                    self.assertEqual(server.board.turn, shogi.WHITE)
                    return '8c8d'

                with patch.object(server, 'engine_move', side_effect=respond) as engine:
                    status, result = self.post('move', mode='screen', usi=chosen, expected_revision=opened['revision'])
                    self.assertEqual(status, 200)
                    self.assert_position(result, expected, history, opened['revision'] + 2)
                    self.assertEqual(result['sfen'], final_sfen)
                    self.assertEqual(result['turn'], '先手')
                    self.assertFalse(result['ai_turn'])
                    self.assertIsNone(result['engine_error'])
                    self.assertEqual(self.post_state(), result)
                    engine.assert_called_once_with()

    def test_screen_forced_promotion_for_black_and_white(self):
        cases = [
            ('white', shogi.WHITE, '4k4/8P/9/9/9/9/9/9/4K4 b - 1', '1b1a', '1b1a+', '5a4a',
             '5k2+P/9/9/9/9/9/9/9/4K4 b - 3', '先手'),
            ('black', shogi.BLACK, '4k4/9/9/9/9/9/9/8p/4K4 w - 1', '1h1i', '1h1i+', '5i4i',
             '4k4/9/9/9/9/9/9/9/5K2+p w - 3', '後手'),
        ]
        for ai_side_name, ai_side, start_sfen, unpromoted, promoted, reply, final_sfen, turn_label in cases:
            with self.subTest(turn=turn_label):
                with patch.object(server, 'engine_move'):
                    _, initial = self.post('reset', mode='screen', ai_side=ai_side_name)
                server.board = shogi.Board(start_sfen)
                server.ai_side = ai_side
                revision = initial['revision']
                after_human = self.played_board([promoted], shogi.Board(start_sfen))
                expected = self.played_board([promoted, reply], shogi.Board(start_sfen))
                self.assertEqual(expected.sfen(), final_sfen)

                def respond():
                    self.assertEqual(server.board.sfen(), after_human.sfen())
                    return reply

                with patch.object(server, 'engine_move', side_effect=respond) as engine:
                    self.assert_rejected('move', mode='screen', usi=unpromoted, expected_revision=revision)
                    engine.assert_not_called()
                    status, result = self.post('move', mode='screen', usi=promoted, expected_revision=revision)
                    self.assertEqual(status, 200)
                    self.assert_position(result, expected, [promoted, reply], revision + 2)
                    self.assertEqual(result['sfen'], final_sfen)
                    self.assertEqual(result['turn'], turn_label)
                    self.assertFalse(result['ai_turn'])
                    self.assertEqual(self.post_state(), result)
                    engine.assert_called_once_with()

    def test_screen_concurrent_promotion_pair_commits_only_one_move(self):
        opened = self._prepare_bishop_promotion_game()
        revision = opened['revision']
        start = threading.Barrier(2, timeout=3)

        def submit(usi):
            start.wait()
            return self.post('move', mode='screen', usi=usi, expected_revision=revision)

        with patch.object(server, 'engine_move', return_value='8c8d') as engine, \
             ThreadPoolExecutor(max_workers=2) as pool:
            first, second = pool.submit(submit, '8h2b+'), pool.submit(submit, '8h2b')
            statuses = sorted([first.result()[0], second.result()[0]])
            self.assertEqual(statuses, [200, 400])
            engine.assert_called_once_with()
        current = self.post_state()
        self.assertEqual(len(current['history']), 4)
        self.assertIn(current['history'][2], ('8h2b+', '8h2b'))
        self.assertEqual(current['history'][:2] + [current['history'][3]], ['7g7f', '3c3d', '8c8d'])
        self.assert_position(current, self.played_board(current['history']), current['history'], revision + 2)

    def test_screen_promotion_ai_failure_and_suggest_retry(self):
        for chosen in ('8h2b+', '8h2b'):
            with self.subTest(chosen=chosen):
                opened = self._prepare_bishop_promotion_game()
                revision = opened['revision']
                with patch.object(server, 'engine_move', side_effect=[TimeoutError('応答がありません'), '8c8d']) as engine:
                    status, failed = self.post('move', mode='screen', usi=chosen, expected_revision=revision)
                    self.assertEqual(status, 200)
                    self.assert_position(failed, self.played_board(['7g7f', '3c3d', chosen]),
                                         ['7g7f', '3c3d', chosen], revision + 1)
                    self.assertTrue(failed['ai_turn'])
                    self.assertIn('応答がありません', failed['engine_error'])
                    self.assert_rejected('move', mode='screen', usi='8c8d', expected_revision=revision + 1)
                    self.assert_rejected('suggest', mode='screen', expected_revision=revision)

                    status, retried = self.post('suggest', mode='screen', expected_revision=revision + 1,
                                                request_id=f'retry-{chosen}')
                    self.assertEqual(status, 200)
                    history = ['7g7f', '3c3d', chosen, '8c8d']
                    self.assert_position(retried, self.played_board(history), history, revision + 2)
                    self.assertIsNone(retried['engine_error'])
                    self.assertEqual(engine.call_count, 2)

    def test_human_can_capture_with_an_already_promoted_piece(self):
        self.post('reset', mode='screen')
        sfen = '4k4/9/2s6/2+P6/9/9/9/9/4K4 b - 1'
        server.board = shogi.Board(sfen)
        history = ['7d7c', '5a4a']
        expected = self.played_board(history, shogi.Board(sfen))
        with patch.object(server, 'engine_move', return_value='5a4a') as engine:
            status, result = self.post('move', mode='screen', usi='7d7c', expected_revision=1)
            self.assertEqual(status, 200)
            self.assert_position(result, expected, history, 3)
            engine.assert_called_once_with()

    def test_concurrent_requests_and_reset_to_same_sfen(self):
        _, initial = self.post('reset', mode='screen')
        payload = {'mode': 'screen', 'usi': '7g7f', 'expected_revision': initial['revision']}
        with patch.object(server, 'engine_move', return_value='3c3d') as engine:
            # An identical initial SFEN after reset does not make the old request valid.
            _, newer = self.post('reset', mode='screen')
            self.assertEqual(initial['sfen'], newer['sfen'])
            self.assert_rejected('move', **payload)
            payload['expected_revision'] = newer['revision']
            start = threading.Barrier(2, timeout=3)

            def submit():
                start.wait()
                return self.post('move', **payload)

            with ThreadPoolExecutor(max_workers=2) as pool:
                first, second = pool.submit(submit), pool.submit(submit)
                self.assertEqual(sorted([first.result()[0], second.result()[0]]), [200, 400])
            history = ['7g7f', '3c3d']
            self.assert_position(self.post_state(), self.played_board(history), history, newer['revision'] + 2)
            engine.assert_called_once_with()
            status, physical = self.post('reset')
            self.assertEqual(status, 200)
            self.assertEqual(physical['mode'], 'physical')
            self.assertEqual(physical['history'], [])
            self.assert_rejected('move', mode='screen', usi='7g7f', expected_revision=physical['revision'])
            self.assert_rejected('suggest', mode='screen', expected_revision=physical['revision'])
            engine.assert_called_once_with()

    def test_engine_failure_preserves_human_move_and_retry_applies_only_ai(self):
        failures = [(TimeoutError('応答がありません'), '応答がありません'),
                    (None, '指し手がありません'), ('bad', '形式が不正'), ('7g7f', '合法手と一致しません')]
        for reply, message in failures:
            with self.subTest(reply=reply):
                _, initial = self.post('reset', mode='screen')
                revision = initial['revision']
                fields = {'mode': 'screen', 'usi': '7g7f', 'expected_revision': revision}
                attempts = [reply, TimeoutError('再試行の応答がありません'), None, '3c3d']
                with patch.object(server, 'engine_move', side_effect=attempts) as engine:
                    status, error = self.post('move', **fields)
                    self.assertEqual(status, 200)
                    self.assert_position(error, self.played_board(['7g7f']), ['7g7f'], revision + 1)
                    self.assertTrue(error['ai_turn'])
                    self.assertIn(message, error['engine_error'])
                    self.assertEqual(self.post_state(), error)
                    self.assert_rejected('move', **fields)
                    self.assert_rejected('move', mode='screen', usi='3c3d', expected_revision=revision + 1)
                    self.assert_rejected('suggest', mode='screen', expected_revision=revision)
                    self.assert_rejected('suggest', expected_revision=revision + 1)
                    self.assert_rejected('suggest', mode='screen', expected_revision=revision + 1, request_id=[])
                    engine.assert_called_once_with()

                    retry = {'mode': 'screen', 'expected_revision': revision + 1, 'request_id': 'first-retry'}
                    status, retry_error = self.post('suggest', **retry)
                    self.assertEqual(status, 200)
                    self.assert_position(retry_error, self.played_board(['7g7f']), ['7g7f'], revision + 1)
                    self.assertIn('再試行の応答がありません', retry_error['engine_error'])
                    self.assertEqual(self.post('suggest', **retry), (200, retry_error))
                    self.assertEqual(engine.call_count, 2)

                    second = {**retry, 'request_id': 'second-retry'}
                    status, second_error = self.post('suggest', **second)
                    self.assertEqual(status, 200)
                    self.assertIn('指し手がありません', second_error['engine_error'])
                    self.assertEqual(self.post('suggest', **retry), (200, second_error))
                    self.assertEqual(engine.call_count, 3)

                    third = {**retry, 'request_id': 'third-retry'}
                    status, result = self.post('suggest', **third)
                    self.assertEqual(status, 200)
                    history = ['7g7f', '3c3d']
                    self.assert_position(result, self.played_board(history), history, revision + 2)
                    self.assertIsNone(result['engine_error'])
                    self.assert_rejected('suggest', **third)
                    self.assertEqual(engine.call_count, 4)

    def test_ai_first_failure_and_legal_drop_retry(self):
        with patch.object(server, 'engine_move', side_effect=[FileNotFoundError('エンジンなし'), '7g7f']) as engine:
            status, result = self.post('reset', mode='screen', ai_side='black')
            self.assertEqual(status, 200)
            self.assert_position(result, shogi.Board(), [], 1)
            self.assertTrue(result['ai_turn'])
            self.assertIn('エンジンなし', result['engine_error'])
            self.assertEqual(self.post_state(), result)
            status, result = self.post('suggest', mode='screen', expected_revision=1, request_id='opening-retry')
            self.assertEqual(status, 200)
            self.assert_position(result, self.played_board(['7g7f']), ['7g7f'], 2)
            self.assertEqual(engine.call_count, 2)

        for usi in ('P*5f', '8h2b+'):
            with self.subTest(usi=usi):
                server.board = self.played_board(PROMO_DROP_MOVES)
                revision = self.post_state()['revision']
                history = [*PROMO_DROP_MOVES, usi]
                with patch.object(server, 'engine_move', return_value=usi) as engine:
                    status, result = self.post('suggest', mode='screen', expected_revision=revision, request_id='retry')
                    self.assertEqual(status, 200)
                    self.assert_position(result, self.played_board(history), history, revision + 1)
                    engine.assert_called_once_with()

    def test_physical_reset_receipt_prevents_duplicate_opening_calculation(self):
        _, screen = self.post('reset', mode='screen')
        reset = {'mode': 'physical', 'ai_side': 'black', 'expected_revision': screen['revision'],
                 'request_id': 'physical-opening'}
        with patch.object(server, 'engine_move', return_value='7g7f') as engine:
            status, physical = self.post('reset', **reset)
            self.assertEqual(status, 200)
            self.assertEqual(physical['reset_id'], reset['request_id'])
            self.assertEqual(physical['history'], [])
            self.assertEqual(physical['pending']['usi'], '7g7f')
            self.assertEqual(physical['revision'], screen['revision'] + 1)
            self.assertEqual(self.post_state(), physical)
            self.assertEqual(self.post('reset', **reset), (200, physical))
            self.post('reset', mode='screen')
            self.assert_rejected('reset', **reset)
            engine.assert_called_once_with()

    def test_old_automatic_worker_waiting_to_capture_observes_reset(self):
        waiting_to_capture = threading.Event()
        resume_worker = threading.Event()
        lock = threading.Lock()

        class DelayedCaptureLock:
            def __enter__(self):
                if threading.current_thread() is server.auto_thread:
                    waiting_to_capture.set()
                    resume_worker.wait(5)
                lock.acquire()

            def __exit__(self, *_):
                lock.release()

        with patch.object(server, 'AUTO_CAPTURE_LOCK', DelayedCaptureLock()), \
             patch.object(server, '_camera_frame') as camera:
            try:
                self.assertEqual(self.post('auto_start', source='mac')[0], 200)
                self.assertTrue(waiting_to_capture.wait(3))
                status, initial = self.post('reset', mode='screen')
                self.assertEqual(status, 200)
                self.assertTrue(server.auto_stop.is_set())
            finally:
                resume_worker.set()
                if server.auto_thread:
                    server.auto_thread.join(5)
            self.assertFalse(server.auto_thread.is_alive())
            camera.assert_not_called()
            self.assertEqual(self.post_state(), initial)

    def test_active_capture_delays_reset_without_blocking_state_or_pause(self):
        capture_started = threading.Event()
        release_capture = threading.Event()
        reset_waiting = threading.Event()
        lock = threading.Lock()
        capture_modes = []

        class ObservedCaptureLock:
            def __enter__(self):
                if threading.current_thread() is not server.auto_thread:
                    reset_waiting.set()
                lock.acquire()

            def __exit__(self, *_):
                lock.release()

        def capture(*_):
            capture_modes.append(server.game_mode)
            capture_started.set()
            release_capture.wait(8)
            raise ValueError('撮影を終了しました')

        with patch.object(server, 'AUTO_CAPTURE_LOCK', ObservedCaptureLock()), \
             patch.object(server, '_camera_frame', side_effect=capture), \
             ThreadPoolExecutor(max_workers=2) as pool:
            try:
                self.assertEqual(self.post('auto_start', source='mac')[0], 200)
                self.assertTrue(capture_started.wait(3))
                reset = pool.submit(self.post, 'reset', mode='screen')
                self.assertTrue(reset_waiting.wait(3))
                self.assertFalse(reset.done())
                current = pool.submit(self.post_state).result(timeout=2)
                self.assertEqual(current['mode'], 'physical')
                status, paused = pool.submit(self.post, 'auto_stop').result(timeout=2)
                self.assertEqual(status, 200)
                self.assertEqual(paused['auto']['status'], 'paused')
                self.assertFalse(reset.done())
            finally:
                release_capture.set()
            status, initial = reset.result(timeout=5)
            self.assertEqual(status, 200)
            server.auto_thread.join(5)
            self.assertFalse(server.auto_thread.is_alive())
            self.assertEqual(capture_modes, ['physical'])
            self.assertEqual(self.post_state(), initial)
            self.assertEqual(initial['auto'], {'status': 'idle'})

    def test_screen_rejects_old_physical_actions_and_discards_in_flight_frame(self):
        processing_started = threading.Event()
        release_processing = threading.Event()

        def preview(_):
            processing_started.set()
            release_processing.wait(5)
            return 'old-image'

        with patch.object(server, '_camera_frame') as camera, \
             patch.object(server, '_preview', side_effect=preview), \
             patch.object(server, 'detect_marker_corners'), patch.object(server, 'normalized'), \
             patch.object(server.VisionTurn, 'feed', return_value={'status': 'detected', 'usi': '7g7f'}), \
             patch.object(server, 'engine_move') as engine, patch.object(server, 'Arm') as arm, \
             patch.object(server.usb_camera, 'ports') as usb, patch.object(server, 'teaching_ports') as teaching:
            status, _ = self.post('auto_start', source='mac')
            self.assertEqual(status, 200)
            try:
                self.assertTrue(processing_started.wait(5))
                status, initial = self.post('reset', mode='screen')
                self.assertEqual(status, 200)
                self.assertTrue(server.auto_stop.is_set())
            finally:
                release_processing.set()
                server.auto_thread.join(5)
            self.assertFalse(server.auto_thread.is_alive())
            self.assertEqual(self.post_state(), initial)
            self.assertEqual(initial['auto'], {'status': 'idle'})
            for action in ('auto_start', 'auto_stop', 'auto_select', 'auto_retry', 'commit_vision', 'confirm_ai',
                           'simulate_ai', 'auto_move', 'observe', 'arm_live', 'snap_observe', 'controller',
                           'capture', 'capture_usb', 'capture_mac', 'usb_ports', 'teach_begin', 'teaching_ports'):
                with self.subTest(action=action):
                    self.assert_rejected(action, usi='7g7f', confirmed=True)
            camera.assert_called_once_with('mac', '')
            engine.assert_not_called()
            arm.assert_not_called()
            usb.assert_not_called()
            teaching.assert_not_called()


if __name__ == '__main__':
    unittest.main()
