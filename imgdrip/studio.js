'use strict';
const el = id => document.getElementById(id);
const hex = values => '#' + values.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
const rgb = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const canvas = el('canvas');
const frame = el('frame');
const source = el('source');
let originalPalette, points = [], reserve = [], selected = 0;
const parameterIds = ['soft', 'warp', 'grain', 'saturation'];
let version = 0;
let markersVisible = true, pictureKey = false, pictureHover = false, picking = false;
let hue = 360, saturation = 0, brightness = 0;
const dimensions = () => el('canvas-size').value.split(',').map(Number);
const workspace = document.querySelector('main');
const settings = document.querySelector('.settings');
const dock = document.querySelector('.dock');
const rail = document.querySelector('.editor-rail');
const controlPanel = document.querySelector('.controls');
const coverage = document.querySelector('.coverage');
const picker = el('picker');
const body = document.body;
let startup = el('startup');
const coarse = matchMedia('(any-pointer: coarse)');
const touchDevice = () => coarse.matches || navigator.maxTouchPoints > 0;
const hoverPointer = matchMedia('(any-hover: hover)');
const touchOnly = () => touchDevice() && !hoverPointer.matches;
let layout, compact, unified;
let tool = 'soft';
let picturePinned = false;
let editorWidth, editorHeight;

function revealInStrip(item) {
  const strip = item?.closest('.strip');
  if (!strip || strip.scrollWidth <= strip.clientWidth) return;
  const viewport = strip.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  const inset = parseFloat(getComputedStyle(strip).paddingLeft);
  if (rect.left < viewport.left + inset) strip.scrollLeft += rect.left - viewport.left - inset;
  else if (rect.right > viewport.right - inset) strip.scrollLeft += rect.right - viewport.right + inset;
}

function selectTool(id) {
  tool = id;
  for (const input of document.querySelectorAll('.parameter input')) {
    input.closest('.parameter').classList.toggle('active', input.id === id);
  }
  for (const button of document.querySelectorAll('[data-tool]')) {
    button.setAttribute('aria-pressed', button.dataset.tool === id);
  }
  if (compact) revealInStrip(document.querySelector('.tools [aria-pressed=true]'));
  if (unified && id === 'coverage') revealInStrip(el('colors').children[selected]);
}

for (const button of document.querySelectorAll('[data-tool]')) {
  button.onclick = () => {
    selectTool(button.dataset.tool);
    update(false);
  };
}

function positionOverlays() {
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const height = viewport?.height ?? innerHeight;
  const typing = document.activeElement === el('hex') && !picker.inert;
  body.style.setProperty('--visible-height', height + 'px');
  body.style.setProperty('--visible-top', top + 'px');
  body.classList.toggle('hex-entry', typing && layout === 'landscape');
  if (picker.inert || layout === 'landscape') return;
  const anchor = unified ? coverage : document.querySelector('.color-host');
  const rect = anchor.getBoundingClientRect();
  let left = unified ? rect.left + (rect.width - picker.offsetWidth) / 2 : rect.left;
  if (layout === 'desktop') {
    left = Math.min(left, settings.getBoundingClientRect().left - picker.offsetWidth);
  }
  const gap = unified && editorWidth >= 600 ? 16 : 12;
  const bottom = Math.min(rect.top - gap, top + height - (editorWidth >= 390 ? 18 : 16));
  picker.style.setProperty('--picker-left', clamp(left, 0, innerWidth - picker.offsetWidth) + 'px');
  picker.style.setProperty('--picker-top', Math.max(top, bottom - picker.offsetHeight) + 'px');
}

function layoutEditor() {
  // Some browsers resize the layout viewport as well as the visual viewport for the IME.
  const typing = document.activeElement === el('hex') && !picker.inert;
  if (typing && innerWidth === editorWidth && innerHeight < editorHeight - 100) {
    positionOverlays();
    return;
  }
  editorWidth = innerWidth;
  editorHeight = innerHeight;
  body.style.setProperty('--editor-height', editorHeight + 'px');
  body.classList.toggle('low-height', editorHeight < 480);
  const portrait = editorWidth <= editorHeight;
  compact = portrait || editorWidth < 1024 || editorHeight < 600;
  unified = compact || touchDevice();
  const next = portrait ? 'portrait' : compact ? 'landscape' : 'desktop';
  if (layout !== next) {
    frame.classList.remove('resizing');
    if (layout) body.classList.remove(layout);
    layout = next;
    body.classList.add(layout);
    rail.scrollTop = 0;
  }
  body.classList.toggle('compact', compact);
  body.classList.toggle('unified', unified);
  peek.classList.toggle('muted', !touchDevice());
  peek.title = touchOnly() ? 'Show picture' : 'Show picture · Hold P';
  if (!touchDevice()) picturePinned = false;
  body.classList.toggle('tablet', unified && !compact);
  body.classList.toggle('short-bar', compact && (!portrait || editorWidth < 600));
  if (compact && coverage.parentElement !== settings) settings.prepend(coverage);
  if (!compact && coverage.parentElement !== dock) dock.lastElementChild.before(coverage);
  if (unified) showShortcuts(false);
  el('reset-palette').title = unified ? 'Reset all settings' : 'Reset palette and colors';
  el('reset-palette').setAttribute('aria-label', el('reset-palette').title);
  for (const button of document.querySelectorAll('.swatch')) configureSwatch(button);
  if (unified && !picker.inert) tool = 'coverage';
  selectTool(tool);
  revealInStrip(document.querySelector('.selector[aria-expanded=true]'));
  updateMode();
  update();
  fitCanvas();
  positionOverlays();
  if (!el('tour').hidden) tour.layout();
}

function gradientSettings(w, h) {
  // Anchor the distortion to the imported layout even as markers move.
  const [first, second = first] = originalPalette.active;
  return {
    w, h,
    points: points.map(p => ({...p, color: rgb(p.color)})),
    angle: Number(el('angle').value) * Math.PI / 180,
    soft: Number(el('soft').value),
    saturation: Number(el('saturation').value) / 100,
    warp: Number(el('warp').value) / 100,
    grain: Number(el('grain').value) * .36,
    phaseX: first.x * 5, phaseY: second.y * 5,
  };
}

function finishStartup() {
  if (!startup) return;
  const splash = startup;
  startup = null;
  rail.inert = shortcuts.inert = false;
  if (points.length) tour.firstVisit();
  // Don't fade a blank screen if the first frame beat the logo's CSS delay.
  if (getComputedStyle(splash.querySelector('.startup-mark')).visibility === 'hidden' ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) {
    splash.remove();
    return;
  }
  splash.setAttribute('aria-hidden', 'true');
  splash.classList.add('leaving');
  splash.addEventListener('transitionend', () => splash.remove(), {once: true});
}

function paint(target, pixels) {
  if (target.width !== pixels.width) target.width = pixels.width;
  if (target.height !== pixels.height) target.height = pixels.height;
  target.getContext('2d').putImageData(pixels, 0, 0);
  if (target === canvas) finishStartup();
}

