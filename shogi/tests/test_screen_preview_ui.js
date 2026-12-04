// Exercise board square coordinates and legal-move preview without a browser, camera, or motor.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
  constructor(tag = 'div') {
    this.tag = tag;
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
  append(child) {
    this.children.push(child);
    if (this.tag === 'select' && this.children.length === 1) this.value = child.value;
  }
  replaceChildren(...children) {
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

function makeHarness(initialState) {
  let state = JSON.parse(JSON.stringify(initialState));
  const elements = new Map();
  const selects = new Set(['side', 'cameraSource', 'usbPort', 'teachSquare', 'teachOperation', 'teachFollower', 'teachLeader']);
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, new Element(selects.has(id) ? 'select' : 'div'));
    return elements.get(id);
  };
  get('side').value = 'white';
  get('cameraSource').value = 'usb';
  get('teachOperation').value = 'pick';

  const requests = [];
  const scheduledTimers = [];
  const context = {
    document: {
      querySelector: (s) => get(s.slice(1)),
      createElement: (tag) => new Element(tag),
    },
    location: { pathname: '/test-token' },
    confirm: () => true,
    setTimeout: (fn, ms) => {
      scheduledTimers.push({ fn, ms });
      return scheduledTimers.length;
    },
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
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
    requests,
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

async function main() {
  const baseState = {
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
    ['usb_ports', 'state']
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
  console.log('Screen preview UI tests OK');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
