// Exercise board square coordinates and legal-move preview without a browser, camera, or motor.
'use strict';
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
  constructor(tag = 'div', ownerDoc = null) {
    this.tag = tag;
    this.ownerDoc = ownerDoc;
    this.children = [];
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.textContent = '';
    this.className = '';
    this.attributes = {};
    this.style = {};
    this.classList = { toggle() {} };
  }
  focus() {
    if (this.ownerDoc) this.ownerDoc.activeElement = this;
  }
  append(child) {
    this.children.push(child);
    if (this.tag === 'select' && this.children.length === 1) this.value = child.value;
  }
  replaceChildren(...children) {
    if (this.ownerDoc) {
      const active = this.ownerDoc.activeElement;
      if (this.children.includes(active) && !children.includes(active)) {
        this.ownerDoc.activeElement = this.ownerDoc.body;
      }
    }
    this.children = [...children];
    if (this.tag === 'select') this.value = children[0]?.value || '';
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  get options() {
    return this.children;
  }
  scrollIntoView() {}
}

const INITIAL_SFEN = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
const INITIAL_LEGAL_MOVES = [
  '1g1f', '2g2f', '3g3f', '4g4f', '5g5f', '6g6f', '7g7f', '8g8f', '9g9f',
  '1i1h', '9i9h',
  '2h7h', '2h6h', '2h5h', '2h4h', '2h3h', '2h1h',
  '3i4h', '3i3h', '7i7h', '7i6h',
  '4i5h', '4i4h', '4i3h', '6i7h', '6i6h', '6i5h',
  '5i6h', '5i5h', '5i4h',
];

// Same reachable legal position verified step-by-step against board.legal_moves in test_screen_preview.py:
// 7g7f 3c3d 5g5f 4a3b 5f5e 5c5d 5e5d 1c1d 5d5c+ 9c9d
const PROMO_DROP_SFEN = 'lnsgk1snl/1r4gb1/1ppp+Pp1p1/p5p1p/9/2P6/PP1P1PPPP/1B5R1/LNSGKGSNL b P 11';
const PROMO_DROP_LEGAL_MOVES = [
  '7f7e', '9g9f', '8g8f', '6g6f', '4g4f', '3g3f', '2g2f', '1g1f',
  '9i9h', '1i1h', '8i7g', '7i7h', '7i6h', '3i4h', '3i3h',
  '6i7h', '6i6h', '6i5h', '4i5h', '4i4h', '4i3h',
  '8h2b', '8h2b+', '8h3c', '8h3c+', '8h4d', '8h5e', '8h6f', '8h7g',
  '2h7h', '2h6h', '2h5h', '2h4h', '2h3h', '2h1h',
  '5i6h', '5i5h', '5i4h',
  '5c6b', '5c5b', '5c4b', '5c6c', '5c4c', '5c5d',
  'P*5b', 'P*5d', 'P*5e', 'P*5f', 'P*5g', 'P*5h',
];