function extract(img){
  const sample=document.createElement('canvas'), ratio=Math.min(1,256/Math.max(img.width,img.height));
  sample.width=Math.max(1,Math.round(img.width*ratio));sample.height=Math.max(1,Math.round(img.height*ratio));
  const ctx=sample.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.drawImage(img,0,0,sample.width,sample.height);
  const data=ctx.getImageData(0,0,sample.width,sample.height).data, bins=new Map();
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]<24)continue;
    const key=(data[i]>>4)*256+(data[i+1]>>4)*16+(data[i+2]>>4);
    const b=bins.get(key)||{rgb:[0,0,0],x:0,y:0,n:0};bins.set(key,b);
    const pixel=i/4; b.x+=(pixel%sample.width+.5)/sample.width;b.y+=(Math.floor(pixel/sample.width)+.5)/sample.height;
    for(let c=0;c<3;c++)b.rgb[c]+=data[i+c];b.n++;
  }
  const groups=[...bins.values()].sort((a,b)=>b.n-a.n);
  if(!groups.length)throw Error('The picture is fully transparent.');
  groups.forEach(b=>b.rgb=b.rgb.map(v=>v/b.n));
  const dist=(a,b)=>a.reduce((s,v,i)=>s+(v-b[i])**2,0);
  // Group neighbouring shades before ranking them by combined pixel count.
  const clusters=[];
  for(const bin of groups){
    let nearest, best=48**2;
    for(const cluster of clusters){
      const distance=dist(bin.rgb,cluster.rgb);
      if(distance<best){nearest=cluster;best=distance}
    }
    if(!nearest){clusters.push({...bin,rgb:[...bin.rgb]});continue}
    const count=nearest.n+bin.n;
    nearest.rgb=nearest.rgb.map((v,i)=>(v*nearest.n+bin.rgb[i]*bin.n)/count);
    nearest.n=count;nearest.x+=bin.x;nearest.y+=bin.y;
  }
  clusters.sort((a,b)=>b.n-a.n);
  const samples=clusters.reduce((sum,c)=>sum+c.n,0);
  const kept=clusters.slice(0,4).filter((c,i)=>i===0||c.n>=samples*.05);
  const accentSlots=Math.min(2,4-kept.length);
  for(let slot=0;slot<accentSlots;slot++){
    let best=null, bestScore=0;
    for(const c of clusters){
      if(c.n<Math.max(4,samples*.0025))continue;
      const separation=Math.min(...kept.map(k=>dist(k.rgb,c.rgb)));
      if(separation<80**2)continue;
      const score=c.n*separation;
      if(score>bestScore){best=c;bestScore=score}
    }
    if(!best)break;
    kept.push(best);
  }
  const total=kept.reduce((sum,c)=>sum+c.n,0);
  const palette=[];
  for(const c of kept){
    const origin={x:c.x/c.n,y:c.y/c.n};
    // Preserve the measured position where possible. For overlapping
    // centroids choose the closest free position on a deterministic grid.
    const clamp=v=>Math.max(.07,Math.min(.93,v));
    let pos={x:clamp(origin.x),y:clamp(origin.y)};
    const clear=p=>palette.every(q=>Math.hypot(p.x-q.x,p.y-q.y)>=.32);
    if(!clear(pos)){
      let best=Infinity;
      for(let row=0;row<=24;row++)for(let col=0;col<=24;col++){
        const candidate={x:.07+.86*col/24,y:.07+.86*row/24};
        const distance=Math.hypot(candidate.x-origin.x,candidate.y-origin.y);
        if(distance<best&&clear(candidate)){pos=candidate;best=distance}
      }
    }
    palette.push({...pos,color:hex(c.rgb),weight:100*c.n/total});
  }
  const reserve = clusters.filter(cluster => !kept.includes(cluster))
    .slice(0, 7 - kept.length)
    .map(cluster => ({color: hex(cluster.rgb), weight: 100 * cluster.n / total}));
  return {active: palette, reserve};
}
function rotatePoint(p,direction){
  const [w,h]=dimensions(),a=direction*Number(el('angle').value)*Math.PI/180;
  const x=(p.x-.5)*w,y=(p.y-.5)*h;
  return {x:.5+(x*Math.cos(a)-y*Math.sin(a))/w,y:.5+(x*Math.sin(a)+y*Math.cos(a))/h};
}
function drawSource(img){
  const target=el('source'),scale=Math.min(1,1600/Math.max(img.width,img.height));
  target.width=Math.max(1,Math.round(img.width*scale));target.height=Math.max(1,Math.round(img.height*scale));
  target.getContext('2d').drawImage(img,0,0,target.width,target.height);
}

let previewScale = 1;
function fitCanvas() {
  const [w, h] = dimensions();
  const area = workspace.getBoundingClientRect();
  previewScale = Math.min(area.width / w, area.height / h);
  frame.style.width = w * previewScale + 'px';
  frame.style.height = h * previewScale + 'px';
  positionFeedback(area, points.length ? h * previewScale : 0);
}

// Keep at most one render in flight. While it runs, collect only the latest
// input, so quick gestures never have to wait for a queue of outdated frames.
let worker, rendering = false, pending = false, scheduled = false;
let refineTimer;
function schedulePreview() {
  if (!points.length || scheduled || rendering || !pending) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = pending = false;
    const [w, h] = dimensions();
    const limit = refineTimer ? (unified ? 240 : 340) : 800;
    const scale = Math.min(previewScale * devicePixelRatio, limit / Math.max(w, h));
    const settings = gradientSettings(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    if (!worker) {
      paint(canvas, renderGradient(settings));
      return;
    }
    const palette = originalPalette;
    const aspect = el('canvas-size').value;
    rendering = true;
    worker.onmessage = ({data}) => {
      rendering = false;
      if (palette === originalPalette && aspect === el('canvas-size').value) paint(canvas, data);
      schedulePreview();
    };
    worker.postMessage(settings);
  });
}

function preview(interactive = false) {
  clearTimeout(refineTimer);
  refineTimer = interactive ? setTimeout(() => preview(), 110) : null;
  pending = true;
  schedulePreview();
}

try {
  worker = new Worker('gradient.js');
  worker.onerror = () => {
    worker.terminate();
    worker = null;
    rendering = false;
    preview();
  };
} catch {
  // Local files and some browser policies disallow workers. Use the same renderer inline.
}

function positionFeedback(area, height) {
  body.style.setProperty('--message-x', area.left + area.width / 2 + 'px');
  if (!height) {
    body.style.setProperty('--message-y', area.top + area.height / 2 + 'px');
    return;
  }
  const above = area.top + (area.height - height) / 2;
  const below = above + height;
  const sideways = layout === 'landscape';
  const toolbarBottom = document.querySelector('.topbar').getBoundingClientRect().bottom;
  const bar = sideways ? 0 : toolbarBottom;
  const overlay = above - bar < 60;
  el('status').classList.toggle('overlay', overlay);
  body.style.setProperty('--message-y', (overlay ? bar + 24 : (bar + above) / 2) + 'px');
  if (picking) {
    const controlsTop = compact ? settings.getBoundingClientRect().top : dock.getBoundingClientRect().top;
    const side = rail.getBoundingClientRect();
    const cancel = el('cancel');
    cancel.style.left = sideways ? side.left + side.width / 2 + 'px' : '50%';
    const start = sideways ? toolbarBottom : below;
    const cancelY = controlsTop - start >= 56 ? (controlsTop + start) / 2 : controlsTop + 48;
    cancel.style.top = clamp(cancelY, 24, innerHeight - 24) + 'px';
  }
}

