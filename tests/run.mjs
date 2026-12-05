/* Headless logic tests for The Last Bell.
   Run with:  node --test tests/
   The game is one HTML file, so the harness boots its script in a vm with a stubbed
   canvas and DOM; nothing is shipped with the site and there is still no build step. */
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const code = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));

function makeContext() {
  const store = new Map();
  const gradient = { addColorStop() {} };
  const noop = () => {};
  const ctx2d = new Proxy(
    {
      measureText: (s) => ({ width: String(s).length * 7 }),
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
    },
    { get: (o, k) => (k in o ? o[k] : noop), set: () => true }
  );

  const el = (id = '') => ({
    id,
    style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    clientWidth: 480,
    clientHeight: 270,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 270 }),
    getContext: () => ctx2d,
    addEventListener() {},
    closest() { return null; },
    releasePointerCapture() {},
    append() {},
  });

  const canvas = el('c');
  canvas.width = 480;
  canvas.height = 270;

  const document = {
    body: el('body'),
    hidden: false,
    getElementById: (id) => (id === 'c' ? canvas : el(id)),
    createElement: (tag) => el(tag),
    addEventListener() {},
    removeEventListener() {},
    elementFromPoint: () => null,
    getSelection: () => null,
  };

  const ctx = {
    document,
    innerWidth: 390,
    innerHeight: 844,
    devicePixelRatio: 3,
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0,
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    console,
    navigator: { userAgent: 'node-test' },
    location: { protocol: 'http:', reload() {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    matchMedia: () => ({ matches: false }),
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  return vm.createContext(ctx);
}

const ctx = makeContext();
vm.runInContext(code, ctx, { filename: 'index.html' });
const ev = (expr) => vm.runInContext(expr, ctx);
const js = (expr) => JSON.parse(JSON.stringify(ev(expr)));

test('the whole script parses and boots a world', () => {
  assert.equal(ev('typeof step'), 'function');
  assert.equal(ev('mode'), 'title');
  assert.ok(ev('foes.length') > 0);
});

test('zoneOf covers every boundary', () => {
  assert.equal(ev('zoneOf(0)'), 0);
  assert.equal(ev('zoneOf(ZSTART[1]-1)'), 0);
  assert.equal(ev('zoneOf(ZSTART[1])'), 1);
  assert.equal(ev('zoneOf(WORLD-1)'), 4);
  assert.equal(ev('zoneOf(WORLD+500)'), 4);
});

test('a save round-trips through localStorage', () => {
  ev('K.cp=3;K.sigils=[1,0,1,0,0];K.relic=1;K.hand=1;K.candleDead=1;K.hint=1;syncK();save()');
  ev('K.cp=0;K.sigils=[0,0,0,0,0];K.relic=0;K.hand=0;K.candleDead=0;syncK()');
  assert.equal(ev('load()'), true);
  assert.equal(ev('K.cp'), 3);
  assert.equal(ev('K.sigils.join("")'), '10100');
  assert.equal(ev('K.maxhp'), 120);
  assert.equal(ev('K.hand'), 1);
  assert.equal(ev('K.candleDead'), 1);
});

test('a corrupt or newer save is refused instead of half-read', () => {
  ev('localStorage.setItem(SAVE,"not json")');
  assert.equal(ev('load()'), false);
  ev('localStorage.setItem(SAVE,JSON.stringify({v:99,cp:4}))');
  assert.equal(ev('load()'), false);
});

test('blade windows: light, recovery, and the wider heavy', () => {
  ev('spawn(60,202)');
  assert.equal(ev('p.atk=.12;p.heavy=0;bladeBox().w'), 24);
  assert.equal(ev('p.atk=.3;bladeBox()'), null);
  assert.equal(ev('p.atk=.2;p.heavy=1;bladeBox().w'), 38);
});

test('a menu tap lands in the right row at both drawn edges', () => {
  ev('spawn(60,202);K.mute=0');
  ev('menuTap({x:MENU.ox+20,y:MENU.oy+MENU.og-0.001})');
  assert.equal(ev('K.mute'), 1, 'bottom edge of row 1 toggles sound');
  ev('menuTap({x:MENU.ox+20,y:MENU.oy+MENU.og+11})');
  assert.equal(ev('K.mute'), 0, 'centre of row 1 toggles it back');
  ev('K.text=1;menuTap({x:MENU.ox+20,y:MENU.oy+MENU.og*7})');
  assert.equal(ev('K.text'), 1, 'below the last row does nothing');
});

test('the road rows only travel to a shrine you have lit', () => {
  ev('K.cp=0;buildWorld();spawn(shrines[0].x+10,202);paused=0;mode="play"');
  ev('menuTap({x:MENU.mx+10,y:MENU.my+MENU.mh*2.5})');
  assert.equal(ev('zone'), 0, 'zone 2 is still shut');
  ev('menuTap({x:MENU.mx+10,y:MENU.my+MENU.mh*0.5})');
  assert.equal(ev('zone'), 0);
});

test('zero-width solids are open gates, not walls', () => {
  assert.equal(ev('solidHit([10,10,0,40],{x:10,y:10,w:10,h:10})'), false);
  assert.equal(ev('solidHit([10,10,5,40],{x:10,y:10,w:10,h:10})'), true);
  assert.equal(ev('hit([50,10,10,10],{x:59.9,y:10,w:10,h:10})'), true);
  assert.equal(ev('hit([50,10,10,10],{x:60,y:10,w:10,h:10})'), false);
});

test('relic and story vigil widen life and flasks', () => {
  ev('K.relic=0;K.story=0;K.warden=0;syncK()');
  assert.equal(ev('K.maxhp'), 100);
  assert.equal(ev('K.maxflask'), 3);
  ev('K.relic=1;K.story=1;K.warden=2;K.hp=999;syncK()');
  assert.equal(ev('K.maxhp'), 120);
  assert.equal(ev('K.maxflask'), 5);
  assert.equal(ev('K.hp'), 120);
});

test('deaths are noted in one place, capped at three shades', () => {
  ev('K.graves=[];noteGrave(100,0);noteGrave(110,0);noteGrave(400,1)');
  assert.equal(ev('K.graves.length'), 2);
  assert.equal(ev('K.graves[0].n'), 2, 'a nearby death stacks');
  ev('noteGrave(600,1);noteGrave(900,2);noteGrave(1200,3)');
  assert.equal(ev('K.graves.length'), 3);
  assert.equal(ev('K.graves[2].zi'), 3, 'the oldest shade is dropped');
});

test('clock formats whole minutes', () => {
  assert.equal(ev('clock(0)'), '0:00');
  assert.equal(ev('clock(65.4)'), '1:05');
  assert.equal(ev('clock(-9)'), '0:00');
});

test('endings dedupe and keep the fastest vigil', () => {
  ev('K.endings=[];K.best={};K.lastEnd=0');
  ev('runT=61.4;recordEnding(1)');
  assert.equal(ev('K.best[1]'), 61);
  ev('runT=120;recordEnding(1)');
  assert.equal(ev('K.best[1]'), 61, 'a slower run does not overwrite');
  assert.equal(ev('K.endings.length'), 1);
  assert.equal(ev('K.lastEnd'), 1);
  ev('runT=40;recordEnding(3)');
  assert.equal(ev('K.best[3]'), 40);
});

test('every ember is reachable, and the fifth is hers', () => {
  ev('K.candleDead=0;K.sigils=[0,0,0,0,0];buildWorld()');
  assert.equal(ev('items.filter(i=>i.kind==="sigil").length'), 4, 'four lie in the world');
  assert.equal(ev('items.some(i=>i.kind==="sigil"&&i.n===4)'), false);
  ev('K.candleDead=1;buildWorld()');
  assert.equal(ev('items.filter(i=>i.kind==="sigil").length'), 5);
  assert.equal(ev('npcs.some(n=>n.who==="candle")'), false, 'she is gone when dead');
});

test('cutting the Candlewife drops the last ember once', () => {
  ev('K.candleDead=0;K.sigils=[0,0,0,0,0];buildWorld()');
  ev('const n=npcs.find(q=>q.who==="candle");spawn(n.x-16,202);mode="play";paused=0;p.face=1;p.atk=.12;p.hitSet.clear()');
  ev('step(.001)');
  assert.equal(ev('K.candleDead'), 1);
  assert.equal(ev('items.some(i=>i.kind==="sigil"&&i.n===4)'), true);
  const before = ev('items.length');
  ev('p.atk=.12;p.hitSet.clear();step(.001)');
  assert.equal(ev('items.length'), before, 'a second swing drops nothing more');
});

test('a shield stops a light cut and breaks under the finisher', () => {
  ev('K.candleDead=0;buildWorld()');
  ev('const e=foes.find(f=>f.kind==="penitent");spawn(e.x-16,202);mode="play";paused=0;p.face=1;p.hitSet.clear();p.atk=.12;p.heavy=0;p.atkDmg=35;e.state="guard";e.t=1');
  ev('step(.001)');
  assert.equal(ev('foes.find(f=>f.kind==="penitent").hp'), 70, 'the guard eats it');
  ev('(()=>{const e=foes.find(f=>f.kind==="penitent");p.atk=.2;p.heavy=1;p.hitSet.clear();hitstop=0;e.state="guard";e.t=1;e.x=p.x+13})()');
  ev('step(.001)');
  assert.equal(ev('foes.find(f=>f.kind==="penitent").hp'), 35, 'the finisher lands');
  assert.equal(ev('foes.find(f=>f.kind==="penitent").state'), 'stun');
  assert.ok(ev('foes.find(f=>f.kind==="penitent").t') > 0.5, 'and leaves the guard open');
});

test('holding attack swings again without a fresh tap', () => {
  ev('K.candleDead=1;buildWorld();spawn(shrines[0].x+10,202);mode="play";paused=0;p.st=100;p.combo=0;keys.a=1');
  ev('step(.016)');
  assert.ok(ev('p.atk') > 0, 'the held button starts a swing');
  assert.ok(ev('p.st') < 100);
  keysOff();
  function keysOff() { ev('keys.a=0'); }
});

test('the first finisher teaches itself once', () => {
  ev('K.hint=0;K.candleDead=1;buildWorld();spawn(shrines[0].x+10,202);mode="play";paused=0;p.st=100;p.combo=1;p.comboT=.8;p.rest=0');
  ev('p.atk=0;keys.a=1');
  ev('step(.016)');
  assert.equal(ev('K.hint'), 1, 'the hint is spent');
  assert.match(ev('msg'), /finisher/i);
  ev('keys.a=0');
});

test('the title, ending, gallery, pause and diagnostics cards all draw', () => {
  ev('K.endings=[1,3];K.lastEnd=1;mode="title";draw()');
  ev('K.lastEnd=2;draw()');
  ev('K.lastEnd=3;draw()');
  ev('ending=3;K.candleDead=1;mode="ending";draw()');
  ev('ending=2;mode="ending";draw()');
  ev('mode="gallery";draw()');
  ev('mode="play";paused=1;draw()');
  ev('paused=0;diag=1;draw()');
  ev('diag=0;1');
  assert.equal(ev('mode'), 'play');
});

test('the HUD survives a full-health, three-pip frame', () => {
  ev('mode="play";paused=0;spawn(200,202);p.combo=2;K.sigils=[1,1,1,1,1];hud()');
  assert.equal(ev('countSigils()'), 5);
});

test('the frame watchdog only cuts effects when the frame rate is genuinely low', () => {
  ev('autoFx=0;slowT=0;fpsAvg=0;K.fx=2');
  for (let i = 0; i < 40; i++) ev('perfWatch(.016)');
  assert.equal(ev('autoFx'), 0, '60fps keeps the decoration');
  for (let i = 0; i < 200; i++) ev('perfWatch(.03)');
  assert.equal(ev('autoFx'), 1, '30fps drops it');
  assert.equal(ev('fxOn()'), false);
  ev('autoFx=0;fpsAvg=0;slowT=0');
});

test('every pose of both sheets bakes to its own canvas', () => {
  assert.equal(ev('Object.keys(KSPR).length'), 10);
  assert.equal(ev('Object.keys(SKSPR).length'), 10);
  assert.ok(ev('KSPR.jump.r.every(r=>r.length===KSPR.jump.r[0].length)'));
  assert.ok(ev('SKSPR.hurt.r.every(r=>r.length===SKSPR.hurt.r[0].length)'));
  const k = js('(()=>{const s=kSprite("jump");return {w:s.cv.width,h:s.cv.height,y:s.y}})()');
  assert.equal(k.h, ev('KSPR.jump.r.length'));
  assert.equal(k.w, ev('KSPR.jump.r[0].length'));
  assert.equal(k.y, -k.h, 'the pose sits with its feet on the origin');
});

test('the knight picks his pose from the state he is in', () => {
  ev('spawn(60,202);mode="play";p.roll=0;p.atk=0;p.ground=1;p.vx=0');
  assert.equal(ev('knightFrame()'), 'idle');
  assert.equal(ev('p.atk=.5;p.heavy=1;knightFrame()'), 'attack');
  assert.equal(ev('p.atk=.2;p.heavy=1;knightFrame()'), 'hurt');
  assert.equal(ev('p.atk=0;p.roll=.2;knightFrame()'), 'dash');
  assert.equal(ev('p.roll=0;p.ground=0;p.vy=-40;knightFrame()'), 'jump');
  assert.equal(ev('p.vy=40;knightFrame()'), 'fall');
});

test('the dead pick their pose from the fight states', () => {
  ev('var tf=mkFoe(700,600,800,"skeleton");p.x=700;p.y=204');
  assert.equal(ev('tf.state="wind";skelFrame(tf)'), 'attack');
  assert.equal(ev('tf.state="strike";skelFrame(tf)'), 'hurt');
  assert.equal(ev('tf.state="stun";skelFrame(tf)'), 'idle');
  assert.equal(ev('tf.state="walk";tf.die=.2;skelFrame(tf)'), 'die');
  assert.equal(ev('tf.die=0;tf.x=900;skelFrame(tf)'), 'walk');
  assert.equal(ev('tf.x=720;skelFrame(tf)'), 'run');
});

test('the epilogue remembers who stood with you', () => {
  ev('K.warden=0;K.candleDead=0;K.graves=[]');
  assert.equal(ev('endingText(1)'), ev('ENDINGS[1].s'), 'alone, the plain words');
  ev('K.warden=2');
  assert.equal(ev('endingText(1)'), ev('ENDINGS[1].s2'), 'with the Warden at your back');
  ev('K.graves=[{x:1,zi:0,n:1},{x:2,zi:0,n:1},{x:3,zi:1,n:1}]');
  assert.equal(ev('endingText(2)'), ev('ENDINGS[2].s2'), 'three of your own dead behind you');
  ev('K.candleDead=1');
  assert.equal(ev('endingText(3)'), ev('ENDINGS[3].s2'), 'and hers');
  ev('K.warden=0;K.candleDead=0;K.graves=[]');
});
