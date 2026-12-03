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
  const context = {
    document: {
      querySelector: (s) => get(s.slice(1)),
      createElement: (tag) => new Element(tag),
    },
    location: { pathname: '/test-token' },
    confirm: () => true,
    setTimeout: () => 0,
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
    context,
    setState(next) {
      state = JSON.parse(JSON.stringify(next));
      context.render(state);
    },
    getState() {
      return state;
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

  // 2. Clicking 7g highlights 7g as selected and ONLY 7f as destination
  const baselineRequestCount = h.requests.length;
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), ['7f']);
  assert.equal(cellAt(boardEl, '7g').attributes['data-preview'], 'selected');
  assert.equal(cellAt(boardEl, '7f').attributes['data-preview'], 'destination');

  // 3. Clicking destination 7f sends NO move/confirm_ai/reset/camera/arm request and keeps SFEN/turn unchanged
  cellAt(boardEl, '7f').onclick();
  assert.equal(h.requests.length, baselineRequestCount);
  assert.equal(h.getState().sfen, INITIAL_SFEN);
  assert.equal(h.getState().turn, '先手');
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), ['7f']);

  // 4. Switching to another own piece (5i) and deselecting on second click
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

  // 5. Polling with identical SFEN and side preserves selection; changed SFEN or side clears it
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  h.setState(baseState);
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), ['7f']);

  // Position change clears stale selection
  const movedSfen = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 2';
  h.setState({
    ...baseState,
    sfen: movedSfen,
    board: movedSfen.split(' ')[0],
    turn: '後手',
    legal_moves: ['3c3d'],
    legal_count: 1,
  });
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  // Playing side change on same SFEN clears selection
  h.setState(baseState);
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['7g']);
  h.setState({ ...baseState, ai_side: '先手', ai_turn: true });
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  // 6. Disabled during AI turn and game over
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  h.setState({ ...baseState, ai_turn: false, game_over: true });
  cellAt(boardEl, '7g').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  // 7. Promotion/non-promotion deduplication, drop exclusion, and '+' piece coordinate alignment
  const promoDropSfen = 'lnsgk1snl/1r4g+B1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b P 5';
  h.setState({
    ...baseState,
    sfen: promoDropSfen,
    board: promoDropSfen.split(' ')[0],
    legal_moves: ['8h2b', '8h2b+', 'P*5e', '7f7e'],
    legal_count: 4,
  });
  assert.equal(boardEl.children.length, 81);
  assert.equal(cellAt(boardEl, '2b').children[0].textContent, '馬');
  assert.equal(boardEl.children[17].square, '1b');

  // Drop target 5e has no board source and does not select anything
  cellAt(boardEl, '5e').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), []);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), []);

  // Promotion & non-promotion to same square 2b yield a single destination cell
  cellAt(boardEl, '8h').onclick();
  assert.deepEqual(cellsWithClass(boardEl, 'selected'), ['8h']);
  assert.deepEqual(cellsWithClass(boardEl, 'destination'), ['2b']);

  assert.equal(h.requests.length, baselineRequestCount);
  console.log('Screen preview UI tests OK');
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