function updateMode() {
  const showPicture = pictureHover || picturePinned || pictureKey;
  frame.classList.toggle('show-picture', showPicture);
  source.setAttribute('aria-hidden', !showPicture);
  canvas.setAttribute('aria-hidden', showPicture);
  el('pins').hidden = showPicture || picking || !markersVisible;
  frame.classList.toggle('picking', picking);
  el('peek').setAttribute('aria-pressed', showPicture);
  el('cancel').hidden = !picking;
  controlPanel.inert = !points.length || (picking && unified);
  if (picking) {
    setStatus(showPicture ? 'Tap the photo to pick a color' : 'Tap the gradient to pick a color');
    positionFeedback(workspace.getBoundingClientRect(), frame.getBoundingClientRect().height);
  } else if (el('status').hasAttribute('data-picking')) {
    setStatus('');
  }
}

function toggleMarkers() {
  markersVisible = !markersVisible;
  const button = el('markers');
  const label = markersVisible ? 'Hide markers' : 'Show markers';
  button.setAttribute('aria-pressed', markersVisible);
  button.setAttribute('aria-label', label);
  button.title = label + ' · M';
  button.querySelector('use').setAttribute('href', markersVisible ? '#icon-eye' : '#icon-eye-off');
  updateMode();
}

function totalWeight() {
  return points.reduce((sum, point) => sum + point.weight, 0);
}

function positionMarker(point, index) {
  const pin = el('pins').children[index];
  const pos = rotatePoint(point, 1);
  pin.style.left = pos.x * 100 + '%';
  pin.style.top = pos.y * 100 + '%';
}

function updateRotation() {
  const angle = el('angle').value;
  el('dial').style.setProperty('--angle', angle + 'deg');
  el('dial').setAttribute('aria-valuenow', angle);
  el('dial').setAttribute('aria-valuetext', angle + ' degrees');
  el('angleval').value = angle;
  points.forEach(positionMarker);
}

function update(redraw = true) {
  if (!points.length) return;
  const point = points[selected];
  const percent = 100 * point.weight / totalWeight();
  document.body.style.setProperty('--selected-color', point.color);
  el('coverage').value = percent;
  el('coverage').disabled = points.length === 1;
  el('coverage-value').textContent = Number(percent.toFixed(1)) + '%';
  for (const id of parameterIds) {
    el(id + '-value').textContent = el(id).value + '%';
  }
  updateRotation();
  points.forEach((p, index) => {
    const pin = el('pins').children[index];
    for (const button of [pin, el('colors').children[index]]) {
      button.style.backgroundColor = p.color;
      button.setAttribute('aria-label', 'Color ' + (index + 1) + ' ' + p.color);
      button.setAttribute('aria-pressed', index === selected && (!unified || tool === 'coverage'));
    }
  });
  if (redraw) preview();
}

function selectColor(index) {
  selected = index;
  selectTool('coverage');
  readPickerColor();
  update(false);
}

// “poke” from https://bencho.dev/blocks/stacked-bars
const clickSound = {wave: 'triangle', hz: 380, cutoff: 1700, peak: 0.047, attack: 0.005, duration: 0.020};
const dialSound = [
  {wave: 'triangle', hz: 310, endHz: 208, cutoff: 1450, peak: 0.030, attack: 0.0012, duration: 0.025},
  {wave: 'sine', hz: 1460, endHz: 850, peak: 0.012, attack: 0.00045, duration: 0.008},
  {wave: 'sine', hz: 770, endHz: 590, peak: 0.007, attack: 0.0007, duration: 0.012, delay: 0.0035},
];
const dialTickInterval = 0.05; // Seconds on the audio clock.
let lastDialTick = -Infinity;
// “swoop” from the central arrow at https://bencho.dev/blocks/asset-swap
const aspectSound = {wave: 'sine', hz: 214, endHz: 124, cutoff: 560, peak: 0.065, attack: 0.090, duration: 0.241};
// “Paid” from https://bencho.dev/sounds/paid
const saveSound = [
  {wave: 'sine', hz: 587, cutoff: 2600, peak: 0.050, attack: 0.005, duration: 0.170},
  {wave: 'sine', hz: 880, cutoff: 2800, peak: 0.046, attack: 0.006, duration: 0.460, delay: 0.095},
  {wave: 'sine', hz: 1760, peak: 0.009, attack: 0.008, duration: 0.300, delay: 0.100},
];
const soundVolume = 1;
let editorAudio;
function scheduleNote(context, note, start) {
  const tone = context.createOscillator();
  const envelope = context.createGain();
  const end = start + note.duration;
  tone.type = note.wave;
  tone.frequency.setValueAtTime(note.hz, start);
  if (note.endHz) tone.frequency.exponentialRampToValueAtTime(note.endHz, end);
  const filter = note.cutoff ? context.createBiquadFilter() : null;
  if (filter) {
    filter.type = 'lowpass';
    filter.frequency.value = note.cutoff;
    tone.connect(filter);
  }
  (filter ?? tone).connect(envelope).connect(context.destination);
  envelope.gain.setValueAtTime(0.0001 * soundVolume, start);
  envelope.gain.exponentialRampToValueAtTime(note.peak * soundVolume, start + note.attack);
  envelope.gain.exponentialRampToValueAtTime(0.0001 * soundVolume, end);
  tone.onended = () => { tone.disconnect(); filter?.disconnect(); envelope.disconnect(); };
  tone.start(start);
  tone.stop(end + 0.020);
}

async function playSound(sound = []) {
  if (!window.AudioContext) return;
  try {
    editorAudio ??= new AudioContext();
    if (editorAudio.state !== 'running') await editorAudio.resume();
    const now = editorAudio.currentTime;
    if (sound === dialSound) {
      if (now - lastDialTick < dialTickInterval) return;
      lastDialTick = now;
    }
    for (const note of Array.isArray(sound) ? sound : [sound]) scheduleNote(editorAudio, note, now + (note.delay ?? 0));
  } catch {
    // The editor remains usable when the browser blocks audio playback.
  }
}

// Match the horizontal travel of a 44px icon button pressed to 96%, even on long labels.
function sizeButtonPress(event) {
  const button = event.target.closest('button:enabled');
  if (!button) return;
  const width = Math.max(44, button.offsetWidth);
  button.style.setProperty('--press-x', 1 - 44 * .04 / width);
}
document.addEventListener('pointerdown', sizeButtonPress, true);
document.addEventListener('keydown', event => {
  if (!event.repeat && (event.key === ' ' || event.key === 'Enter')) sizeButtonPress(event);
}, true);

