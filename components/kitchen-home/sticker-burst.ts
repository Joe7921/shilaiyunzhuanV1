import type { Season } from '@/lib/palace';
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Sticker {
  kind: string;
  width: number;
  angle: number;
  phoneWidth?: number;
  order: number;
  node: HTMLElement;
  img: HTMLImageElement;
  x: number;
  y: number;
  source?: string;
}
interface Field {
  w: number;
  h: number;
  sx: number;
  sy: number;
  compact: boolean;
  leaders: Set<Sticker>;
  protectedArea: Box;
}
const seasonal: Record<Season, Partial<Record<string, string>>> = {
  spring: { sprig: 'blossom', special: 'tart', bite: 'bird' },
  summer: { sprig: 'leaves', special: 'ricecake', bite: 'peach' },
  autumn: { sprig: 'maple', special: 'mooncake', bite: 'halfmoon' },
  winter: { sprig: 'snow', special: 'star', bite: 'ginger' }
};
// Sprite key, width, tilt, and the optional phone width, in CSS pixels.
const stickers: readonly (readonly [
  string,
  number,
  number,
  number?
])[] = [
  ['croissant', 105, -14, 56], ['berries', 72, 10, 42], ['strawberry', 45, -18, 30],
  ['peach', 52, 22, 32], ['star', 36, 18], ['honey', 53, -9],
  ['copper', 100, 9, 54], ['dumpling', 64, -23, 38], ['chopsticks', 79, -13, 48],
  ['lotus', 44, 20, 30], ['bun', 55, -9], ['mushroom', 42, 11],
  ['teapot', 103, -10, 56], ['cup', 60, 9, 37], ['bite', 63, -13, 38],
  ['sprig', 81, -23, 47], ['rose', 48, 12], ['strawberry', 38, 16],
  ['special', 99, 12, 56], ['whisk', 74, -18, 43], ['cupcake', 56, -11, 36],
  ['star', 45, 18, 30], ['pie', 60, 9], ['peach', 41, -19],
  ['sprig', 78, -16], ['strawberry', 42, 18], ['orange', 68, 7], ['bite', 48, -13]
];
export function mountStickerBurst(stage: HTMLElement, season: Season) {
  const scene = stage.closest<HTMLElement>('.kitchen-home');
  const food = stage.querySelector<HTMLElement>('.kb-food');
  const flare = stage.querySelector<HTMLElement>('.kb-flare');
  const frameEl = scene?.querySelector<HTMLElement>('#windowFrame');
  const headingEl = scene?.querySelector<HTMLElement>('#headline');
  const chipsEl = scene?.querySelector<HTMLElement>('.suggestions');
  const counterEl = scene?.querySelector<HTMLElement>('.q-counter');
  const tableNav = scene?.querySelector<HTMLElement>('#bottomBar');
  if (!scene || !food || !flare || !frameEl || !headingEl || !chipsEl || !counterEl || !tableNav)
    return;
  const parts = { scene, flare, frame: frameEl, title: headingEl, chips: chipsEl, counter: counterEl, nav: tableNav };
  let disposed = false;
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const effects = new Set<Animation>(), clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  let version = 0, lastSize = '', layoutFrame = 0;
  const nodes: Sticker[] = stickers.map(([kind, width, angle, phoneWidth], order) => {
    const node = document.createElement('i'), img = document.createElement('img');
    node.className = 'kb-item sticker';
    node.style.setProperty('--angle', angle + 'deg');
    node.style.setProperty('--kb-period', (4.7 + (order % 7) * .37) + 's');
    node.style.setProperty('--kb-phase', (-.51 * (order % 11)) + 's');
    img.className = 'kb-picture';
    img.alt = '';
    img.draggable = false;
    node.appendChild(img);
    food.appendChild(node);
    return { node, img, kind, width, angle, phoneWidth, order, x: 0, y: 0 };
  });

  function stop() {
    version++;
    for (const effect of effects)
      effect.cancel();
    effects.clear();
    parts.flare.replaceChildren();
    stage.classList.remove('is-playing');
    for (const { node } of nodes)
      node.classList.remove('flight', 'settled');
  }

  function animate(element: Element, frames: Keyframe[], timing: KeyframeAnimationOptions, done?: () => void) {
    const animation = element.animate(frames, timing);
    effects.add(animation);
    animation.onfinish = () => {
      effects.delete(animation);
      if (!disposed)
        done?.();
      animation.cancel();
    };
  }

  function layout(): Field {
    const bounds = stage.getBoundingClientRect(), w = bounds.width, h = bounds.height;
    const relative = (el: Element): Box => {
      const rect = el.getBoundingClientRect();
      return { left: rect.left - bounds.left, right: rect.right - bounds.left,
        top: rect.top - bounds.top, bottom: rect.bottom - bounds.top };
    };
    const frame = relative(parts.frame), heading = relative(parts.title);
    const portraits = [...parts.scene.querySelectorAll('.mascot')].map(relative);
    const composition = [frame, heading, ...portraits];
    const padding = w <= 720 ? 8 : 14;
    const protectedArea = {
      left: Math.max(0, Math.floor(Math.min(...composition.map(r => r.left)) - padding)),
      top: Math.max(0, Math.floor(Math.min(...composition.map(r => r.top)) - padding)),
      right: Math.min(w, Math.ceil(Math.max(...composition.map(r => r.right)) + padding)),
      bottom: Math.min(h, Math.ceil(Math.max(...composition.map(r => r.bottom)) + 12))
    };
    const sx = w * .5, sy = Math.min(frame.top - 8, Math.max(heading.bottom + 8, h * .485));
    stage.style.setProperty('--ox', sx + 'px');
    stage.style.setProperty('--oy', sy + 'px');
    const compact = w <= 720 || h < 490;
    const scale = compact ? clamp(Math.min(w / 390, h / 760), .70, 1.13) : clamp(Math.min(w / 1360, h / 840), .62, 1.20);
    const active = seasonal[season];
    const available = nodes.filter(entry => !compact || entry.phoneWidth);
    for (const entry of available) {
      const source = active[entry.kind] || entry.kind;
      if (entry.source !== source) {
        entry.img.src = '/images/kitchen-home/sticker/' + source + '.webp';
        entry.source = source;
      }
    }
    const obstacles = [protectedArea, ...[...parts.scene.querySelectorAll('.brand,.scene-tools,#spell,.chip,.table-object')].map(relative)];
    const bottom = Math.min(h, relative(parts.counter).top);
    const belowChips = relative(parts.chips).bottom;
    const shelfGap = relative(parts.nav).top - belowChips;
    const narrowShelf = compact && h > w && shelfGap > 0 && shelfGap < 60;
    const layoutKey = [w, h, bottom, ...obstacles.flatMap(r => [r.left, r.top, r.right, r.bottom])].map(Math.round).join('/');
    if (layoutKey !== lastSize) {
      lastSize = layoutKey;
      stage.style.setProperty('--quiet-x', protectedArea.left + 'px');
      stage.style.setProperty('--quiet-y', protectedArea.top + 'px');
      stage.style.setProperty('--quiet-width', (protectedArea.right - protectedArea.left) + 'px');
      stage.style.setProperty('--quiet-height', (protectedArea.bottom - protectedArea.top) + 'px');
      nodes.forEach(({ node }) => { node.hidden = true; });
      const locations = Array.from({ length: 950 }, (_, i) => ({
        x: ((.317 + i * .7548776662) % 1) * w, y: ((.631 + i * .5698402910) % 1) * bottom
      }));
      // A short phone can have only 20px of clear wall below the suggestions.
      // Sample this thin strip explicitly so it is not skipped between grid points.
      if (narrowShelf) {
        for (let x = 12; x < w - 8; x += 11) {
          for (let y = belowChips + 5; y < bottom; y += 2)
            locations.push({ x, y });
        }
      }
      const occupied: Box[] = [], directions = new Array(12).fill(0);
      const typicalGap = Math.sqrt(w * bottom / available.length) * (compact ? .47 : .54);
      const sector = (x: number, y: number) => Math.floor((Math.atan2(y - sy, x - sx) + Math.PI) * 12 / (2 * Math.PI)) % 12;
      function clearance(x: number, y: number, rx: number, ry: number, areas: Box[]) {
        let best = Infinity;
        for (const area of areas) {
          const dx = Math.max(area.left - x - rx, x - rx - area.right, 0);
          const dy = Math.max(area.top - y - ry, y - ry - area.bottom, 0);
          best = Math.min(best, dx * dx + dy * dy);
          if (!best)
            break;
        }
        return Math.sqrt(best);
      }
      // Use the largest remaining gap for each illustration. Stable sampling
      // keeps the arrangement consistent when replaying or changing seasons.
      const shelfPieces = narrowShelf ? new Set(['dumpling', 'chopsticks', 'peach']) : new Set();
      const size = (entry: Sticker) => (compact ? (entry.phoneWidth ?? entry.width) : entry.width) * scale;
      const preferred = [...available].sort((a, b) => Number(shelfPieces.has(b.kind)) - Number(shelfPieces.has(a.kind)) || size(b) - size(a));
      for (const entry of preferred) {
        const radians = (Math.abs(entry.angle) + 2) * Math.PI / 180;
        const aspect = entry.kind === 'chopsticks' ? .60 : entry.kind === 'sprig' ? .80 : .88;
        const onShelf = shelfPieces.has(entry.kind);
        const targetWidth = onShelf ? Math.min(size(entry), (shelfGap - 6) / (aspect * Math.cos(radians) + Math.sin(radians))) : size(entry);
        if (targetWidth < 10)
          continue;
        let placed;
        for (const factor of [1, .85, .70]) {
          const width = targetWidth * factor, height = width * aspect;
          const rx = (width * Math.cos(radians) + height * Math.sin(radians)) / 2 + 2;
          const ry = (height * Math.cos(radians) + width * Math.sin(radians)) / 2 + (onShelf ? 1.5 : 4);
          let bestScore = -Infinity;
          for (const { x, y } of locations) {
            if (onShelf && y - ry < belowChips + 1)
              continue;
            const edge = Math.min(x - rx, w - x - rx, y - ry, bottom - y - ry);
            if (edge < 3 || Math.hypot(x - sx, y - sy) < (narrowShelf ? 40 : 84))
              continue;
            const ui = clearance(x, y, rx, ry, obstacles);
            if (ui < (onShelf ? 1.5 : compact ? 4 : 9))
              continue;
            const gap = clearance(x, y, rx, ry, occupied);
            if (gap < (compact ? 5 : 11))
              continue;
            const space = Math.min(gap, 1.75 * edge + typicalGap * .48, 1.8 * ui + typicalGap * .52);
            const score = space + .12 * Math.min(gap, typicalGap * 2) - directions[sector(x, y)] * typicalGap * .065;
            if (score > bestScore) {
              bestScore = score;
              placed = { x, y, rx, ry, width, height };
            }
          }
          if (placed)
            break;
        }
        if (!placed)
          continue;
        const { node } = entry, { x, y, rx, ry, width, height } = placed;
        occupied.push({ left: x - rx, right: x + rx, top: y - ry, bottom: y + ry });
        directions[sector(x, y)]++;
        Object.assign(entry, { x, y });
        node.hidden = false;
        node.style.setProperty('--kx', x + 'px');
        node.style.setProperty('--ky', y + 'px');
        node.style.setProperty('--kw', width + 'px');
        node.style.setProperty('--kh', height + 'px');
      }
    }
    // Choose trails by actual flight angle, including vertical and lateral paths.
    const flying = available.filter(entry => !entry.node.hidden);
    const rayCount = compact ? 6 : 9;
    const leaders = new Set<Sticker>();
    for (let i = 0; i < rayCount; i++) {
      const theta = (i + .24) * Math.PI * 2 / rayCount;
      let closest = null, best = 0;
      for (const entry of flying) {
        if (leaders.has(entry))
          continue;
        const angle = Math.atan2(entry.y - sy, entry.x - sx);
        const similarity = Math.cos(angle - theta);
        if (similarity > .88 && similarity > best) {
          closest = entry;
          best = similarity;
        }
      }
      if (closest)
        leaders.add(closest);
    }
    return { w, h, sx, sy, compact, leaders, protectedArea };
  }

  function settle() {
    stop();
    layout();
    nodes.forEach(({ node }) => { if (!node.hidden)
      node.classList.add('settled'); });
  }

  function lightEffect(className: string, initialize: (el: HTMLElement) => void, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const el = document.createElement('i');
    el.className = className;
    initialize(el);
    parts.flare.appendChild(el);
    animate(el, frames, options, () => el.remove());
  }
  const translate = (x: number, y: number, angle = 0, scale = 1) => 'translate(-50%,-50%) translate(' + x + 'px,' + y + 'px) rotate(' + angle + 'deg) scale(' + scale + ')';
  // Distance along a unit direction from the burst origin to the edge of a box.

  function exitDistance(field: Field, rect: Box, dx: number, dy: number) {
    const horizontal = dx ? ((dx > 0 ? rect.right : rect.left) - field.sx) / dx : Infinity;
    const vertical = dy ? ((dy > 0 ? rect.bottom : rect.top) - field.sy) / dy : Infinity;
    return Math.max(0, Math.min(horizontal, vertical));
  }

  function launchStrokes(field: Field, color: string[]) {
    const ns = 'http://www.w3.org/2000/svg', layer = document.createElementNS(ns, 'svg');
    layer.classList.add('kb-trails');
    layer.setAttribute('viewBox', '0 0 ' + field.w + ' ' + field.h);
    for (const { x, y, order } of field.leaders) {
      const vx = x - field.sx, vy = y - field.sy, len = Math.max(1, Math.hypot(vx, vy));
      const dx = vx / len, dy = vy / len;
      const start = exitDistance(field, field.protectedArea, dx, dy) + 3;
      const travel = len - start;
      if (travel < 12)
        continue;
      const curve = (order % 2 ? 1 : -1) * Math.min(travel * .13, field.compact ? 12 : 24);
      const point = (p: number, side: number) => [(field.sx + dx * (start + travel * p) - dy * side).toFixed(1),
        (field.sy + dy * (start + travel * p) + dx * side).toFixed(1)].join(' ');
      for (let line = 0; line < (order % 3 === 0 ? 2 : 1); line++) {
        const path = document.createElementNS(ns, 'path'), shift = line ? (field.compact ? 3 : 5) : 0;
        path.setAttribute('d', 'M' + point(.02, shift) + 'Q' + point(.40, curve + shift) + ' ' + point(line ? .76 : .96, shift));
        path.setAttribute('pathLength', '1');
        path.setAttribute('stroke', line ? color[0] : '#bb782a');
        path.setAttribute('stroke-width', String(line ? (field.compact ? 1.3 : 1.8) : (field.compact ? 1.8 : 2.6)));
        path.setAttribute('stroke-dasharray', line ? '.17 1' : '.26 1');
        layer.appendChild(path);
        animate(path, [
          { opacity: 0, strokeDashoffset: '.28' },
          { opacity: .85, strokeDashoffset: '-.03', offset: .28 },
          { opacity: .76, strokeDashoffset: '-.48', offset: .61 },
          { opacity: 0, strokeDashoffset: '-.95' }
        ], { duration: field.compact ? 420 : 480, delay: 220 + 100 * start / len + line * 35, fill: 'both' }, () => {
          path.remove();
          if (!layer.childElementCount)
            layer.remove();
        });
      }
    }
    if (layer.childElementCount)
      parts.flare.appendChild(layer);
  }

  function flash(field: Field) {
    const { compact, w, h } = field, base = Math.min(w, h), color = {
      spring: ['#e99b9c', '#f4c1a9', '#f3c36e', '#e6c28c'],
      summer: ['#90b482', '#d3ce72', '#edb96c', '#b3cf92'],
      autumn: ['#c98556', '#eac575', '#d99571', '#e1aa61'],
      winter: ['#b1cacf', '#d9c3bd', '#e7c781', '#adc6dc']
    }[season];
    launchStrokes(field, color);
    const floor = parts.counter.getBoundingClientRect().top - stage.getBoundingClientRect().top;
    const limits = { left: 8, top: 8, right: w - 8, bottom: floor - 4 };
    const count = compact ? 32 : 44;
    for (let i = 0; i < count; i++) {
      const ray = i % 7 === 0, star = i % 3 === 0;
      const turn = (i * 137.508 - 23) * Math.PI / 180, dx = Math.cos(turn), dy = Math.sin(turn);
      const start = exitDistance(field, field.protectedArea, dx, dy) + (i % 5) * 3;
      const available = exitDistance(field, limits, dx, dy) - start;
      if (available < 14)
        continue;
      const travel = Math.min(available * .83, base * (.10 + (i % 8) * .021));
      const size = (compact ? 4.2 : 5.5) + (i % 4) * 1.18;
      const spin = ray ? turn * 180 / Math.PI : (i % 2 ? 1 : -1) * (28 + i * 7);
      const along = (p: number, rotation: number, scale: number) => translate(dx * (start + travel * p), dy * (start + travel * p), rotation, scale);
      lightEffect(ray ? 'kb-tick' : star ? 'kb-star' : 'kb-petal', el => {
        if (!ray) {
          el.style.width = size + 'px';
          el.style.height = size * (star ? 1.38 : .59) + 'px';
        }
        if (!ray && !star)
          el.style.setProperty('--kb-color', color[i % color.length]);
      }, [
        { opacity: 0, transform: along(0, spin, .2) },
        { opacity: star ? .94 : .82, transform: along(.18, spin, ray ? .7 : 1), offset: .18 },
        { opacity: .76, transform: along(.65, ray ? spin : spin * 1.6, .96), offset: .58 },
        { opacity: 0, transform: along(1, ray ? spin : spin * 2, .31) }
      ], { duration: (ray ? 335 : 445) + (i % 6) * 37, delay: 200 + (i % 5) * 17 + Math.min(110, start * .18), fill: 'both', easing: 'cubic-bezier(.17,.53,.22,1)' });
    }
  }

  function play() {
    if (disposed || !stage.isConnected)
      return;
    stop();
    const field = layout();
    if (motionQuery.matches || !stage.animate) {
      nodes.forEach(({ node }) => { if (!node.hidden)
        node.classList.add('settled'); });
      return;
    }
    const thisVersion = version;
    stage.classList.add('is-playing');
    flash(field);
    let pending = nodes.filter(({ node }) => !node.hidden).length;
    nodes.forEach((entry, i) => {
      const { node, x, y } = entry;
      if (node.hidden)
        return;
      node.classList.add('flight');
      const vx = x - field.sx, vy = y - field.sy, dist = Math.max(1, Math.hypot(vx, vy));
      const cross = (i % 2 === 0 ? 1 : -1) * Math.min(dist * .13, field.compact ? 28 : 49);
      const twist = (i % 2 === 0 ? -1 : 1) * (22 + (i % 5) * 9);
      const from = (progress: number, arc: number, scale: number, rotation: number, dive = 0) => translate(vx * (progress - 1) - vy / dist * cross * arc, vy * (progress - 1) + vx / dist * cross * arc + dive, rotation, scale);
      const leader = field.leaders.has(entry);
      const delay = leader ? 0 : 22 + (i * 37) % 96;
      const duration = 1250 + (i * 43) % 185;
      // Build up behind the window. At the outer edge each sticker is still
      // small and fades in as it emerges into its own stretch of free space.
      const edge = clamp(exitDistance(field, field.protectedArea, vx / dist, vy / dist) / dist, 0, .99);
      const outside = (t: number) => edge + (1 - edge) * t;
      animate(node, [
        { opacity: 0, transform: from(0, 0, .1, 0), offset: 0 },
        { opacity: 0, transform: from(edge * .96, 0, .13, twist * .4), offset: .14, easing: 'ease-in' },
        { opacity: .72, transform: from(outside(.18), .15, .54, twist * .72), offset: .29, easing: 'ease-out' },
        { opacity: 1, transform: from(outside(.76), .63, 1.04, twist * .27), offset: .50, easing: 'ease-out' },
        { opacity: 1, transform: from(outside(1.045), .12, 1.035, -twist * .09), offset: .71, easing: 'ease-in-out' },
        { opacity: 1, transform: from(outside(.982), -.05, .984, twist * .05), offset: .85, easing: 'ease-out' },
        { opacity: 1, transform: from(1, 0, 1, 0), offset: 1 }
      ], { duration, delay, fill: 'both' }, () => {
        if (thisVersion !== version)
          return;
        node.classList.add('settled');
        node.classList.remove('flight');
        if (--pending === 0)
          stage.classList.remove('is-playing');
      });
    });
  }

  function resized() {
    if (disposed || layoutFrame)
      return;
    layoutFrame = window.requestAnimationFrame(() => {
      layoutFrame = 0;
      const previous = lastSize;
      layout();
      if (lastSize !== previous)
        settle();
    });
  }
  motionQuery.addEventListener('change', settle);
  window.addEventListener('resize', resized, { passive: true });
  const observer = window.ResizeObserver ? new ResizeObserver(resized) : undefined;
  [stage, headingEl, frameEl].forEach(element => observer?.observe(element));
  layout();
  if (motionQuery.matches) {
    settle();
  }
  else {
    const artwork = nodes.filter(({ node }) => !node.hidden).map(({ img }) => img.decode());
    void Promise.allSettled(artwork).then(play);
  }
  return () => {
    disposed = true;
    observer?.disconnect();
    window.removeEventListener('resize', resized);
    motionQuery.removeEventListener('change', settle);
    window.cancelAnimationFrame(layoutFrame);
    stop();
    food.replaceChildren();
  };
}
