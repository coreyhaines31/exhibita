// The /demo editor: a web copy of Exhibit A's editor on a sample screen.
// The editor itself makes no network calls and stores nothing.
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var svg = document.getElementById('ed-svg');
  if (!svg) return;
  var layer = document.getElementById('ed-marks');
  var overlay = document.getElementById('ed-overlay');
  var canvas = document.getElementById('ed-canvas');
  var statusText = document.querySelector('#ed-status span');
  var statusLight = document.querySelector('#ed-status .ed-light');
  var sayForm = document.getElementById('ed-say');
  var sayInput = document.getElementById('ed-say-input');

  var COLORS = {1: '#ff3b30', 2: '#ffcc00', 3: '#0a84ff', 4: '#34c759'};
  var DEFAULT_COLOR = {arrow: 1, circle: 1, text: 1, step: 1, box: 3, highlight: 2, blur: 1};
  var TOOL_KEYS = {a: 'arrow', c: 'circle', b: 'blur', h: 'highlight', t: 'text', r: 'box', n: 'step', v: 'select'};
  var HINTS = {
    arrow: 'Arrow: click a line of text to point at it, or drag from the tail to the tip.',
    circle: 'Circle: click a line of text to circle it, or drag an oval.',
    blur: 'Blur: click a line of text to blur it, or drag over an area.',
    highlight: 'Highlight: click a line of text, or drag over an area.',
    text: 'Text: click where the label goes, type it, press Return.',
    box: 'Box: click a line of text to box it, or drag a rectangle.',
    step: 'Step: click to drop the next number.',
    select: 'Select: click a mark to pick it, drag to move it, ⌫ to delete it.'
  };
  var VIEW = {w: 760, h: 480, top: 41};

  var targets = [];
  var marks = [];
  var undoStack = [];
  var redoStack = [];
  var tool = 'select';
  var color = null;
  var selected = -1;
  var drag = null;
  var pointer = null;
  var labelEditor = null;

  // Targets: what OCR would find in the capture, one per line of text or control.
  function readTargets() {
    targets = [];
    svg.querySelectorAll('.ed-sample [data-text], .ed-sample [data-kind]').forEach(function (el) {
      var b = el.getBBox();
      targets.push({
        el: el,
        text: el.getAttribute('data-text') || '',
        kind: el.getAttribute('data-kind') || 'text',
        control: el.hasAttribute('data-control'),
        rect: {x: b.x, y: b.y, w: b.width, h: b.height}
      });
    });
    targets.sort(function (p, q) { return p.rect.y - q.rect.y || p.rect.x - q.rect.x; });
  }

  function secrets() { return targets.filter(function (t) { return t.kind !== 'text'; }); }
  function pad(r, dx, dy) { return {x: r.x - dx, y: r.y - dy, w: r.w + dx * 2, h: r.h + dy * 2}; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function colorFor(kind) { return color || DEFAULT_COLOR[kind]; }

  function targetAt(p) {
    var best = null;
    targets.forEach(function (t) {
      var r = pad(t.rect, 4, 4);
      if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) {
        if (!best || r.w * r.h < best.rect.w * best.rect.h) best = t;
      }
    });
    return best;
  }

  // Marks, built the way the app snaps them to a target.
  function markOn(kind, t) {
    var r = t.rect;
    var c = colorFor(kind);
    if (kind === 'circle') return {k: kind, c: c, r: pad(r, 16, 11)};
    if (kind === 'box') return {k: kind, c: c, r: pad(r, 8, 6)};
    if (kind === 'blur') return {k: kind, c: c, r: pad(r, 3, 2)};
    if (kind === 'highlight') return {k: kind, c: c, r: pad(r, 3, 1)};
    if (kind === 'step') {
      var right = r.x + r.w + 22;
      return {k: kind, c: c, x: right < VIEW.w - 18 ? right : r.x - 22, y: r.y + r.h / 2};
    }
    if (kind === 'arrow') return arrowTo(r, c);
    return null;
  }

  function arrowTo(r, c) {
    var head, tail;
    if (r.x > 130) {
      head = {x: r.x - 8, y: r.y + r.h / 2};
      tail = {x: head.x - 95, y: head.y - 58};
    } else {
      head = {x: r.x + r.w / 2, y: r.y + r.h + 6};
      tail = {x: head.x + 60, y: head.y + 75};
    }
    if (tail.y < VIEW.top + 12) tail.y = head.y + 58;
    tail.x = clamp(tail.x, 12, VIEW.w - 12);
    tail.y = clamp(tail.y, VIEW.top + 12, VIEW.h - 12);
    return {k: 'arrow', c: c, x1: tail.x, y1: tail.y, x2: head.x, y2: head.y};
  }

  function rectFrom(a, b) {
    return {x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y)};
  }

  // Undo works on snapshots, one step per change, like the app's transact.
  function transact(change) {
    undoStack.push(JSON.stringify(marks));
    redoStack = [];
    change();
    render();
  }
  function undo() {
    if (!undoStack.length) return say('Nothing to undo.', 'ca');
    redoStack.push(JSON.stringify(marks));
    marks = JSON.parse(undoStack.pop());
    selected = -1;
    render();
    say('Undone.');
  }
  function redo() {
    if (!redoStack.length) return say('Nothing to redo.', 'ca');
    undoStack.push(JSON.stringify(marks));
    marks = JSON.parse(redoStack.pop());
    selected = -1;
    render();
    say('Redone.');
  }

  function el(name, attrs, parent) {
    var node = document.createElementNS(NS, name);
    Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(node);
    return node;
  }

  function order(m) { return m.k === 'highlight' ? 0 : m.k === 'blur' ? 1 : 2; }

  function render() {
    layer.textContent = '';
    var steps = 0;
    var numbered = marks.map(function (m) { return m.k === 'step' ? ++steps : 0; });
    marks.map(function (m, i) { return i; })
      .sort(function (p, q) { return order(marks[p]) - order(marks[q]) || p - q; })
      .forEach(function (i) { draw(marks[i], i, numbered[i]); });
    drawSelection();
  }

  function draw(m, i, number) {
    var g = el('g', {'data-i': i}, layer);
    var c = COLORS[m.c];
    var r = m.r;
    if (m.k === 'highlight') {
      el('rect', {x: r.x, y: r.y, width: r.w, height: r.h, rx: 3, fill: c, 'fill-opacity': .5, style: 'mix-blend-mode:multiply'}, g);
    } else if (m.k === 'blur') {
      el('rect', {x: r.x, y: r.y, width: r.w, height: r.h, rx: 4, fill: '#e3e3e6', filter: 'url(#ed-frost)'}, g);
    } else if (m.k === 'circle') {
      el('ellipse', {cx: r.x + r.w / 2, cy: r.y + r.h / 2, rx: r.w / 2, ry: r.h / 2, fill: 'none', stroke: c, 'stroke-width': 3.5, filter: 'url(#ed-shadow)'}, g);
    } else if (m.k === 'box') {
      el('rect', {x: r.x, y: r.y, width: r.w, height: r.h, rx: 6, fill: 'none', stroke: c, 'stroke-width': 3.5, filter: 'url(#ed-shadow)'}, g);
    } else if (m.k === 'arrow') {
      var angle = Math.atan2(m.y2 - m.y1, m.x2 - m.x1);
      var len = 16;
      var bx = m.x2 - Math.cos(angle) * len;
      var by = m.y2 - Math.sin(angle) * len;
      var wx = Math.sin(angle) * 8;
      var wy = -Math.cos(angle) * 8;
      var shaft = el('g', {filter: 'url(#ed-shadow)'}, g);
      el('line', {x1: m.x1, y1: m.y1, x2: bx, y2: by, stroke: c, 'stroke-width': 4, 'stroke-linecap': 'round'}, shaft);
      el('polygon', {points: [m.x2, m.y2, bx + wx, by + wy, bx - wx, by - wy].join(' '), fill: c, 'stroke-linejoin': 'round', stroke: c, 'stroke-width': 1.5}, shaft);
    } else if (m.k === 'step') {
      var disc = el('g', {filter: 'url(#ed-shadow)'}, g);
      el('circle', {cx: m.x, cy: m.y, r: 15, fill: c, stroke: '#fff', 'stroke-width': 2.5}, disc);
      var n = el('text', {x: m.x, y: m.y + 6, 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 700, fill: m.c === 2 ? '#1c1c1f' : '#fff'}, disc);
      n.textContent = String(number);
    } else if (m.k === 'text') {
      var label = el('g', {filter: 'url(#ed-shadow)'}, g);
      var box = el('rect', {x: m.x, y: m.y, height: 30, rx: 6, fill: c}, label);
      var t = el('text', {x: m.x + 10, y: m.y + 21, 'font-size': 16, 'font-weight': 700, fill: m.c === 2 ? '#1c1c1f' : '#fff'}, label);
      t.textContent = m.s;
      box.setAttribute('width', t.getComputedTextLength() + 20);
    }
  }

  function drawSelection() {
    overlay.textContent = '';
    if (selected < 0 || !marks[selected]) return;
    var g = layer.querySelector('[data-i="' + selected + '"]');
    if (!g) return;
    var b = g.getBBox();
    el('rect', {x: b.x - 5, y: b.y - 5, width: b.width + 10, height: b.height + 10, rx: 4, fill: 'none', stroke: '#b42ee8', 'stroke-width': 1.5, 'stroke-dasharray': '5 4'}, overlay);
  }

  function drawDraft(a, b) {
    overlay.textContent = '';
    var style = {fill: 'none', stroke: '#b42ee8', 'stroke-width': 1.5, 'stroke-dasharray': '5 4'};
    if (tool === 'arrow') {
      el('line', Object.assign({x1: a.x, y1: a.y, x2: b.x, y2: b.y}, style), overlay);
    } else if (tool === 'circle') {
      var r = rectFrom(a, b);
      el('ellipse', Object.assign({cx: r.x + r.w / 2, cy: r.y + r.h / 2, rx: r.w / 2, ry: r.h / 2}, style), overlay);
    } else {
      var q = rectFrom(a, b);
      el('rect', Object.assign({x: q.x, y: q.y, width: q.w, height: q.h}, style), overlay);
    }
  }

  function moveMark(m, dx, dy) {
    if (m.r) { m.r.x += dx; m.r.y += dy; }
    if ('x1' in m) { m.x1 += dx; m.y1 += dy; m.x2 += dx; m.y2 += dy; }
    if (m.k === 'step' || m.k === 'text') { m.x += dx; m.y += dy; }
  }

  function say(text, light) {
    statusText.textContent = text;
    statusLight.className = 'ed-light' + (light ? ' ' + light : '');
  }

  function setTool(next, quiet) {
    finishLabel();
    tool = next;
    document.querySelectorAll('.ed-key[data-tool]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-tool') === tool));
    });
    canvas.setAttribute('data-tool', tool);
    if (tool !== 'select') { selected = -1; drawSelection(); }
    if (!quiet) say(HINTS[tool]);
  }

  function setColor(n) {
    color = n;
    document.querySelectorAll('.ed-colors button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-color')) === n));
    });
    if (selected >= 0 && marks[selected] && marks[selected].k !== 'blur' && marks[selected].c !== n) {
      transact(function () { marks[selected].c = n; });
      say('Colour ' + n + ' on the selected mark.');
    } else {
      say('Colour ' + n + ' for the next marks.');
    }
  }

  function blurSecrets() {
    var found = secrets().filter(function (t) {
      return !marks.some(function (m) { return m.k === 'blur' && covers(m.r, t.rect); });
    });
    if (!found.length) return say('Every secret on this screen is already blurred.');
    transact(function () { found.forEach(function (t) { marks.push(markOn('blur', t)); }); });
    say('Blurred ' + countKinds(found) + '.');
  }

  function covers(r, t) {
    return r.x <= t.x + 1 && r.y <= t.y + 1 && r.x + r.w >= t.x + t.w - 1 && r.y + r.h >= t.y + t.h - 1;
  }

  function countKinds(list) {
    var names = {email: ['email', 'emails'], key: ['API key', 'API keys']};
    var counts = {};
    list.forEach(function (t) { counts[t.kind] = (counts[t.kind] || 0) + 1; });
    return Object.keys(counts).map(function (k) {
      return counts[k] + ' ' + names[k][counts[k] === 1 ? 0 : 1];
    }).join(' and ');
  }

  // Pointer: a click snaps to the line under it, a drag draws.
  function toView(e) {
    var pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    var p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return {x: clamp(p.x, 0, VIEW.w), y: clamp(p.y, 0, VIEW.h)};
  }

  svg.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    finishLabel();
    var p = toView(e);
    var hit = e.target.closest ? e.target.closest('#ed-marks [data-i]') : null;
    if (tool === 'select') {
      selected = hit ? Number(hit.getAttribute('data-i')) : -1;
      drawSelection();
      if (selected >= 0) {
        drag = {start: p, last: p, moving: true, before: JSON.stringify(marks)};
        say('Selected. Drag to move it, ⌫ to delete it, 1 to 4 to recolour it.');
      }
    } else {
      drag = {start: p, last: p};
    }
    if (drag) svg.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  svg.addEventListener('pointermove', function (e) {
    pointer = toView(e);
    if (!drag) return;
    var p = pointer;
    if (drag.moving) {
      moveMark(marks[selected], p.x - drag.last.x, p.y - drag.last.y);
      drag.last = p;
      render();
    } else if (dist(drag.start, p) > 4 && tool !== 'step' && tool !== 'text') {
      drawDraft(drag.start, p);
    }
  });

  svg.addEventListener('pointerup', function (e) {
    if (!drag) return;
    var d = drag;
    drag = null;
    var p = toView(e);
    if (d.moving) {
      if (dist(d.start, p) > 1) {
        undoStack.push(d.before);
        redoStack = [];
        say('Moved.');
      }
      return;
    }
    overlay.textContent = '';
    if (dist(d.start, p) <= 4 || tool === 'step' || tool === 'text') click(p);
    else dragged(d.start, p);
  });

  svg.addEventListener('pointercancel', function () { drag = null; overlay.textContent = ''; });

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function click(p) {
    if (tool === 'step') {
      transact(function () { marks.push({k: 'step', c: colorFor('step'), x: p.x, y: p.y}); });
      return say('Step ' + marks.filter(function (m) { return m.k === 'step'; }).length + '.');
    }
    if (tool === 'text') return startLabel(p);
    var t = targetAt(p);
    if (t) {
      var m = markOn(tool, t);
      transact(function () { marks.push(m); });
      return say(done(tool, t) + '.');
    }
    if (tool === 'circle') {
      transact(function () { marks.push({k: 'circle', c: colorFor('circle'), r: {x: p.x - 40, y: p.y - 24, w: 80, h: 48}}); });
      return say('Circled that spot. Click a line of text to circle the words.');
    }
    if (tool === 'arrow') {
      transact(function () { marks.push(arrowTo({x: p.x + 8, y: p.y, w: 0, h: 0}, colorFor('arrow'))); });
      return say('Pointed at that spot.');
    }
    say('No text there. Drag to draw a ' + (tool === 'highlight' ? 'highlight' : tool) + ' instead.', 'ca');
  }

  function dragged(a, b) {
    if (tool === 'arrow') {
      transact(function () { marks.push({k: 'arrow', c: colorFor('arrow'), x1: a.x, y1: a.y, x2: b.x, y2: b.y}); });
      return say('Arrow drawn.');
    }
    var r = rectFrom(a, b);
    transact(function () { marks.push({k: tool, c: colorFor(tool), r: r}); });
    say({circle: 'Circle', box: 'Box', blur: 'Blur', highlight: 'Highlight'}[tool] + ' drawn.');
  }

  function done(kind, t) {
    var name = t.kind === 'email' ? 'the email' : t.kind === 'key' ? 'the API key' : '“' + t.text + '”';
    return {arrow: 'Pointed at ', circle: 'Circled ', blur: 'Blurred ', highlight: 'Highlighted ', box: 'Boxed ', step: 'Numbered '}[kind] + name;
  }

  // Text labels are typed in place.
  function startLabel(p) {
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'ed-label-input';
    input.placeholder = 'Type a label';
    input.setAttribute('aria-label', 'Label text');
    input.style.left = (p.x / VIEW.w * 100) + '%';
    input.style.top = (p.y / VIEW.h * 100) + '%';
    canvas.appendChild(input);
    labelEditor = {input: input, p: p};
    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finishLabel(); }
      if (e.key === 'Escape') { e.preventDefault(); cancelLabel(); }
    });
    input.addEventListener('blur', function () { setTimeout(finishLabel, 0); });
    setTimeout(function () { input.focus(); }, 0);
    say('Type the label, then press Return.');
  }

  function finishLabel() {
    if (!labelEditor) return;
    var le = labelEditor;
    labelEditor = null;
    var text = le.input.value.trim().slice(0, 40);
    le.input.remove();
    if (!text) return;
    transact(function () { marks.push({k: 'text', c: colorFor('text'), x: Math.min(le.p.x, VIEW.w - 60), y: Math.max(le.p.y - 15, VIEW.top + 4), s: text}); });
    say('Label “' + text + '” added.');
  }

  function cancelLabel() {
    if (!labelEditor) return;
    labelEditor.input.remove();
    labelEditor = null;
    say('Label cancelled.');
  }

  // Typed instructions: a small copy of the app's grammar. Plain commands only;
  // anything that needs judgement goes to a local model in the app, and there is none here.
  var VERBS = [
    [/^(?:please\s+)?(?:blur|hide|redact|obscure|mask)\b/, 'blur'],
    [/^(?:please\s+)?(?:circle|ring)\b/, 'circle'],
    [/^(?:please\s+)?(?:highlight)\b/, 'highlight'],
    [/^(?:please\s+)?(?:box|outline|frame|put a box around|draw a box around)\b/, 'box'],
    [/^(?:please\s+)?(?:point (?:at|to)|arrow (?:at|to)|add an arrow (?:at|to)|draw an arrow (?:at|to)|point)\b/, 'arrow'],
    [/^(?:please\s+)?(?:number|step|put a step on|add a step (?:on|to))\b/, 'step']
  ];
  var KINDS = [
    [/^(?:e-?mails?|e-?mail address(?:es)?)$/, ['email']],
    [/^(?:api keys?|keys?|tokens?|api tokens?)$/, ['key']],
    [/^(?:secrets?|everything secret|everything sensitive|sensitive (?:info|information|data))$/, ['email', 'key']],
    [/^(?:cards?|card numbers?|credit cards?)$/, ['card']],
    [/^(?:phones?|phone numbers?)$/, ['phone']]
  ];
  var JUDGEMENT = /\b(?:anything|whatever|identif\w*|personal|customers?|private|who)\b/;
  var KIND_NAMES = {card: 'card numbers', phone: 'phone numbers'};

  function clean(s) {
    return s.toLowerCase().replace(/[“”"’]/g, '').replace(/\s+/g, ' ').trim();
  }

  function phraseOf(s) {
    return s.replace(/^(?:all of )?(?:the |every |all the |all |each |this |that )+/, '')
      .replace(/\s+(?:button|link|line|text|field|label|row|tab)$/, '')
      .replace(/[.!?]+$/, '').trim();
  }

  function interpret(raw) {
    var text = clean(raw).replace(/[.!?]+$/, '');
    if (!text) return;
    if (JUDGEMENT.test(text)) {
      return say('That needs judgement, so the app sends it to a local model on your Mac. This page has no model, so nothing changed.', 'ca');
    }
    // Commas split clauses, except inside dates and amounts ("December 1, 2026").
    var clauses = text.split(/\s*,(?!\s*\d)\s*(?:and\s+|then\s+)?|\s+and then\s+|\s+then\s+|\s+and\s+/);
    var verb = null;
    var ops = [];
    var unknown = [];
    var missing = [];
    clauses.forEach(function (clause) {
      if (!clause) return;
      var matched = false;
      VERBS.forEach(function (v) {
        if (matched) return;
        var m = clause.match(v[0]);
        if (m) { verb = v[1]; clause = clause.slice(m[0].length).trim(); matched = true; }
      });
      if (!verb) { unknown.push(clause); return; }
      var phrase = phraseOf(clause);
      if (phrase === 'this' || phrase === 'here' || phrase === 'it' || phrase === '') {
        var t = pointer && targetAt(pointer);
        if (t) ops.push({verb: verb, targets: [t]});
        else missing.push('what the pointer is on (point at the screen first)');
        return;
      }
      var kind = null;
      KINDS.forEach(function (k) { if (!kind && k[0].test(phrase)) kind = k[1]; });
      if (kind) {
        var found = targets.filter(function (t) { return kind.indexOf(t.kind) >= 0; });
        if (found.length) ops.push({verb: verb, targets: found});
        else missing.push(kind.map(function (k) { return KIND_NAMES[k] || k; }).join(' or '));
        return;
      }
      var hits = matchText(phrase, verb === 'blur');
      if (hits.length) ops.push({verb: verb, targets: hits});
      else missing.push(clause.replace(/^(?:the|every|all|each) /, '').replace(/[.!?]+$/, ''));
    });
    if (!ops.length && !missing.length) {
      return say('The built-in commands start with blur, circle, highlight, box, point at or number. Try one of the examples.', 'ca');
    }
    var added = [];
    ops.forEach(function (op) {
      op.targets.forEach(function (t) {
        if (op.verb === 'blur' && marks.some(function (m) { return m.k === 'blur' && covers(m.r, t.rect); })) return;
        added.push(markOn(op.verb, t));
      });
    });
    if (added.length) transact(function () { added.forEach(function (m) { marks.push(m); }); });
    var parts = ops.map(summary).join(', ');
    parts = parts.charAt(0).toUpperCase() + parts.slice(1);
    var line = parts ? parts + '.' : 'Nothing marked.';
    if (missing.length) line += ' Couldn’t find: ' + missing.join(', ') + '.';
    say(line, missing.length ? 'ca' : null);
  }

  function matchText(phrase, all) {
    var words = phrase.replace(/[^\w$/@.,\s-]/g, '');
    var hits = targets.filter(function (t) { return t.kind === 'text' && clean(t.text).indexOf(words) >= 0; });
    if (all || hits.length <= 1) return hits;
    var exact = hits.filter(function (t) { return clean(t.text) === words; });
    return [(exact[0] || hits.sort(function (p, q) { return p.text.length - q.text.length; })[0])];
  }

  function summary(op) {
    var verbs = {blur: 'blurred', circle: 'circled', highlight: 'highlighted', box: 'boxed', arrow: 'pointed at', step: 'numbered'};
    var v = verbs[op.verb];
    var secret = op.targets.every(function (t) { return t.kind !== 'text'; });
    var what = secret ? countKinds(op.targets) : op.targets.map(function (t) { return '"' + t.text + '"'; }).join(' and ');
    return v + ' ' + what;
  }

  // Toolbar and keys.
  document.querySelectorAll('.ed-key[data-tool]').forEach(function (b) {
    b.addEventListener('click', function () { setTool(b.getAttribute('data-tool')); });
  });
  document.querySelectorAll('.ed-colors button').forEach(function (b) {
    b.addEventListener('click', function () { setColor(Number(b.getAttribute('data-color'))); });
  });
  document.querySelectorAll('[data-action]').forEach(function (b) {
    b.addEventListener('click', function () { act(b.getAttribute('data-action')); });
  });
  document.querySelectorAll('[data-say]').forEach(function (b) {
    b.addEventListener('click', function () {
      sayInput.value = b.getAttribute('data-say');
      sayForm.requestSubmit();
    });
  });
  sayForm.addEventListener('submit', function (e) {
    e.preventDefault();
    interpret(sayInput.value);
    sayForm.querySelector('button').focus({preventScroll: true});
    document.getElementById('editor').scrollIntoView({block: 'nearest'});
  });
  sayInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sayForm.requestSubmit(); }
    if (e.key === 'Escape') { sayInput.blur(); say(HINTS[tool]); }
  });

  function act(action) {
    if (action === 'secrets') blurSecrets();
    if (action === 'say') voice();
    if (action === 'type') { sayInput.focus(); sayInput.select(); say('Type an instruction, then press Return.'); }
    if (action === 'undo') undo();
    if (action === 'redo') redo();
    if (action === 'reset') reset();
  }

  function voice() {
    sayInput.focus();
    sayInput.select();
    say('In the app you hold D, speak, and let go; speech becomes text on your Mac. This page has no microphone, so type it instead.');
  }

  function deleteSelected() {
    if (selected < 0) return say('Select a mark with V first.', 'ca');
    transact(function () { marks.splice(selected, 1); selected = -1; });
    say('Deleted.');
  }

  function typing(target) {
    return target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
  }

  document.addEventListener('keydown', function (e) {
    if (typing(e.target)) return;
    var key = e.key;
    var lower = key.length === 1 ? key.toLowerCase() : key;
    if ((e.metaKey || e.ctrlKey) && lower === 'z') {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (lower === 'b' && e.shiftKey) { e.preventDefault(); return blurSecrets(); }
    if (TOOL_KEYS[lower] && !e.shiftKey) { e.preventDefault(); return setTool(TOOL_KEYS[lower]); }
    if (/^[1-4]$/.test(key)) { e.preventDefault(); return setColor(Number(key)); }
    if (lower === 'd' && !e.repeat) { e.preventDefault(); return voice(); }
    if (key === '/') { e.preventDefault(); return act('type'); }
    var free = !(e.target.closest && e.target.closest('a, button, summary, select'));
    if (key === 'Backspace' || key === 'Delete') { e.preventDefault(); return deleteSelected(); }
    if (key === 'Escape') {
      selected = -1;
      drawSelection();
      return say('In the app, Esc closes the editor and keeps the capture in history.');
    }
    if (key === 'Enter' && free) {
      e.preventDefault();
      say('In the app, Return copies the finished image and closes the editor. This page copies and saves nothing.');
    }
  });

  function reset() {
    finishLabel();
    marks = [];
    undoStack = [];
    redoStack = [];
    selected = -1;
    color = null;
    document.querySelectorAll('.ed-colors button').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
    setTool('select', true);
    sayForm.reset();
    secrets().filter(function (t) { return t.kind === 'key'; }).forEach(function (t) { marks.push(markOn('blur', t)); });
    render();
    say('API key hidden. Try the sample or type your own instruction.');
  }

  function start() {
    readTargets();
    reset();
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(start);
  else start();
})();