// Native click covers mouse, touch and keyboard, including dynamically inserted buttons.
const buttonSounds = new Map([['poke', clickSound], ['Paid', saveSound], ['swoop', aspectSound]]);
// Start feedback during click capture, before opening dialogs or changing the canvas.
document.addEventListener('click', event => {
  const button = event.target.closest('button:enabled');
  if (!button || button.closest('[inert], [aria-disabled="true"]')) return;
  if (button === peek && !isPictureTap()) return;
  const sound = button.dataset.sound ?? 'poke';
  // Manual controls decide after a gesture or a committed value change.
  if (sound === 'none' || sound === 'manual') return;
  void playSound(buttonSounds.get(sound) ?? clickSound);
}, true);

for (const slider of document.querySelectorAll('.slider input, #hue')) {
  let press = null;
  slider.addEventListener('pointerdown', event => {
    if (event.isPrimary && event.button === 0 && !slider.disabled) {
      press = {id: event.pointerId, x: event.clientX, y: event.clientY};
    }
  });
  slider.addEventListener('pointermove', event => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) press = null;
  });
  slider.addEventListener('pointerup', event => {
    if (press?.id === event.pointerId) {
      press = null;
      void playSound(clickSound);
    }
  });
  slider.addEventListener('pointercancel', () => { press = null; });
}

function choosePaletteColor(index) {
  if (index === selected && (!unified || tool === 'coverage')) return;
  selectColor(index);
  void playSound(clickSound);
}

function activateColor(index) {
  if (unified && tool === 'coverage' && selected === index) {
    showPicker(picker.inert);
    void playSound(clickSound);
  } else {
    choosePaletteColor(index);
  }
}

function freePosition() {
  const [width, height] = dimensions();
  const neighbors = points.map(p => rotatePoint(p, 1));
  let best, bestDistance = -1;
  for (let row = 0; row <= 24; row++) {
    for (let col = 0; col <= 24; col++) {
      const shown = {x: .07 + .86 * col / 24, y: .07 + .86 * row / 24};
      const pos = rotatePoint(shown, -1);
      if (pos.x < 0 || pos.x > 1 || pos.y < 0 || pos.y > 1) continue;
      const distance = Math.min(...neighbors.map(p => Math.hypot((p.x - shown.x) * width, (p.y - shown.y) * height)));
      if (distance > bestDistance) { bestDistance = distance; best = pos; }
    }
  }
  return best;
}

// controls() rebuilds both rows. Match swatches by point, even for duplicate colors.
function palettePositions() {
  const positions = new Map();
  for (const [row, list] of [[el('colors'), points], [el('reserve'), reserve]]) {
    list.forEach((point, i) => {
      const button = row.children[i];
      positions.set(point, {button, rect: button.getBoundingClientRect()});
    });
  }
  return positions;
}

function animatePalette(before, width, point, drop) {
  const timing = {duration: 420, easing: 'cubic-bezier(.22,1,.36,1)'};
  const block = el(unified ? 'colors' : 'palette');
  block.getAnimations().filter(a => a.id === 'palette-size').forEach(a => a.cancel());
  const target = block.getBoundingClientRect().width;
  block.animate([{width: width + 'px'}, {width: target + 'px'}], {...timing, id: 'palette-size'});

  // Measure at the starting width so the dock's own motion isn't counted twice.
  for (const [color, {button, rect}] of palettePositions()) {
    const from = before.get(color).rect;
    const landing = color === point && drop;
    const x = (landing ? drop.clientX : from.left + from.width / 2) - rect.left - rect.width / 2;
    const y = (landing ? drop.clientY : from.top + from.height / 2) - rect.top - rect.height / 2;
    if (!x && !y && color !== point) continue;
    const scale = color === point ? 1.18 : 1;
    const zIndex = color === point ? 2 : 1;
    button.animate([
      {transform: `translate(${x}px, ${y}px) scale(${scale})`, zIndex},
      {transform: 'none', zIndex}
    ], timing);
  }
}

function moveColor(point, activate, drop) {
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const before = motion && palettePositions();
  const width = motion && el(unified ? 'colors' : 'palette').getBoundingClientRect().width;
  if (activate) {
    if (!reserve.includes(point)) return;
    if (point.x === undefined) Object.assign(point, freePosition());
    reserve.splice(reserve.indexOf(point), 1);
    points.push(point);
    selected = points.length - 1;
  } else {
    const index = points.indexOf(point);
    if (index < 0 || points.length === 1) return;
    const previous = points[selected];
    points.splice(index, 1);
    reserve.unshift(point);
    selected = previous === point ? Math.min(index, points.length - 1) : points.indexOf(previous);
  }
  controls();
  selectTool('coverage');
  update(false);
  if (motion) animatePalette(before, width, point, drop);
}

let draggedColor = null;
function configureSwatch(button) {
  const active = button.parentElement === el('colors');
  button.draggable = !unified && (!active || points.length > 1);
  if (unified) button.title = active ? 'Select color · Drag right to deactivate' : 'Drag left to activate';
  else button.title = active ? 'Select color · Drag up to deactivate' : 'Drag down to activate';
}

// Capture only swatches. A swipe on the surrounding track scrolls the strip.
function trackSwatch(event, button, point, active) {
  if (!unified || !event.isPrimary || event.button !== 0) return;
  const start = event.clientX;
  const boundary = el('colors').getBoundingClientRect().right;
  // Mobile hit testing can retarget a touch on empty space to the nearest button.
  const rect = button.getBoundingClientRect();
  const onBackground = event.pointerType === 'touch' &&
    Math.hypot(event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2) > 14;
  const scrollStart = dock.scrollLeft;
  button.setPointerCapture(event.pointerId);
  let moved = false;
  button.onpointermove = move => {
    if (move.pointerId !== event.pointerId) return;
    const dx = move.clientX - start;
    if (!moved && Math.abs(dx) < 5) return;
    moved = true;
    if (onBackground) {
      dock.scrollLeft = scrollStart - dx;
      return;
    }
    button.classList.add('moving');
    button.style.translate = dx + 'px';
  };
  button.onlostpointercapture = button.onpointercancel = () => {
    button.classList.remove('moving');
    button.style.translate = '';
    button.onpointermove = button.onpointerup = null;
  };
  button.onpointerup = up => {
    if (!moved || up.pointerId !== event.pointerId) return;
    button.dataset.dragged = '';
    if (onBackground) return;
    const toActive = up.clientX < boundary;
    if (toActive !== active) moveColor(point, toActive);
  };
}