function makeHarness(initialState, respond) {
  let state = JSON.parse(JSON.stringify(initialState));
  const doc = { body: new Element('body') };
  doc.activeElement = doc.body;
  const elements = new Map();
  const selects = new Set(['mode', 'side', 'cameraSource', 'usbPort', 'teachSquare', 'teachOperation', 'teachFollower', 'teachLeader']);
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, new Element(selects.has(id) ? 'select' : 'div', doc));
    return elements.get(id);
  };
  get('side').value = 'white';
  get('cameraSource').value = 'usb';
  get('teachOperation').value = 'pick';

  const requests = [];
  const scheduledTimers = [];
  const confirmations = [];
  let confirms = true;
  const context = {
    crypto: webcrypto,
    document: {
      get activeElement() { return doc.activeElement; },
      body: doc.body,
      querySelector: (s) => get(s.slice(1)),
      createElement: (tag) => new Element(tag, doc),
    },
    location: { pathname: '/test-token' },
    confirm: (message) => {
      confirmations.push(message);
      return confirms;
    },
    setTimeout: (fn, ms) => {
      scheduledTimers.push({ fn, ms });
      return scheduledTimers.length;
    },
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      const custom = await respond?.(body, state, (next) => { state = next; });
      if (custom !== undefined) return { ok: true, json: async () => custom };
      if (body.action === 'usb_ports') return { ok: true, json: async () => ({ ports: [] }) };
      return { ok: true, json: async () => JSON.parse(JSON.stringify(state)) };
    },
  };
  vm.createContext(context);
  const html = fs.readFileSync(path.join(__dirname, '../app/index.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInContext(script, context);
  return {
    get,
    document: doc,
    requests,
    confirmations,
    setConfirmation(value) { confirms = value; },
    scheduledTimers,
    async runPoll(nextState) {
      if (nextState !== undefined) {
        state = JSON.parse(JSON.stringify(nextState));
      }
      assert.ok(scheduledTimers.length > 0, 'expected scheduled poll callback');
      const timer = scheduledTimers.pop();
      assert.equal(timer.ms, 2000);
      await timer.fn();
    },
  };
}

function hasClass(el, name) {
  return el.className.split(/\s+/).includes(name);
}

function cellsWithClass(boardEl, name) {
  return boardEl.children.filter((el) => hasClass(el, name)).map((el) => el.square);
}

function cellAt(boardEl, sq) {
  return boardEl.children.find((el) => el.square === sq);
}

function assertIdentifiedRequest(request, expected) {
  const { request_id, ...body } = request;
  assert.match(request_id, /^[\da-f-]{36}$/);
  assert.deepEqual(body, expected);
  return request_id;
}

async function main() {
  const baseState = {
    mode: 'physical',
    revision: 0,
    history: [],
    sfen: INITIAL_SFEN,
    board: INITIAL_SFEN.split(' ')[0],
    turn: '先手',
    ai_side: '後手',
    ai_turn: false,
    game_over: false,
    legal_count: INITIAL_LEGAL_MOVES.length,
    legal_moves: INITIAL_LEGAL_MOVES,
    auto: { status: 'idle' },
    pending: null,
    teaching: { status: 'idle' },
    simulation: { status: 'idle' },
    learned_teaching: { side: 'white', candidates: [] },
  };

  const h = makeHarness(baseState);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    h.requests.map((r) => r.action),
    ['state']
  );

  const boardEl = h.get('board');
  // 1. 81-square orientation: 9a (top-left) .. 1a (top-right) .. 9i (bottom-left) .. 1i (bottom-right)
  assert.equal(boardEl.children.length, 81);
  assert.equal(boardEl.children[0].square, '9a');
  assert.equal(boardEl.children[0].attributes['data-square'], '9a');
  assert.equal(boardEl.children[8].square, '1a');
  assert.equal(boardEl.children[72].square, '9i');
  assert.equal(boardEl.children[80].square, '1i');
  assert.equal(boardEl.children[56].square, '7g');
  assert.equal(boardEl.children[47].square, '7f');
  assert.ok(h.get('previewHint').textContent.length > 0);

  // 2. Clicking 7g highlights 7g as selected and ONLY 7f as destination, sending zero API requests
  const beforeSelect = h.requests.length;
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(h.requests.slice(beforeSelect), []);
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), ['7f']);
  assert.equal(cellAt(boardEl, '7g').attributes['data-preview'], 'selected');
  assert.equal(cellAt(boardEl, '7f').attributes['data-preview'], 'destination');

  // 3. Clicking destination 7f sends NO move/confirm_ai/reset/camera/arm request and leaves selection unchanged
  const beforeDestClick = h.requests.length;
  cellAt(boardEl, '7f').onclick();
  assert.deepEqual(h.requests.slice(beforeDestClick), []);
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), ['7f']);

  // 4. Switching to another own piece (5i) and deselecting on second click
  const beforeSwitch = h.requests.length;
  cellAt(boardEl, '5i').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['5i']);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), ['6h', '5h', '4h']);
  cellAt(boardEl, '5i').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  // Clicking a piece with no legal moves (8i knight) or opponent pawn (3c) selects nothing
  cellAt(boardEl, '8i').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  cellAt(boardEl, '3c').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(h.requests.slice(beforeSwitch), []);

  // 5. Production poll() with identical SFEN and side preserves selection; changed SFEN or side clears it
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  const beforeSamePoll = h.requests.length;
  await h.runPoll(baseState);
  assert.deepEqual(
    h.requests.slice(beforeSamePoll).map((r) => r.action),
    ['state']
  );
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), ['7f']);

  // Position change via poll() clears stale selection
  const movedSfen = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 2';
  await h.runPoll({
    ...baseState,
    sfen: movedSfen,
    board: movedSfen.split(' ')[0],
    turn: '後手',
    legal_moves: ['3c3d'],
    legal_count: 1,
  });
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  // Playing side change on same SFEN via poll() clears selection
  await h.runPoll(baseState);
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  await h.runPoll({ ...baseState, ai_side: '先手', ai_turn: true });
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  // 6. Disabled during AI turn and game over
  const beforeDisabled = h.requests.length;
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  await h.runPoll({ ...baseState, ai_turn: false, game_over: true });
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);
  assert.deepEqual(
    h.requests.slice(beforeDisabled).map((r) => r.action),
    ['state']
  );

  // 7. Reachable real position: promotion/non-promotion deduplication, drop exclusion, and '+' piece alignment
  await h.runPoll({
    ...baseState,
    sfen: PROMO_DROP_SFEN,
    board: PROMO_DROP_SFEN.split(' ')[0],
    legal_moves: PROMO_DROP_LEGAL_MOVES,
    legal_count: PROMO_DROP_LEGAL_MOVES.length,
  });
  assert.equal(boardEl.children.length, 81);
  assert.equal(cellAt(boardEl, '8h').children[0].textContent, '角');
  assert.equal(cellAt(boardEl, '5c').children[0].textContent, 'と');
  assert.equal(cellAt(boardEl, '2c').children[0].textContent, '歩');
  assert.equal(cellAt(boardEl, '1c').children.length, 0);
  assert.equal(cellAt(boardEl, '5f').children.length, 0);
  assert.equal(cellAt(boardEl, '5e').children.length, 0);

  // Legal drop squares 5f (P*5f, non-overlapping with 8h) and 5e (P*5e) have no board source
  const beforePromoClicks = h.requests.length;
  cellAt(boardEl, '5f').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);
  cellAt(boardEl, '5e').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  // Clicking real bishop at 8h with optional promotion pairs (8h2b/8h2b+, 8h3c/8h3c+) deduplicates destinations
  // and does not include non-overlapping legal drop squares (P*5b, P*5d, P*5f, P*5g, P*5h)
  cellAt(boardEl, '8h').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['8h']);
  const bishopDestinations = cellsWithClass(boardEl, 'destination');
  assert.deepEqual(bishopDestinations, ['2b', '3c', '4d', '5e', '6f', '7g']);
  for (const dropOnlySq of ['5b', '5d', '5f', '5g', '5h']) {
    assert.ok(!bishopDestinations.includes(dropOnlySq));
  }
  assert.deepEqual(h.requests.slice(beforePromoClicks), []);
  await screenGame(baseState);
  await screenDrop(baseState);
  await physicalPreparation(baseState);
  await startPreparedPhysicalGame(baseState);
  console.log('Screen preview UI tests OK');
}

async function screenGame(baseState) {
  const initial = { ...baseState, mode: 'screen', revision: 1 };
  const humanSfen = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 2';
  const replySfen = 'lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL b - 3';
  const failed = {
    ...initial, revision: 2, sfen: humanSfen, board: humanSfen.split(' ')[0],
    history: ['7g7f'], turn: '後手', ai_turn: true, engine_error: '応答がありません',
  };
  const finished = {
    ...initial, revision: 3, sfen: replySfen, board: replySfen.split(' ')[0],
    history: ['7g7f', '3c3d'], legal_moves: ['7f7e'], legal_count: 1,
  };
  let resolvePoll, resolveMove, deferState = false;
  const h = makeHarness({ ...baseState, auto: { status: 'waiting', image: 'old-image' } }, async (request, _state, update) => {
    if (request.action === 'reset') {
      const next = { ...initial, reset_id: request.request_id };
      update(next);
      return next;
    }
    if (request.action === 'move') {
      await new Promise((resolve) => { resolveMove = resolve; });
      update(finished);
      return finished;
    }
    if (request.action === 'state' && deferState) {
      return new Promise((resolve) => { resolvePoll = resolve; });
    }
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.get('camera').style.display, 'block');
  assert.equal(h.get('physicalTools').hidden, false);
  h.get('teaching').open = true;
  h.get('repairTools').open = true;
  h.setConfirmation(false);
  h.get('newGame').onclick({ preventDefault() {} });
  assert.equal(h.get('gameSetup').hidden, true);
  h.setConfirmation(true);
  h.get('newGame').onclick({ preventDefault() {} });
  assert.equal(h.confirmations.length, 2);
  assert.equal(h.get('gameSetup').hidden, false);
  h.get('mode').value = 'screen';
  await h.get('mode').onchange();
  assert.deepEqual(h.requests.map((r) => r.action), ['state']);
  await h.get('start').onclick();
  assertIdentifiedRequest(h.requests.at(-1), { action: 'reset', mode: 'screen', ai_side: 'white', expected_revision: 0 });
  assert.equal(h.get('turn').textContent, 'あなたの手番');
  assert.equal(h.get('modeStatus').textContent, '画面対局');
  assert.equal(h.get('camera').style.display, 'none');
  assert.equal(h.get('cameraSetup').hidden, true);
  assert.equal(h.get('physicalTools').hidden, true);
  assert.equal(h.get('teaching').open, false);
  assert.equal(h.get('repairTools').open, false);
  assert.equal(h.get('historyPanel').hidden, false);
  assert.deepEqual(h.get('history').children, []);
  assert.equal(h.get('gameSetup').hidden, true);

  const board = h.get('board');
  const before = h.requests.length;
  cellAt(board, '7g').onclick();
  assert.deepEqual(cellsWithClass(board, 'selected'), ['7g']);
  assert.deepEqual(cellsWithClass(board, 'destination'), ['7f']);
  assert.deepEqual(h.requests.slice(before), []);
  await h.runPoll(initial);
  assert.deepEqual(cellsWithClass(board, 'selected'), ['7g']);

  deferState = true;
  const oldPoll = h.runPoll();
  const move = cellAt(board, '7f').onclick();
  cellAt(board, '7f').onclick();
  assert.deepEqual(h.requests.at(-1), { action: 'move', mode: 'screen', usi: '7g7f', expected_revision: 1 });
  assert.equal(cellAt(board, '7g').children[0].textContent, '歩');
  assert.deepEqual(h.get('history').children, []);
  resolveMove();
  await move;
  resolvePoll(initial);
  await oldPoll;
  assert.deepEqual(h.requests.slice(before).map((r) => r.action), ['state', 'state', 'move']);
  assert.deepEqual(cellsWithClass(board, 'selected'), []);
  assert.deepEqual(h.get('history').children.map((li) => li.textContent), ['先手 7七 → 7六', '後手 3三 → 3四']);
  assert.equal(cellAt(board, '7g').children.length, 0);
  assert.equal(cellAt(board, '3c').children.length, 0);
  assert.equal(cellAt(board, '7f').children[0].textContent, '歩');
  assert.equal(cellAt(board, '3d').children[0].textContent, '歩');
  assert.equal(h.get('turn').textContent, 'あなたの手番');
  cellAt(board, '7f').onclick();
  assert.deepEqual(cellsWithClass(board, 'destination'), ['7e']);

  const reloaded = makeHarness(finished);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reloaded.requests, [{ action: 'state' }]);
  assert.equal(reloaded.get('gameSetup').hidden, true);
  assert.equal(reloaded.get('turn').textContent, 'あなたの手番');
  assert.deepEqual(reloaded.get('history').children.map((li) => li.textContent), ['先手 7七 → 7六', '後手 3三 → 3四']);
  const reloadBoard = reloaded.get('board');
  cellAt(reloadBoard, '7f').onclick();
  await reloaded.runPoll({ ...finished, revision: 4 });
  assert.deepEqual(cellsWithClass(reloadBoard, 'selected'), []);

  let attempts = 0;
  const problems = makeHarness(failed, (request, _state, update) => {
    if (request.action === 'suggest') {
      attempts++;
      const result = attempts === 1 ? { ...failed, engine_error: '再試行の応答がありません' } : finished;
      update(result);
      return result;
    }
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(problems.get('turn').textContent, 'AI の手番');
  assert.equal(problems.get('notice').textContent, '応答がありません');
  assert.equal(problems.get('history').children.length, 1);
  await problems.runPoll();
  const retry = problems.get('choices').children[0];
  assert.equal(retry.textContent, 'AI の応手を再試行');
  const response = retry.onclick();
  retry.onclick();
  await response;
  assert.deepEqual(problems.requests.map((r) => r.action), ['state', 'state', 'suggest']);
  const retryFields = { action: 'suggest', mode: 'screen', expected_revision: 2 };
  const firstRetry = assertIdentifiedRequest(problems.requests.at(-1), retryFields);
  assert.equal(problems.get('notice').textContent, '再試行の応答がありません');
  assert.equal(problems.get('history').children.length, 1);
  await problems.get('choices').children[0].onclick();
  const nextRetry = assertIdentifiedRequest(problems.requests.at(-1), retryFields);
  assert.notEqual(firstRetry, nextRetry);
  assert.equal(problems.get('history').children.length, 2);
  assert.equal(problems.get('choices').children.length, 0);
  assert.equal(problems.get('turn').textContent, 'あなたの手番');

  const lost = makeHarness(initial, (request, _state, update) => {
    if (request.action === 'move') {
      update(finished);
      throw new Error('通信が切れました');
    }
  });
  await new Promise((resolve) => setImmediate(resolve));
  cellAt(lost.get('board'), '7g').onclick();
  await cellAt(lost.get('board'), '7f').onclick();
  assert.deepEqual(lost.requests.map((r) => r.action), ['state', 'move', 'state']);
  assert.equal(lost.get('history').children.length, 2);
  assert.equal(lost.get('turn').textContent, 'あなたの手番');

  const dropOnly = makeHarness({
    ...initial, revision: 8, sfen: PROMO_DROP_SFEN, board: PROMO_DROP_SFEN.split(' ')[0],
    legal_moves: PROMO_DROP_LEGAL_MOVES,
  });
  await new Promise((resolve) => setImmediate(resolve));
  const dropBoard = dropOnly.get('board');
  cellAt(dropBoard, '8h').onclick();
  assert.deepEqual(cellsWithClass(dropBoard, 'destination'), ['2b', '3c', '4d', '5e', '6f', '7g']);
  cellAt(dropBoard, '5f').onclick();
  assert.deepEqual(cellsWithClass(dropBoard, 'selected'), []);
  assert.equal(dropOnly.requests.length, 1);
  cellAt(dropBoard, '5c').onclick();
  assert.ok(cellsWithClass(dropBoard, 'destination').includes('5b'));
  assert.deepEqual(dropOnly.requests.map((r) => r.action), ['state']);

  await screenPromotionFlows(baseState, initial);
}

async function screenPromotionFlows(baseState, initial) {
  const beforeBishopSfen = 'lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL b - 3';
  const promotedFinalSfen = 'lnsgkgsnl/1r5+B1/p1pppp1pp/1p4p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b B 5';
  const unpromotedFinalSfen = 'lnsgkgsnl/1r5B1/p1pppp1pp/1p4p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b B 5';
  const baseLegalMoves = ['7f7e', '8h2b', '8h2b+', '8h3c', '8h3c+', '8h4d'];
  const reversedLegalMoves = ['7f7e', '8h2b+', '8h2b', '8h3c+', '8h3c', '8h4d'];

  for (const { chosen, legalMoves, replySfen, expectedPiece, expectedHistory } of [
    {
      chosen: '8h2b+',
      legalMoves: baseLegalMoves,
      replySfen: promotedFinalSfen,
      expectedPiece: '馬',
      expectedHistory: '先手 8八 → 2二（成る）',
    },
    {
      chosen: '8h2b',
      legalMoves: reversedLegalMoves,
      replySfen: unpromotedFinalSfen,
      expectedPiece: '角',
      expectedHistory: '先手 8八 → 2二',
    },
  ]) {
    const startState = {
      ...initial,
      revision: 3,
      sfen: beforeBishopSfen,
      board: beforeBishopSfen.split(' ')[0],
      history: ['7g7f', '3c3d'],
      legal_moves: legalMoves,
      legal_count: legalMoves.length,
    };
    const afterReply = {
      ...startState,
      revision: 5,
      sfen: replySfen,
      board: replySfen.split(' ')[0],
      history: ['7g7f', '3c3d', chosen, '8c8d'],
      legal_moves: ['7f7e'],
      legal_count: 1,
    };
    let resolveMove, resolveDelayedPoll, deferPoll = false;
    const h = makeHarness(startState, (request, _state, update) => {
      if (request.action === 'move') {
        return new Promise((resolve) => {
          resolveMove = () => {
            update(afterReply);
            resolve(afterReply);
          };
        });
      }
      if (request.action === 'state' && deferPoll) {
        return new Promise((resolve) => { resolveDelayedPoll = resolve; });
      }
    });
    await new Promise((resolve) => setImmediate(resolve));
    const board = h.get('board');
    assert.ok(!h.get('previewHint').textContent.includes('成りの操作は未対応'));
    assert.ok(h.get('previewHint').textContent.includes('盤上の駒を選んでください'));

    cellAt(board, '8h').onclick();
    assert.deepEqual(cellsWithClass(board, 'destination'), ['2b', '3c', '4d']);
    cellAt(board, '2b').onclick();
    assert.deepEqual(h.requests.map((r) => r.action), ['state']);
    assert.equal(h.get('history').children.length, 2);
    assert.equal(cellAt(board, '8h').children[0].textContent, '角');
    assert.deepEqual(
      h.get('choices').children.map((b) => b.textContent),
      ['成る', '成らない', '戻る']
    );

    const prePollPromote = h.get('choices').children[0];
    const prePollDecline = h.get('choices').children[1];
    const prePollCancel = h.get('choices').children[2];
    const focusTarget = chosen.endsWith('+') ? prePollPromote : prePollDecline;
    focusTarget.focus();
    assert.equal(h.document.activeElement, focusTarget);
    await h.runPoll(startState);
    assert.deepEqual(cellsWithClass(board, 'selected'), ['8h']);
    assert.deepEqual(
      h.get('choices').children.map((b) => b.textContent),
      ['成る', '成らない', '戻る']
    );
    // P3: same-position poll must preserve button DOM identity and keyboard focus
    assert.equal(h.get('choices').children[0], prePollPromote);
    assert.equal(h.get('choices').children[1], prePollDecline);
    assert.equal(h.get('choices').children[2], prePollCancel);
    assert.equal(h.document.activeElement, focusTarget);

    deferPoll = true;
    const stalePoll = h.runPoll();
    // Simulate Enter on the still-focused button after poll, plus rapid duplicate activation
    const movePromise = h.document.activeElement.onclick();
    h.document.activeElement.onclick?.();
    h.get('choices').children[0]?.onclick();
    prePollPromote.onclick();
    assert.deepEqual(h.requests.at(-1), {
      action: 'move',
      mode: 'screen',
      usi: chosen,
      expected_revision: 3,
    });
    assert.equal(h.requests.filter((r) => r.action === 'move').length, 1);
    resolveMove();
    await movePromise;
    resolveDelayedPoll(startState);
    await stalePoll;

    assert.equal(h.get('choices').children.length, 0);
    assert.equal(cellAt(board, '8h').children.length, 0);
    assert.equal(cellAt(board, '2b').children[0].textContent, expectedPiece);
    assert.deepEqual(
      h.get('history').children.map((li) => li.textContent),
      ['先手 7七 → 7六', '後手 3三 → 3四', expectedHistory, '後手 8三 → 8四']
    );
    assert.equal(h.get('turn').textContent, 'あなたの手番');
    prePollPromote.onclick();
    assert.equal(h.requests.filter((r) => r.action === 'move').length, 1);
  }

  // Cancel, reselect, newGame, and state-change polls expire choices and ignore stale buttons
  const promoOpenState = {
    ...initial,
    revision: 8,
    sfen: PROMO_DROP_SFEN,
    board: PROMO_DROP_SFEN.split(' ')[0],
    legal_moves: PROMO_DROP_LEGAL_MOVES,
    legal_count: PROMO_DROP_LEGAL_MOVES.length,
  };
  const cancelHarness = makeHarness(promoOpenState);
  await new Promise((resolve) => setImmediate(resolve));
  const cancelBoard = cancelHarness.get('board');

  cellAt(cancelBoard, '8h').onclick();
  cellAt(cancelBoard, '2b').onclick();
  const staleAfterCancel = cancelHarness.get('choices').children[0];
  const staleDeclineAfterCancel = cancelHarness.get('choices').children[1];
  const staleCancelAfterCancel = cancelHarness.get('choices').children[2];
  cancelHarness.get('choices').children[2].onclick();
  assert.equal(cancelHarness.get('choices').children.length, 0);
  assert.deepEqual(cellsWithClass(cancelBoard, 'selected'), []);
  staleAfterCancel.onclick();

  // P2: Reopen 8h -> 2b at the SAME revision after canceling; stale buttons must be no-ops
  cellAt(cancelBoard, '8h').onclick();
  cellAt(cancelBoard, '2b').onclick();
  const reopenedPromote = cancelHarness.get('choices').children[0];
  const reopenedDecline = cancelHarness.get('choices').children[1];
  const reopenedCancel = cancelHarness.get('choices').children[2];
  staleAfterCancel.onclick();
  staleDeclineAfterCancel.onclick();
  staleCancelAfterCancel.onclick();
  assert.equal(cancelHarness.requests.filter((r) => r.action === 'move').length, 0);
  assert.deepEqual(cellsWithClass(cancelBoard, 'selected'), ['8h']);
  assert.equal(cancelHarness.get('choices').children.length, 3);
  assert.equal(cancelHarness.get('choices').children[0], reopenedPromote);
  assert.equal(cancelHarness.get('choices').children[1], reopenedDecline);
  assert.equal(cancelHarness.get('choices').children[2], reopenedCancel);

  // P2: Switch destination (8h -> 3c) at same revision; old 8h->2b buttons must not act or clear 8h->3c
  cellAt(cancelBoard, '3c').onclick();
  assert.ok(cancelHarness.get('notice').textContent.includes('8八 → 3三'));
  const threeCPromote = cancelHarness.get('choices').children[0];
  reopenedCancel.onclick();
  reopenedPromote.onclick();
  reopenedDecline.onclick();
  assert.equal(cancelHarness.requests.filter((r) => r.action === 'move').length, 0);
  assert.equal(cancelHarness.get('choices').children[0], threeCPromote);
  assert.ok(cancelHarness.get('notice').textContent.includes('8八 → 3三'));

  // P2: Reopen 8h -> 2b again after switching to 8h -> 3c; old 8h->2b buttons still ignored
  cellAt(cancelBoard, '2b').onclick();
  const second2bPromote = cancelHarness.get('choices').children[0];
  assert.notEqual(second2bPromote, reopenedPromote);
  reopenedPromote.onclick();
  reopenedDecline.onclick();
  reopenedCancel.onclick();
  assert.equal(cancelHarness.requests.filter((r) => r.action === 'move').length, 0);
  assert.equal(cancelHarness.get('choices').children[0], second2bPromote);
  assert.ok(cancelHarness.get('notice').textContent.includes('8八 → 2二'));
  cancelHarness.get('choices').children[2].onclick();

  cellAt(cancelBoard, '8h').onclick();
  cellAt(cancelBoard, '2b').onclick();
  const staleAfterSwitch = cancelHarness.get('choices').children[0];
  cellAt(cancelBoard, '7f').onclick();
  assert.equal(cancelHarness.get('choices').children.length, 0);
  assert.deepEqual(cellsWithClass(cancelBoard, 'selected'), ['7f']);
  staleAfterSwitch.onclick();

  cellAt(cancelBoard, '8h').onclick();
  cellAt(cancelBoard, '2b').onclick();
  const staleAfterNewGame = cancelHarness.get('choices').children[0];
  cancelHarness.get('newGame').onclick({ preventDefault() {} });
  assert.equal(cancelHarness.get('choices').children.length, 0);
  staleAfterNewGame.onclick();

  const expiredHarness = makeHarness(promoOpenState);
  await new Promise((resolve) => setImmediate(resolve));
  const expiredBoard = expiredHarness.get('board');
  cellAt(expiredBoard, '8h').onclick();
  cellAt(expiredBoard, '2b').onclick();
  const staleAfterRevBump = expiredHarness.get('choices').children[0];
  await expiredHarness.runPoll({ ...promoOpenState, revision: 9 });
  assert.equal(expiredHarness.get('choices').children.length, 0);
  staleAfterRevBump.onclick();

  cellAt(expiredBoard, '8h').onclick();
  cellAt(expiredBoard, '2b').onclick();
  const staleAfterPhysicalSwitch = expiredHarness.get('choices').children[0];
  await expiredHarness.runPoll({ ...promoOpenState, mode: 'physical', revision: 10 });
  assert.equal(expiredHarness.get('choices').children.length, 0);
  staleAfterPhysicalSwitch.onclick();
  assert.equal(cancelHarness.requests.filter((r) => r.action === 'move').length, 0);
  assert.equal(expiredHarness.requests.filter((r) => r.action === 'move').length, 0);

  // Forced promotion for black (1b1a+) and white (1h1i+): 0 choices, 1 move request
  for (const { startSfen, from, to, usi, turnLabel, aiSide, replyUsi, finalSfen, expectedWhiteClass } of [
    {
      startSfen: '4k4/8P/9/9/9/9/9/9/4K4 b - 1',
      from: '1b',
      to: '1a',
      usi: '1b1a+',
      turnLabel: '先手',
      aiSide: '後手',
      replyUsi: '5a4a',
      finalSfen: '5k2+P/9/9/9/9/9/9/9/4K4 b - 3',
      expectedWhiteClass: false,
    },
    {
      startSfen: '4k4/9/9/9/9/9/9/8p/4K4 w - 1',
      from: '1h',
      to: '1i',
      usi: '1h1i+',
      turnLabel: '後手',
      aiSide: '先手',
      replyUsi: '5i4i',
      finalSfen: '4k4/9/9/9/9/9/9/9/5K2+p w - 3',
      expectedWhiteClass: true,
    },
  ]) {
    const forcedStart = {
      ...initial,
      revision: 12,
      sfen: startSfen,
      board: startSfen.split(' ')[0],
      turn: turnLabel,
      ai_side: aiSide,
      ai_turn: false,
      legal_moves: [usi],
      legal_count: 1,
    };
    const forcedAfter = {
      ...forcedStart,
      revision: 14,
      sfen: finalSfen,
      board: finalSfen.split(' ')[0],
      history: [usi, replyUsi],
      legal_moves: [],
      legal_count: 0,
    };
    const forcedHarness = makeHarness(forcedStart, (request, _state, update) => {
      if (request.action === 'move') {
        update(forcedAfter);
        return forcedAfter;
      }
    });
    await new Promise((resolve) => setImmediate(resolve));
    const forcedBoard = forcedHarness.get('board');
    cellAt(forcedBoard, from).onclick();
    assert.deepEqual(cellsWithClass(forcedBoard, 'destination'), [to]);
    await cellAt(forcedBoard, to).onclick();
    assert.equal(forcedHarness.get('choices').children.length, 0);
    assert.deepEqual(forcedHarness.requests, [
      { action: 'state' },
      { action: 'move', mode: 'screen', usi, expected_revision: 12 },
    ]);
    assert.equal(cellAt(forcedBoard, to).children[0].textContent, 'と');
    assert.equal(cellAt(forcedBoard, to).children[0].className === 'white', expectedWhiteClass);
    assert.equal(forcedHarness.get('turn').textContent, 'あなたの手番');
  }

  // Physical mode regression: destination click does not send move/auto_select/confirm_ai,
  // while ambiguous physical candidates still offer auto_select buttons.
  const phys = makeHarness({
    ...baseState,
    mode: 'physical',
    revision: 4,
    sfen: PROMO_DROP_SFEN,
    board: PROMO_DROP_SFEN.split(' ')[0],
    legal_moves: PROMO_DROP_LEGAL_MOVES,
    legal_count: PROMO_DROP_LEGAL_MOVES.length,
    auto: {
      status: 'ambiguous',
      candidates: [{ usi: '8h2b' }, { usi: '8h2b+' }],
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  const physBoard = phys.get('board');
  cellAt(physBoard, '8h').onclick();
  cellAt(physBoard, '2b').onclick();
  assert.deepEqual(phys.requests.map((r) => r.action), ['state']);
  assert.deepEqual(
    phys.get('choices').children.map((b) => b.textContent),
    ['8八 → 2二（成らない）', '8八 → 2二（成る）', '候補にない・撮り直す']
  );
  await phys.get('choices').children[1].onclick();
  assert.deepEqual(phys.requests.at(-1), { action: 'auto_select', usi: '8h2b+' });
}

async function screenDrop(baseState) {
  const history = ['7g7f', '3c3d', '5g5f', '4a3b', '5f5e', '5c5d', '5e5d', '1c1d', '5d5c+', '9c9d'];
  const initial = {
    ...baseState, mode: 'screen', revision: 11, sfen: PROMO_DROP_SFEN,
    board: PROMO_DROP_SFEN.split(' ')[0], history, legal_moves: PROMO_DROP_LEGAL_MOVES,
  };
  const replySfen = 'lnsgk1snl/1r4gb1/1ppp+Pp1p1/p7p/6p2/2P1P4/PP1P1PPPP/1B5R1/LNSGKGSNL b - 13';
  const finished = {
    ...initial, revision: 14, sfen: replySfen, board: replySfen.split(' ')[0],
    history: [...history, 'P*5f', '3d3e'], legal_moves: ['5f5e'],
  };
  let completeMove;
  const h = makeHarness(initial, async (request, _state, update) => {
    if (request.action !== 'move') return;
    await new Promise((resolve) => { completeMove = resolve; });
    update(finished);
    return finished;
  });
  await new Promise((resolve) => setImmediate(resolve));
  const board = h.get('board');
  const hand = h.get('hand');
  const pawn = () => hand.children[0];
  const selected = () => pawn().attributes['aria-pressed'];
  const dropSquares = ['5b', '5d', '5e', '5f', '5g', '5h'];

  assert.equal(hand.hidden, false);
  assert.deepEqual(hand.children.map((piece) => piece.textContent), ['歩 ×1']);
  cellAt(board, '8h').onclick();
  pawn().onclick();
  assert.equal(selected(), 'true');
  assert.deepEqual(cellsWithClass(board, 'selected'), []);
  assert.deepEqual(cellsWithClass(board, 'destination'), dropSquares);
  pawn().onclick();
  assert.equal(selected(), 'false');
  assert.deepEqual(cellsWithClass(board, 'destination'), []);
  pawn().onclick();
  cellAt(board, '8h').onclick();
  assert.equal(selected(), 'false');
  assert.deepEqual(cellsWithClass(board, 'selected'), ['8h']);
  for (const illegal of ['7e', '5c']) {
    pawn().onclick();
    cellAt(board, illegal).onclick();
    assert.equal(selected(), 'false');
  }
  assert.deepEqual(h.requests, [{ action: 'state' }]);

  pawn().onclick();
  await h.runPoll();
  assert.equal(selected(), 'true');
  await h.runPoll({ ...initial, revision: 12 });
  assert.equal(selected(), 'false');
  assert.deepEqual(cellsWithClass(board, 'destination'), []);
  pawn().onclick();
  const move = cellAt(board, '5f').onclick();
  assert.equal(hand.inert, true);
  cellAt(board, '5f').onclick();
  pawn().onclick();
  assert.deepEqual(h.requests.filter((request) => request.action === 'move'), [
    { action: 'move', mode: 'screen', usi: 'P*5f', expected_revision: 12 },
  ]);
  assert.equal(cellAt(board, '5f').children.length, 0);
  assert.equal(pawn().textContent, '歩 ×1');
  completeMove();
  await move;
  const assertFinished = () => {
    assert.equal(hand.hidden, true);
    assert.equal(hand.children.length, 0);
    assert.equal(cellAt(board, '5f').children[0].textContent, '歩');
    assert.equal(cellAt(board, '3e').children[0].className, 'white');
    assert.equal(h.get('turn').textContent, 'あなたの手番');
    assert.deepEqual(h.get('history').children.slice(-2).map((li) => li.textContent),
      ['先手 歩を5六に打つ', '後手 3四 → 3五']);
  };
  assertFinished();
  await h.runPoll();
  assertFinished();

  // White has two pawns and one lance, while Black holds a rook.
  const mixedSfen = initial.sfen.replace(' b P ', ' w R2pl ');
  const mixed = {
    ...initial, revision: 15, sfen: mixedSfen, turn: '後手', ai_side: '先手',
    legal_moves: ['P*5f', 'L*4e'],
  };
  await h.runPoll(mixed);
  assert.deepEqual(hand.children.map((piece) => piece.textContent), ['歩 ×2', '香 ×1']);
  hand.children[1].onclick();
  assert.deepEqual(cellsWithClass(board, 'destination'), ['4e']);
  pawn().onclick();
  assert.deepEqual(cellsWithClass(board, 'destination'), ['5f']);
  await h.runPoll({ ...mixed, mode: 'physical' });
  assert.equal(hand.hidden, true);
  assert.deepEqual(cellsWithClass(board, 'destination'), []);
  await h.runPoll(mixed);
  pawn().onclick();
  await h.runPoll({ ...mixed, ai_turn: true });
  assert.equal(hand.hidden, true);
  assert.deepEqual(cellsWithClass(board, 'destination'), []);
}

async function physicalPreparation(baseState) {
  const h = makeHarness(baseState, (request, state, update) => {
    let next;
    if (request.action === 'usb_ports') return { ports: [{ device: '/dev/cu.xiao' }, { device: '/dev/cu.xiao2' }] };
    if (request.action === 'reset') {
      next = { ...baseState, mode: request.mode, revision: state.revision + 1, reset_id: request.request_id };
    }
    if (request.action === 'auto_start') next = { ...state, auto: { status: 'settling' } };
    if (request.action === 'auto_stop') next = { ...state, auto: { status: 'paused' } };
    if (next) update(next);
    return next;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.requests.map((r) => r.action), ['state']);
  h.get('mode').value = 'physical';
  await h.get('mode').onchange();
  assert.deepEqual(h.requests.map((r) => r.action), ['state', 'usb_ports']);
  assert.deepEqual(h.get('usbPort').options.map((option) => option.value), ['/dev/cu.xiao', '/dev/cu.xiao2']);
  h.get('usbPort').value = '/dev/cu.xiao2';
  await h.get('start').onclick();
  assertIdentifiedRequest(h.requests.at(-2), { action: 'reset', mode: 'physical', ai_side: 'white', expected_revision: 0 });
  assert.deepEqual(h.requests.at(-1), { action: 'auto_start', source: 'usb', value: '/dev/cu.xiao2' });
  await h.get('stop').onclick();
  assert.equal(h.get('start').textContent, '自動検知を再開');
  await h.get('start').onclick();
  assert.deepEqual(h.requests.slice(-2).map((r) => r.action), ['auto_stop', 'auto_start']);

  const switched = makeHarness({ ...baseState, mode: 'screen', revision: 3 }, (request, state, update) => {
    if (request.action === 'usb_ports') return { ports: [{ device: '/dev/cu.xiao' }] };
    if (request.action === 'reset') {
      const next = { ...baseState, mode: 'physical', revision: state.revision + 1, reset_id: request.request_id };
      update(next);
      return next;
    }
  });
  await new Promise((resolve) => setImmediate(resolve));
  switched.get('newGame').onclick({ preventDefault() {} });
  switched.get('mode').value = 'physical';
  await switched.get('mode').onchange();
  assert.deepEqual(switched.requests.map((r) => r.action), ['state']);
  assert.equal(switched.get('cameraSetup').hidden, true);
  await switched.get('start').onclick();
  assert.equal(switched.get('cameraSetup').hidden, false);
  assert.deepEqual(switched.requests.map((r) => r.action), ['state', 'reset', 'usb_ports']);
  await switched.get('start').onclick();
  assert.deepEqual(switched.requests.map((r) => r.action), ['state', 'reset', 'usb_ports', 'auto_start']);
}

async function startPreparedPhysicalGame(baseState) {
  const cases = [
    { loss: 'none', recordOpening: true },
    { loss: 'reset', recordOpening: true },
    { loss: 'reset-and-state', recordOpening: true },
    { loss: 'reset', recordOpening: false },
    { loss: 'reset-and-state', recordOpening: false },
    { loss: 'none', recordOpening: true, newGame: true },
  ];
  const movedSfen = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 2';
  for (const { loss, recordOpening, newGame } of cases) {
    let failNextRead = false;
    let openingCalls = 0;
    let started;
    const h = makeHarness({ ...baseState, mode: 'screen', revision: 5 }, (request, state, update) => {
      if (request.action === 'reset') {
        openingCalls++;
        const next = {
          ...baseState, mode: 'physical', revision: state.revision + 1, reset_id: request.request_id,
          ai_side: '先手', ai_turn: true, pending: { usi: '7g7f' },
        };
        update(next);
        if (openingCalls === 1 && loss !== 'none') {
          failNextRead = loss === 'reset-and-state';
          throw new Error('reset の応答が失われました');
        }
        return next;
      }
      if (request.action === 'state' && failNextRead) {
        failNextRead = false;
        throw new Error('state の応答が失われました');
      }
      if (request.action === 'usb_ports') {
        return { ports: [{ device: '/dev/cu.xiao' }, { device: '/dev/cu.xiao2' }] };
      }
      if (request.action === 'confirm_ai') {
        assert.equal(state.pending.usi, request.usi);
        assert.equal(request.confirmed, true);
        const next = {
          ...state, revision: state.revision + 1, history: ['7g7f'], pending: null,
          sfen: movedSfen, board: movedSfen.split(' ')[0], turn: '後手', ai_turn: false,
          legal_moves: ['3c3d'], legal_count: 1,
        };
        update(next);
        return next;
      }
      if (request.action === 'auto_start') {
        started = { ...state, auto: { status: state.ai_turn ? 'robot_blocked' : 'waiting' } };
        update(started);
        return started;
      }
    });
    await new Promise((resolve) => setImmediate(resolve));
    h.get('newGame').onclick({ preventDefault() {} });
    h.get('mode').value = 'physical';
    h.get('side').value = 'black';
    await h.get('mode').onchange();
    await h.get('start').onclick();
    const preparedId = assertIdentifiedRequest(h.requests[1], {
      action: 'reset', mode: 'physical', ai_side: 'black', expected_revision: 5,
    });
    if (loss === 'reset-and-state') {
      assert.equal(h.get('cameraSetup').hidden, true);
      await h.runPoll();
      h.get('refresh').onclick({ preventDefault() {} });
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(h.get('cameraSetup').hidden, false);
    assert.equal(h.get('side').value, 'black');
    assert.deepEqual(h.get('usbPort').options.map((option) => option.value), ['/dev/cu.xiao', '/dev/cu.xiao2']);
    if (recordOpening) {
      await h.get('repair').onclick();
      assert.equal(h.get('aiMove').textContent, '');
      assert.equal(h.get('turn').textContent, 'あなたの手番');
    }
    if (newGame) {
      assert.equal(h.get('newGame').hidden, false);
      const requestCount = h.requests.length;
      h.get('newGame').onclick({ preventDefault() {} });
      assert.equal(h.requests.length, requestCount);
    }
    h.get('usbPort').value = '/dev/cu.xiao2';
    await h.get('start').onclick();
    assert.deepEqual(h.requests.map((r) => r.action), [
      'state', 'reset', ...(loss === 'reset-and-state' ? ['state', 'state'] : loss === 'reset' ? ['state'] : []),
      'usb_ports', ...(recordOpening ? ['confirm_ai'] : []), ...(newGame ? ['reset'] : []), 'auto_start',
    ]);
    assert.deepEqual(h.requests.at(-1), { action: 'auto_start', source: 'usb', value: '/dev/cu.xiao2' });
    if (newGame) {
      const freshId = assertIdentifiedRequest(h.requests.at(-2), {
        action: 'reset', mode: 'physical', ai_side: 'black', expected_revision: 7,
      });
      assert.notEqual(freshId, preparedId);
      assert.equal(started.reset_id, freshId);
      assert.equal(openingCalls, 2);
      assert.deepEqual(started.history, []);
      assert.equal(started.pending.usi, '7g7f');
      assert.equal(started.turn, '先手');
    } else {
      assert.equal(started.reset_id, preparedId);
      assert.equal(openingCalls, 1);
      if (recordOpening) {
        assert.deepEqual(started.history, ['7g7f']);
        assert.equal(started.pending, null);
        assert.equal(started.turn, '後手');
        assert.equal(cellAt(h.get('board'), '7g').children.length, 0);
        assert.equal(cellAt(h.get('board'), '7f').children[0].textContent, '歩');
      } else {
        assert.equal(h.get('aiMove').textContent, 'AI の手：7七 → 7六');
      }
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