function swatch(point, active, index) {
  const button = document.createElement('button');
  button.className = 'swatch';
  button.dataset.sound = 'manual';
  button.style.backgroundColor = point.color;
  button.setAttribute('aria-label', 'Available color ' + point.color);
  button.onpointerdown = event => {
    delete button.dataset.dragged;
    trackSwatch(event, button, point, active);
  };
  button.onclick = event => {
    if (event.detail && button.hasAttribute('data-dragged')) return;
    if (active) activateColor(index);
  };
  button.ondragstart = event => {
    draggedColor = point;
    button.classList.add('drag-source');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', point.color);
    el('palette').classList.add('dragging');
  };
  button.ondragend = endDrag;
  button.onkeydown = event => {
    if ((active && event.key === (unified ? 'ArrowRight' : 'ArrowUp')) ||
        (!active && [unified ? 'ArrowLeft' : 'ArrowDown', 'Enter', ' '].includes(event.key))) {
      event.preventDefault();
      moveColor(point, !active);
      el('colors').children[selected]?.focus();
    }
  };
  return button;
}

function endDrag() {
  draggedColor = null;
  document.querySelector('.drag-source')?.classList.remove('drag-source');
  el('palette').classList.remove('dragging');
}

function marker(point, index) {
  const button = document.createElement('button');
  button.className = 'pin';
  button.dataset.sound = 'manual';
  let press;
  button.onclick = event => {
    if (!event.detail || !press?.moved) activateColor(index);
  };
  button.onpointerdown = event => {
    press = {x: event.clientX, y: event.clientY, moved: false};
    if (!unified) selectColor(index);
    button.setPointerCapture(event.pointerId);
  };
  button.onpointermove = event => {
    if (!button.hasPointerCapture(event.pointerId)) return;
    if (!press.moved) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 4) return;
      press.moved = true;
      selectColor(index);
    }
    const rect = frame.getBoundingClientRect();
    const pos = rotatePoint({x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height}, -1);
    point.x = clamp(pos.x);
    point.y = clamp(pos.y);
    positionMarker(point, index);
    preview(true);
  };
  button.onkeydown = event => {
    const move = {ArrowLeft: ['x', -.02], ArrowRight: ['x', .02], ArrowUp: ['y', -.02], ArrowDown: ['y', .02]}[event.key];
    if (move) { event.preventDefault(); selectColor(index); point[move[0]] = clamp(point[move[0]] + move[1]); update(); }
  };
  return button;
}

function controls() {
  el('colors').replaceChildren(...points.map((p, i) => swatch(p, true, i)));
  el('reserve').replaceChildren(...reserve.map((p, i) => swatch(p, false, i)));
  for (const button of document.querySelectorAll('.swatch')) configureSwatch(button);
  el('pins').replaceChildren(...points.map(marker));
  const palette = el('palette');
  palette.classList.toggle('single', points.length + reserve.length === 1);
  palette.style.setProperty('--active-count', points.length);
  palette.style.setProperty('--reserve-count', reserve.length);
  readPickerColor();
  update();
}

for (const id of ['colors', 'reserve']) {
  el(id).ondragover = event => {
    if (draggedColor) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }
  };
  el(id).ondrop = event => {
    if (!draggedColor) return;
    event.preventDefault();
    event.stopPropagation();
    moveColor(draggedColor, id === 'colors', event);
    endDrag();
  };
}

function resetPalette() {
  points = originalPalette.active.map(point => ({...point}));
  reserve = originalPalette.reserve.map(point => ({...point}));
  selected = 0;
  selectTool('soft');
  dock.scrollLeft = 0;
  document.querySelector('.tool-strip').scrollLeft = 0;
  picturePinned = false;
  picking = false;
  endDrag();
  showPicker(false);
  updateMode();
  controls();
}

async function load(input) {
  if (!input || !el('tour').hidden) return;
  const ticket = ++version;
  const file = input instanceof Blob;
  const url = file ? URL.createObjectURL(input) : input;
  if (!startup) setStatus(points.length ? 'Loading new picture…' : 'Loading picture…');
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (ticket !== version) return;
    const palette = extract(img);
    if (!el('tour').hidden) tour.close();
    drawSource(img);
    originalPalette = palette;
    setStatus('');
    frame.hidden = false;
    el('save').disabled = saving;
    resetPalette();
    fitCanvas();
  } catch (error) {
    if (ticket !== version) return;
    finishStartup();
    setStatus(error.message.includes('transparent') ? error.message : 'Could not open this picture. Try another image.', 4000);
  } finally {
    if (file) URL.revokeObjectURL(url);
  }
}
el('upload').onclick = () => el('file').click();
el('file').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
document.ondragover = e => e.preventDefault();
document.ondrop = e => { e.preventDefault(); load(e.dataTransfer.files[0]); };
document.onpaste = e => { if (e.clipboardData.files.length) load(e.clipboardData.files[0]); };
el('markers').onclick = toggleMarkers;
const peek = el('peek');
// A tap can produce a mouse-style click. Keep the original input on hybrid devices.
let peekTouch = false;
function isPictureTap() {
  return peekTouch || touchOnly();
}
peek.onpointerdown = event => {
  peekTouch = event.pointerType === 'touch' || event.pointerType === 'pen';
};
peek.onpointercancel = () => { peekTouch = false; };
peek.onpointerenter = event => {
  if (event.pointerType !== 'mouse' || touchOnly()) return;
  picturePinned = false;
  pictureHover = true;
  updateMode();
};
peek.onpointerleave = () => { pictureHover = false; updateMode(); };
peek.onclick = () => {
  const toggle = isPictureTap();
  peekTouch = false;
  if (!toggle) return;
  pictureHover = false;
  picturePinned = !picturePinned;
  updateMode();
};
peek.oncontextmenu = event => event.preventDefault();
peek.onfocus = () => { if (!touchOnly() && peek.matches(':focus-visible')) { pictureHover = true; updateMode(); } };
peek.onblur = () => { pictureHover = false; updateMode(); };
window.addEventListener('blur', () => { pictureKey = pictureHover = false; updateMode(); });
el('coverage').oninput = () => {
  if (points.length < 2) return;
  if (tool !== 'coverage') selectTool('coverage');
  const total = totalWeight();
  const value = Number(el('coverage').value) * total / 100;
  const factor = (total - value) / (total - points[selected].weight);
  points.forEach((point, index) => { point.weight = index === selected ? value : point.weight * factor; });
  el('coverage-value').textContent = el('coverage').value + '%';
  preview(true);
};
for (const id of parameterIds) el(id).oninput = () => {
  if (tool !== id) selectTool(id);
  el(id + '-value').textContent = el(id).value + '%';
  preview(true);
};
function resetSettings() {
  for (const id of ['angle', ...parameterIds]) el(id).value = el(id).defaultValue;
  update();
}
el('reset-settings').onclick = resetSettings;
el('reset-palette').onclick = () => {
  if (unified) {
    resetSettings();
    if (!markersVisible) toggleMarkers();
  }
  resetPalette();
};
frame.addEventListener('transitionend', event => {
  if (event.target === frame) frame.classList.remove('resizing');
});
el('canvas-size').onchange = () => {
  frame.classList.add('resizing');
  fitCanvas();
  void playSound(aspectSound);
  update(false);
  preview(true);
};

let saving = false;
let readyToShare = null;
let statusTimer;
function setStatus(message, duration) {
  clearTimeout(statusTimer);
  el('status').toggleAttribute('data-picking', picking);
  el('status').textContent = message;
  if (duration) statusTimer = setTimeout(() => setStatus(''), duration);
}

function downloadImage(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

el('save').onclick = async () => {
  if (saving) return;
  const ticket = version;
  saving = true;
  setStatus('Saving…');
  const button = el('save');
  const type = el('format').value.toLowerCase();
  const [w, h] = dimensions();
  const name = 'imgdrip-' + w + 'x' + h + '.' + type;
  const nativeShare = touchDevice() &&
    typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
  button.disabled = true;
  try {
    const settings = gradientSettings(w, h);
    const key = nativeShare ? JSON.stringify([ticket, type, settings]) : null;
    let blob = readyToShare?.key === key ? readyToShare.blob : null;
    readyToShare = null;
    if (!blob) {
      const out = document.createElement('canvas');
      paint(out, renderGradient(settings));
      blob = await new Promise(resolve => out.toBlob(resolve, 'image/' + type, .95));
      if (!blob) throw Error();
    }
    if (nativeShare) {
      try {
        const data = {files: [new File([blob], name, {type: blob.type})]};
        if (navigator.canShare(data)) {
          // Slow encodes can outlast the tap. Reuse this exact export on a fresh tap.
          if (navigator.userActivation?.isActive === false) {
            if (ticket === version) {
              readyToShare = {key, blob};
              setStatus('Ready. Tap Save again to share.', 6000);
            }
            return;
          }
          await navigator.share(data);
          if (ticket === version) setStatus('');
          return;
        }
      } catch (error) {
        if (error.name === 'AbortError') {
          if (ticket === version) setStatus('');
          return;
        }
        // Some browsers advertise sharing but reject files or block the sheet.
      }
    }
    downloadImage(blob, name);
    if (ticket === version) setStatus('Gradient saved', 1800);
  } catch {
    if (ticket === version) setStatus('Could not save this gradient. Try again.', 4000);
  } finally {
    saving = false;
    button.disabled = false;
  }
};
const dial=el('dial');
const firstTick = dial.querySelector('.dial-ticks rect');
const dialStep = 9;
for (let index = 1; index < 360 / dialStep; index++) {
  const tick = firstTick.cloneNode();
  tick.setAttribute('transform', 'rotate(' + index * dialStep + ' 24 24)');
  firstTick.parentNode.append(tick);
}
dial.onblur = () => { delete dial.dataset.pointerFocus; };
let drag=null;
function wrapDegrees(value) {
  return ((value % 360) + 360) % 360;
}
function turn(value, tick = true){
  const next = wrapDegrees(Math.round(value));
  const previous = Number(el('angle').value);
  if (previous === next) return;
  // Count arrival at a mark in either direction, including across 0°.
  const delta = wrapDegrees(next - previous + 180) - 180;
  const division = delta > 0 ? Math.floor : Math.ceil;
  if (tick && division(previous / dialStep) !== division((previous + delta) / dialStep)) {
    void playSound(dialSound);
  }
  el('angle').value = next;
  updateRotation();
  preview(true);
}
dial.onpointerdown=e=>{
  if(e.button!==0)return;
  void playSound(); // Unlock audio during the press, before the first movement.
  dial.dataset.pointerFocus = '';
  dial.focus();dial.setPointerCapture(e.pointerId);
  const bounds = dial.getBoundingClientRect();
  const cx = bounds.left + bounds.width / 2;
  const cy = bounds.top + bounds.height / 2;
  const centerRadius = e.pointerType === 'touch' ? 10 : 14;
  const circular = Math.hypot(e.clientX - cx, e.clientY - cy) >= centerRadius;
  drag = {
    id: e.pointerId, x: e.clientX, y: e.clientY, angle: Number(el('angle').value),
    moved: false, circular, cx, cy
  };
};
dial.onpointermove=e=>{
  if(!drag||drag.id!==e.pointerId)return;
  let delta = e.clientX - drag.x;
  if (drag.circular) {
    const start = Math.atan2(drag.y - drag.cy, drag.x - drag.cx);
    const current = Math.atan2(e.clientY - drag.cy, e.clientX - drag.cx);
    // Measure from the press point so crossing the atan2 seam preserves the drag threshold.
    delta = wrapDegrees((current - start) * 180 / Math.PI + 180) - 180;
  }
  if (Math.abs(delta) < 2 && !drag.moved) return;
  drag.moved=true;
  const step=e.shiftKey?5:1;
  turn(Math.round((drag.angle+delta)/step)*step);
};
function resetRotation() {
  turn(0, false);
  void playSound(clickSound);
}
dial.onpointerup = event => {
  if (drag?.id !== event.pointerId) return;
  if (!drag.moved) resetRotation();
  dial.releasePointerCapture(event.pointerId);
};
dial.onlostpointercapture=()=>{drag=null};
dial.onkeydown=e=>{
  if (e.key === 'Enter') {
    e.preventDefault();
    if (!e.repeat) resetRotation();
    return;
  }
  const step=e.shiftKey?5:1,now=Number(el('angle').value);
  const next={ArrowRight:now+step,ArrowUp:now+step,ArrowLeft:now-step,ArrowDown:now-step,Home:0,End:359}[e.key];
  if(next!==undefined){e.preventDefault();turn(next, e.key.startsWith('Arrow'))}
};

function readPickerColor() {
  const color = points[selected].color;
  const [r, g, b] = rgb(color).map(channel => channel / 255);
  const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
  if (delta) {
    const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    hue = (sector * 60 + 360) % 360 || 360;
  }
  saturation = max ? delta / max : 0;
  brightness = max;
  el('hex').value = color.toUpperCase();
  positionPicker();
}

function positionPicker() {
  // A 20px handle stays 2px inside either edge; its center traverses the full value range.
  const offset = fraction => 'calc(' + fraction * 100 + '% + ' + (2 - fraction * 24) + 'px)';
  const picker = el('picker');
  picker.style.setProperty('--hue-color', 'hsl(' + hue + ' 100% 50%)');
  el('sv').firstElementChild.style.left = offset(saturation);
  el('sv').firstElementChild.style.top = offset(1 - brightness);
  el('hue').firstElementChild.style.left = offset(1 - hue / 360);
  el('hue').setAttribute('aria-valuenow', Math.round(hue % 360));
}

function applyPickerColor() {
  const color = hex([5, 3, 1].map(n => {
    const k = (n + hue / 60) % 6;
    return 255 * brightness * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1)));
  }));
  points[selected].color = color;
  el('hex').value = color.toUpperCase();
  positionPicker();
  update(false);
  preview(true);
}

for (const id of ['sv', 'hue']) {
  const control = el(id);
  function track(event) {
    const rect = control.getBoundingClientRect();
    // Convert the pointer to unscaled field coordinates while the picker opens.
    const localX = (event.clientX - rect.left) * control.offsetWidth / rect.width;
    const x = clamp((localX - 12) / (control.offsetWidth - 24));
    if (id === 'hue') hue = (1 - x) * 360;
    else {
      const localY = (event.clientY - rect.top) * control.offsetHeight / rect.height;
      saturation = x;
      brightness = 1 - clamp((localY - 12) / (control.offsetHeight - 24));
    }
    applyPickerColor();
  }
  control.onpointerdown = event => {
    control.setPointerCapture(event.pointerId);
    track(event);
  };
  control.onpointermove = event => { if (control.hasPointerCapture(event.pointerId)) track(event); };
}
el('hue').onkeydown = event => {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  hue = (hue + (event.key === 'ArrowLeft' ? 1 : 359)) % 360;
  applyPickerColor();
};

const hexField = el('hex');
hexField.oninput = () => {
  const before = hexField.value;
  const digits = before.replace(/[^0-9a-f]/gi, '').slice(0, 6);
  const caret = before.slice(0, hexField.selectionStart).replace(/[^0-9a-f]/gi, '').length + 1;
  hexField.value = '#' + digits.toUpperCase();
  hexField.setSelectionRange(caret, caret);
  if (digits.length === 6) {
    points[selected].color = '#' + digits.toLowerCase();
    readPickerColor();
    hexField.setSelectionRange(caret, caret);
    update();
  }
};
hexField.onpaste = event => {
  const value = event.clipboardData.getData('text').trim();
  if (!/^#?[0-9a-f]{6}$/i.test(value)) return;
  event.preventDefault();
  hexField.value = value;
  hexField.oninput();
};
hexField.onfocus = positionOverlays;
hexField.onblur = () => {
  if (points.length) hexField.value = points[selected].color.toUpperCase();
  positionOverlays();
};
function closePicker() {
  showPicker(false);
  const target = unified ? el('colors').children[selected] : el('current');
  target?.focus({preventScroll: true});
}
hexField.onkeydown = event => { if (event.key === 'Enter') closePicker(); };
el('done').onpointerdown = event => event.preventDefault();
el('done').onclick = closePicker;

function showPicker(open) {
  if (!open && !picker.inert && layout === 'landscape') {
    picker.style.setProperty('--picker-left', picker.offsetLeft + rail.offsetLeft + 'px');
    picker.style.setProperty('--picker-top', picker.offsetTop - rail.scrollTop + 'px');
  }
  picker.inert = !open;
  el('current').setAttribute('aria-expanded', open);
  if (open) {
    picking = false;
    selectTool('coverage');
    updateMode();
    readPickerColor();
    update(false);
  }
  positionOverlays();
}
el('current').onclick = () => showPicker(el('picker').inert);
el('dropper').onclick = () => {
  showPicker(false);
  picking = true;
  updateMode();
  el('cancel').focus({preventScroll: true});
};
function stopPicking() {
  picking = false;
  picturePinned = false;
  updateMode();
}
el('cancel').onclick = stopPicking;
frame.addEventListener('click', event => {
  if (!picking) return;
  const target = frame.classList.contains('show-picture') ? source : canvas;
  const rect = frame.getBoundingClientRect();
  // The source is displayed with object-fit: cover, centered in the same frame.
  const scale = Math.max(rect.width / target.width, rect.height / target.height);
  const x = target === source ? (event.clientX - rect.left - rect.width / 2) / scale + target.width / 2 :
    (event.clientX - rect.left) / rect.width * target.width;
  const y = target === source ? (event.clientY - rect.top - rect.height / 2) / scale + target.height / 2 :
    (event.clientY - rect.top) / rect.height * target.height;
  const pixel = target.getContext('2d').getImageData(clamp(Math.floor(x), 0, target.width - 1), clamp(Math.floor(y), 0, target.height - 1), 1, 1).data;
  const alpha = pixel[3] / 255;
  points[selected].color = hex([...pixel.slice(0, 3)].map(v => v * alpha + 255 * (1 - alpha)));
  stopPicking();
  readPickerColor();
  update();
});

function showShortcuts(open) {
  el('help').inert = !open;
  el('keys').setAttribute('aria-expanded', open);
}
const shortcuts = document.querySelector('.shortcuts');
const shortcutHint = document.querySelector('.shortcut-hint');
el('keys').onclick = () => showShortcuts(el('help').inert);
function dismissShortcuts(event) {
  if (!el('help').inert && !shortcutHint.contains(event.target)) showShortcuts(false);
}
document.addEventListener('pointerdown', dismissShortcuts);
document.addEventListener('focusin', dismissShortcuts);

const tour = (() => {
  const root = el('tour'), card = el('tour-card'), palette = el('palette');
  const tray = palette.querySelector('.palette-tray');
  const storageKey = 'imgdrip.tour.v1';
  const copy = [
    'It’s your palette. Select a color to edit its shade or adjust its area in the gradient',
    'Imgdrip picks up to 7 colors from your image. Drag colors into or out of the active palette',
    'Drag any marker to move its color across the gradient',
    'Use Rotate and Bend to change the shape. Adjust softness, grain and saturation to finish your gradient'
  ];
  let step = 0, previousFocus, previousTool, previousPicture, restoreMarkers, moveTimer, cardMove;

  const gap = 12;
  function highlight(id, element) {
    const padding = element === frame ? 0 : 12;
    const rect = element.getBoundingClientRect();
    const gutter = compact && element === dock ? parseFloat(getComputedStyle(dock).paddingLeft) : 0;
    // The tray expands up and left. Anchor to its final bounds from the first frame.
    let {width, height} = rect;
    if (element === tray && !unified) {
      for (const animation of tray.getAnimations()) {
        const end = animation.effect.getKeyframes().at(-1);
        if (animation.transitionProperty === 'width') width = parseFloat(end.width);
        if (animation.transitionProperty === 'height') height = parseFloat(end.height);
      }
    }
    const left = Math.max(0, rect.right - width + gutter - padding);
    const top = Math.max(0, rect.bottom - height - padding);
    const right = Math.min(innerWidth, rect.right - gutter + padding);
    const bottom = Math.min(innerHeight, rect.bottom + padding);
    const target = el(id);
    target.setAttribute('rx', element === frame ? 24 : 36);
    target.setAttribute('x', left);
    target.setAttribute('y', top);
    target.setAttribute('width', Math.max(0, right - left));
    target.setAttribute('height', Math.max(0, bottom - top));
    return {left, top, right, bottom};
  }

  function place() {
    if (root.hidden) return;
    const target = [dock, tray, frame, settings][step];
    const box = highlight('tour-target', target);
    const separateSlider = step === 0 && compact && tool === 'coverage';
    el('tour-area').style.display = separateSlider ? '' : 'none';
    if (separateSlider) box.top = highlight('tour-area', coverage).top;

    // Keep the entire canvas visible, even at the tallest aspect ratio.
    const sideways = layout === 'landscape';
    const right = step === 2 && layout !== 'portrait';
    const left = step !== 2 && (sideways || step === 3 && !compact);
    const space = right ? innerWidth - box.right : left ? box.left : innerWidth;
    const height = right || left ? innerHeight - 16 : (step === 2 ? innerHeight - box.bottom : box.top) - gap - 8;
    card.style.maxHeight = height + 'px';
    card.style.width = Math.min(340, space - gap - 8, innerWidth - 32) + 'px';
    const w = card.offsetWidth, h = card.offsetHeight;
    let x = (box.left + box.right - w) / 2, y = box.top - h - gap;
    if (right || left) {
      x = right ? box.right + gap : box.left - w - gap;
      y = (box.top + box.bottom - h) / 2;
    } else if (step === 2) {
      y = box.bottom + gap;
    }
    card.style.left = clamp(x, 8, innerWidth - w - 8) + 'px';
    card.style.top = clamp(y, 8, innerHeight - h - 8) + 'px';
  }

  function syncLayout() {
    if (step === 0 && unified && tool !== 'coverage') selectTool('coverage');
    if (step === 3 && tool === 'coverage') selectTool('soft');
    if (step === 1) revealInStrip(palette);
    update(false);
    place();
  }

  function show(index) {
    const opening = root.hidden;
    const from = !opening && !matchMedia('(prefers-reduced-motion: reduce)').matches
      ? card.getBoundingClientRect() : null;
    cardMove?.cancel();
    step = index;
    palette.classList.toggle('tour-open', step === 1);
    if (step === 2 && !markersVisible) {
      toggleMarkers();
      restoreMarkers = true;
    } else if (step !== 2 && restoreMarkers) {
      toggleMarkers();
      restoreMarkers = false;
    }
    el('tour-count').textContent = (step + 1) + ' / ' + copy.length;
    el('tour-copy').textContent = copy[step];
    el('tour-back').parentElement.hidden = step === 0;
    el('tour-skip').parentElement.hidden = step === copy.length - 1;
    el('tour-next').textContent = step === copy.length - 1 ? 'Done' : 'Next';
    root.classList.toggle('moving', !opening);
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => root.classList.remove('moving'), 360);
    root.hidden = false;
    syncLayout();
    if (from) {
      // Move and resize together so both the center and corners follow straight lines.
      const to = card.getBoundingClientRect();
      const dx = from.left - to.left + (from.width - to.width) / 2;
      const dy = from.top - to.top + (from.height - to.height) / 2;
      cardMove = card.animate([
        {transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`},
        {transform: 'none'}
      ], {duration: 300, easing: 'ease'});
    }
    if (opening) card.focus({preventScroll: true});
    else if (!step || !card.contains(document.activeElement)) el('tour-next').focus({preventScroll: true});
  }

  const observer = new ResizeObserver(place);
  // A captured drag can keep sending moves after its control becomes inert.
  let editing = false;
  rail.addEventListener('pointerdown', () => { editing = true; });
  for (const type of ['pointerup', 'pointercancel', 'blur']) {
    window.addEventListener(type, () => { editing = false; });
  }
  function open() {
    if (!root.hidden || !points.length || startup || picking || draggedColor || editing) return;
    previousFocus = el('help').contains(document.activeElement) ? el('keys') : document.activeElement;
    previousTool = tool;
    previousPicture = picturePinned;
    showShortcuts(false);
    showPicker(false);
    pictureKey = pictureHover = picturePinned = false;
    updateMode();
    rail.inert = shortcuts.inert = true;
    show(0);
    for (const item of [dock, tray, frame, settings, card]) observer.observe(item);
    rail.addEventListener('scroll', place, true);
  }

  async function close(animate = false) {
    if (root.hidden || root.inert) return;
    try { localStorage.setItem(storageKey, 'done'); } catch { /* Storage may be blocked. */ }
    observer.disconnect();
    rail.removeEventListener('scroll', place, true);
    if (animate) {
      root.inert = true;
      root.classList.add('closing');
      // With reduced motion there is no transition to wait for.
      await Promise.allSettled(root.getAnimations().map(animation => animation.finished));
      root.classList.remove('closing');
      root.inert = false;
    }
    root.hidden = true;
    palette.classList.remove('tour-open');
    rail.inert = shortcuts.inert = false;
    picturePinned = previousPicture && touchDevice();
    if (restoreMarkers) toggleMarkers();
    else updateMode();
    restoreMarkers = false;
    if (previousTool !== tool) selectTool(previousTool);
    update(false);
    const target = previousFocus?.isConnected && previousFocus !== body ? previousFocus : el('upload');
    target.focus({preventScroll: true});
  }

  function firstVisit() {
    try { if (localStorage.getItem(storageKey) && location.hash !== '#tour') return; } catch {}
    open();
  }

  el('tour-next').onclick = () => step === copy.length - 1 ? close(true) : show(step + 1);
  card.onkeydown = event => {
    if (event.target === card && event.key === 'Enter') el('tour-next').click();
    if (event.key !== 'Tab') return;
    const first = step === copy.length - 1 ? el('tour-back') : el('tour-skip');
    const last = el('tour-next');
    if (event.target === card || event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };
  el('tour-back').onclick = () => show(step - 1);
  el('tour-skip').onclick = () => close(true);
  el('start-tour').onclick = open;
  el('replay-tour').onclick = open;
  window.addEventListener('hashchange', () => { if (location.hash === '#tour') open(); });

  return {firstVisit, open, close, layout: syncLayout};
})();

document.addEventListener('pointerdown', event => {
  const activeColor = unified && event.target.closest('.swatch[aria-pressed=true], .pin[aria-pressed=true]');
  if (!picker.inert && !activeColor && !event.target.closest('.color-host, #picker')) showPicker(false);
  if (picking && !frame.contains(event.target) && !event.target.closest('#peek, #cancel')) {
    stopPicking();
  }
});
document.addEventListener('keydown', event => {
  if (!el('tour').hidden) {
    if (event.key === 'Escape') tour.close(true);
    return;
  }
  if (event.key === 'Escape') {
    if (!picker.inert) closePicker();
    if (!el('help').inert) {
      showShortcuts(false);
      el('keys').focus({preventScroll: true});
    }
    stopPicking();
    return;
  }
  if (event.target === hexField || event.metaKey || event.ctrlKey || event.altKey || !points.length) return;
  if (event.key === '?' && !event.repeat) tour.open();
  if (event.code === 'KeyP') { event.preventDefault(); pictureKey = true; updateMode(); }
  if (event.code === 'KeyM' && !event.repeat) toggleMarkers();
  if (/^[1-7]$/.test(event.key) && Number(event.key) <= points.length) choosePaletteColor(Number(event.key) - 1);
});
document.addEventListener('keyup', event => {
  if (event.code === 'KeyP') { pictureKey = false; updateMode(); }
});
new ResizeObserver(() => { fitCanvas(); preview(); }).observe(workspace);
window.addEventListener('resize', layoutEditor);
window.visualViewport?.addEventListener('resize', positionOverlays);
window.visualViewport?.addEventListener('scroll', positionOverlays);
coarse.addEventListener('change', layoutEditor);
hoverPointer.addEventListener('change', layoutEditor);
layoutEditor();
load('assets/default-photo.JPG');
