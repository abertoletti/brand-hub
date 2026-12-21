const { createHash } = require('node:crypto');
const { escapeXml, fail } = require('./domain.cjs');
const { version: ruleVersion, platforms } = require('./profile-rules.cjs');
const { block, warn, perishable } = require('./profile-copy.cjs');
const fonts = ['Sora', 'Manrope', 'DejaVu Sans'];
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const LINE = 1.2;
// Bump when the same options would produce another picture.
const transformVersion = 1;

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (values) => '#' + values.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function createArtwork(sharp) {
  const svg = (width, height, body) =>
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`);
  const textTag = (t) =>
    `<text id="${t.id}" x="${t.x.toFixed(2)}" y="${t.y.toFixed(2)}" fill="${t.color}" font-family="${t.font}, DejaVu Sans, sans-serif" font-weight="${t.weight}" font-size="${t.size.toFixed(2)}">${escapeXml(t.text)}</text>`;
  // The rendered alpha channel is the source of truth for glyph bounds.
  async function ink(input) {
    const { data, info } = await sharp(input).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
    let left = info.width, top = info.height, right = -1, bottom = -1;
    for (let y = 0; y < info.height; y++)
      for (let x = 0; x < info.width; x++)
        if (data[y * info.width + x] > 24) {
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          bottom = y;
        }
    return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
  }
  async function measure(text, font, weight) {
    const size = 100, x = 100, y = 160;
    const width = Math.ceil(200 + [...text].length * size * 1.2);
    const box = await ink(svg(width, 260, textTag({ id: 'm', x, y, color: '#000000', font, weight, size, text })));
    if (!box) fail('Testo non rappresentabile con il carattere scelto.');
    return { left: (box.x - x) / size, width: box.w / size, top: (box.y - y) / size, height: box.h / size };
  }
  // Break into the requested number of lines, keeping words whole and lines even.
  function breakLines(text, lines) {
    const words = text.split(/\s+/).filter(Boolean);
    if (lines > words.length) return null;
    let best;
    const visit = (start, left, acc) => {
      if (left === 1) {
        const all = [...acc, words.slice(start).join(' ')];
        const cost = Math.max(...all.map((l) => [...l].length));
        if (!best || cost < best.cost) best = { cost, all };
        return;
      }
      for (let end = start + 1; end <= words.length - left + 1; end++)
        visit(end, left - 1, [...acc, words.slice(start, end).join(' ')]);
    };
    visit(0, lines, []);
    return best.all;
  }
  const bounds = (e) =>
    e.shape === 'circle' ? { x: e.cx - e.r, y: e.cy - e.r, w: 2 * e.r, h: 2 * e.r } : e;
  const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  function overlaps(box, e) {
    if (e.shape !== 'circle') return hits(box, e);
    const dx = Math.max(box.x - e.cx, 0, e.cx - box.x - box.w);
    const dy = Math.max(box.y - e.cy, 0, e.cy - box.y - box.h);
    return Math.hypot(dx, dy) < e.r;
  }
  // Intersect every view, then list the free rectangles left by the overlays.
  function safeAreas(rule) {
    const inner = rule.views.map(({ crop: [x, y, w, h], margin }) => ({
      x: x + margin, y: y + margin, r: x + w - margin, b: y + h - margin,
    }));
    const x = Math.max(...inner.map((v) => v.x)), y = Math.max(...inner.map((v) => v.y));
    const area = { x, y, w: Math.min(...inner.map((v) => v.r)) - x, h: Math.min(...inner.map((v) => v.b)) - y };
    const blocked = rule.views.flatMap((v) => v.exclusions.map(bounds));
    const cuts = (start, size, from, len) =>
      [...new Set([start, start + size, ...blocked.flatMap((b) => [b[from], b[from] + b[len]])])]
        .filter((v) => v >= start && v <= start + size).sort((a, b) => a - b);
    const xs = cuts(area.x, area.w, 'x', 'w'), ys = cuts(area.y, area.h, 'y', 'h');
    const free = [];
    for (let i = 0; i < xs.length; i++)
      for (let j = i + 1; j < xs.length; j++)
        for (let k = 0; k < ys.length; k++)
          for (let l = k + 1; l < ys.length; l++) {
            const box = { x: xs[i], y: ys[k], w: xs[j] - xs[i], h: ys[l] - ys[k] };
            if (!blocked.some((b) => hits(box, b))) free.push(box);
          }
    return { area, free };
  }
  // Compare one measured box with every view. Each issue says how far to move it.
  const sides = { left: 'a sinistra', right: 'a destra', top: 'in alto', bottom: 'in basso' };
  function inspectBox(id, name, box, rule) {
    const issues = [];
    const over = (area) => Object.fromEntries(Object.entries({
      left: Math.ceil(area.x - box.x), right: Math.ceil(box.x + box.w - area.x - area.w),
      top: Math.ceil(area.y - box.y), bottom: Math.ceil(box.y + box.h - area.y - area.h),
    }).filter(([, px]) => px > 0));
    const amounts = (cut) => Object.entries(cut).map(([side, px]) => `${px} px ${sides[side]}`).join(', ');
    for (const view of rule.views) {
      const [x, y, w, h] = view.crop, m = view.margin;
      const cut = over({ x: x + m, y: y + m, w: w - 2 * m, h: h - 2 * m });
      if (Object.keys(cut).length)
        issues.push({ ...block('outside_safe_area', `${name}: esce dall’area visibile (${view.id}) di ${amounts(cut)}. Riduci o sposta il contenuto.`), layer: id, view: view.id, cut });
      for (const e of view.exclusions)
        if (overlaps(box, e)) {
          const b = bounds(e);
          const move = { right: Math.ceil(b.x + b.w - box.x), up: Math.ceil(box.y + box.h - b.y) };
          issues.push({ ...block('overlay_overlap', `${name}: è coperto da ${e.label} (${view.id}). Spostalo di ${move.right} px a destra o ${move.up} px in alto.`), layer: id, view: view.id, overlay: e.label, move });
        }
    }
    return issues;
  }
  const maskWarnings = (rule) => [
    ...(rule.views.some((v) => v.expired) ? [warn('mask_expired', 'La calibrazione è troppo vecchia: usa uno screenshot recente.')] : []),
    ...(rule.views.some((v) => v.kind === 'assumption' && !v.expired) ? [warn('provisional_mask', 'Le sagome dei dispositivi sono stimate: confrontale con uno screenshot recente.')] : []),
  ];
  async function layout(rule, copy, style, hasLogo, placement) {
    const { free } = safeAreas(rule);
    // Smallest message size that stays near 11 px on the narrowest view.
    const minimum = Math.max(...rule.views.map((v) => (11 * v.crop[2]) / v.display));
    const ratio = 0.5;
    const candidates = [];
    for (const headLines of [1, 2, 3])
      for (const messageLines of copy.message ? [1, 2, 3] : [0]) {
        const head = breakLines(copy.headline, headLines);
        const message = messageLines ? breakLines(copy.message, messageLines) : [];
        if (!head || !message) continue;
        const h = await Promise.all(head.map((t) => measure(t, style.headingFont, 700)));
        const m = await Promise.all(message.map((t) => measure(t, style.bodyFont, 600)));
        const height = head.length * LINE + (m.length ? 0.25 + m.length * LINE * ratio : 0);
        const mark = hasLogo ? Math.min(height, 2.2) : 0;
        const width = Math.max(...h.map((v) => v.width), ...m.map((v) => v.width * ratio)) + (mark ? mark + 0.4 : 0);
        for (const box of free)
          candidates.push({ head, message, h, m, height, width, mark, box,
            size: Math.min(box.w / width, box.h / height, rule.canvas[1] * 0.2) });
      }
    const smallest = (c) => (c.m.length ? c.size * ratio : c.size);
    const fits = candidates.filter((c) => smallest(c) >= minimum);
    const pick = (fits.length ? fits : candidates).sort(
      (a, b) => b.size - a.size || b.box.w * b.box.h - a.box.w * a.box.h)[0];
    if (!pick) return { fits: false, minimum, layers: [] };
    const size = pick.size * 0.94; // keep a little breathing room
    const x = placement ? placement.x : pick.box.x + (pick.box.w - pick.width * size) / 2;
    const y = placement ? placement.y : pick.box.y + (pick.box.h - pick.height * size) / 2;
    const layers = [];
    if (pick.mark)
      layers.push({ id: 'logo', x, y: y + ((pick.height - pick.mark) * size) / 2, w: pick.mark * size, h: pick.mark * size });
    const left = x + (pick.mark ? (pick.mark + 0.4) * size : 0);
    let top = y;
    const line = (id, text, box, font, weight, fontSize, color) => {
      layers.push({ id, text, font, weight, size: fontSize, color,
        x: left - box.left * fontSize, y: top + fontSize * 0.95 });
      top += fontSize * LINE;
    };
    pick.head.forEach((t, i) => line(`headline-${i + 1}`, t, pick.h[i], style.headingFont, 700, size, style.textColor));
    top += 0.25 * size;
    pick.message.forEach((t, i) => line(`message-${i + 1}`, t, pick.m[i], style.bodyFont, 600, size * ratio, style.messageColor));
    return { fits: fits.length > 0, minimum, layers };
  }
  async function placeLogo(file, box, canvas) {
    const buffer = await sharp(file).resize(Math.round(box.w), Math.round(box.h), { fit: 'contain', background: '#00000000' }).png().toBuffer();
    return sharp({ create: { width: canvas[0], height: canvas[1], channels: 4, background: '#00000000' } })
      .composite([{ input: buffer, left: Math.round(box.x), top: Math.round(box.y) }]).png().toBuffer();
  }
  async function background(rule, style, template, photo, focal) {
    const [w, h] = rule.canvas;
    if (template === 'photo') {
      const meta = await sharp(photo).metadata();
      const scale = Math.max(w / meta.width, h / meta.height);
      const sw = Math.round(w / scale), sh = Math.round(h / scale);
      const at = (size, part, f) => Math.max(0, Math.min(size - part, Math.round(size * f - part / 2)));
      const image = await sharp(photo)
        .extract({ left: at(meta.width, sw, focal.x), top: at(meta.height, sh, focal.y), width: sw, height: sh })
        .resize(w, h).removeAlpha().png().toBuffer();
      return { image, upscaled: scale > 1.05, body: `<rect id="scrim" width="${w}" height="${h}" fill="${style.background}" opacity="0.72"/>` };
    }
    const accent = `fill="${style.accent}"`;
    return {
      body: `<rect id="background" width="${w}" height="${h}" fill="${style.background}"/><g id="decoration"><circle cx="${w * 0.95}" cy="${h * 0.08}" r="${h * 0.45}" ${accent} opacity=".12"/><circle cx="${w * 0.03}" cy="${h}" r="${h * 0.4}" ${accent} opacity=".1"/></g>`,
    };
  }
  // A photo can exceed the limit as PNG. The same picture then travels as JPEG.
  async function encode(input, spec, canvas) {
    const width = spec.width || canvas[0], height = spec.height || canvas[1];
    const image = sharp(input).resize(width, height).flatten({ background: '#ffffff' }).toColourspace('srgb');
    if (spec.format !== 'jpeg') {
      const png = await image.clone().png({ compressionLevel: 9 }).toBuffer();
      if (!spec.maxBytes || png.length <= spec.maxBytes) return { width, height, mime: 'image/png', data: png };
      return { ...(await encode(input, { ...spec, format: 'jpeg' }, canvas)), name: spec.name.replace(/\.png$/, '.jpg') };
    }
    let data;
    for (let quality = 92; quality >= 40; quality -= 8) {
      data = await image.clone().jpeg({ quality, chromaSubsampling: '4:4:4' }).toBuffer();
      if (!spec.maxBytes || data.length <= spec.maxBytes) break;
    }
    return { width, height, mime: 'image/jpeg', data };
  }
  const guide = (e) =>
    e.shape === 'circle'
      ? `<circle cx="${e.cx}" cy="${e.cy}" r="${e.r}" fill="#ff7a1a" fill-opacity=".45" stroke="#c2410c" stroke-width="4"/>`
      : `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="#ff7a1a" fill-opacity=".35" stroke="#c2410c" stroke-width="4"/>`;
  const outline = ({ x, y, w, h, bad }) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${bad ? '#dc2626' : '#16a34a'}" stroke-width="5"/>`;
  async function proof(clean, rule, view, boxes = []) {
    const [x, y, w, h] = view.crop, m = view.margin;
    const overlay = svg(...rule.canvas,
      `<rect x="${x + m}" y="${y + m}" width="${w - 2 * m}" height="${h - 2 * m}" fill="none" stroke="#1d4ed8" stroke-width="4" stroke-dasharray="18 12"/>${view.exclusions.map(guide).join('')}${boxes.map(outline).join('')}`);
    const guided = await sharp(clean).composite([{ input: overlay }]).png().toBuffer();
    const width = Math.min(1600, view.display * 2);
    return sharp(guided).extract({ left: x, top: y, width: w, height: h }).resize(width).png().toBuffer({ resolveWithObject: true });
  }
  async function cover(rule, options) {
    const { style, copy, template, logo, photo, focal, placement, previews } = options;
    const violations = [], warnings = [];
    const composed = await layout(rule, copy, style, !!logo, placement);
    if (!composed.fits)
      violations.push(block('layout_does_not_fit', 'Il testo non entra in modo leggibile nell’area sicura. Accorcialo o prepara un’altra composizione.'));
    const base = await background(rule, style, template, photo, focal);
    if (base.upscaled) violations.push(block('source_too_small', 'La foto di sfondo è troppo piccola: usa un originale più grande.'));
    const words = composed.layers.filter((l) => l.text);
    const mark = composed.layers.find((l) => l.id === 'logo');
    const markLayer = mark && (await placeLogo(logo, mark, rule.canvas));
    const backdrop = await sharp(base.image || svg(...rule.canvas, base.body))
      .composite(base.image ? [{ input: svg(...rule.canvas, base.body) }] : []).png().toBuffer();
    const boxes = [];
    for (const layer of words)
      boxes.push({ layer, box: await ink(svg(...rule.canvas, textTag(layer))) });
    if (mark) boxes.push({ layer: mark, box: await ink(markLayer) });
    for (const { layer, box } of boxes) {
      const [cw, ch] = rule.canvas;
      // A layer touching the canvas edge has been cut and its real bounds are unknown.
      if (!box || box.x <= 0 || box.y <= 0 || box.x + box.w >= cw || box.y + box.h >= ch) {
        violations.push({ ...block('outside_canvas', `${layer.id}: esce dal file.`), layer: layer.id });
        continue;
      }
      violations.push(...inspectBox(layer.id, layer.id, box, rule));
      if (layer.text) {
        const left = Math.max(0, box.x), top = Math.max(0, box.y);
        const sample = await sharp(backdrop)
          .extract({ left, top, width: Math.min(box.w, cw - left), height: Math.min(box.h, ch - top) })
          .removeAlpha().resize(24, 8, { fit: 'fill' }).raw().toBuffer();
        let worst = 21;
        for (let i = 0; i < sample.length; i += 3)
          worst = Math.min(worst, contrast(rgb(layer.color), [...sample.subarray(i, i + 3)]));
        layer.contrast = Number(worst.toFixed(2));
        if (worst < 4.5)
          violations.push({ ...block('low_contrast', `${layer.id}: contrasto insufficiente (${worst.toFixed(1)}:1).`), layer: layer.id });
      }
      layer.box = box;
    }
    if (perishable.test(copy.headline + ' ' + copy.message))
      warnings.push(warn('perishable_claim', 'Un prezzo nella copertina può diventare vecchio.'));
    warnings.push(...maskWarnings(rule));
    const clean = await sharp(backdrop)
      .composite([{ input: svg(...rule.canvas, words.map(textTag).join('')) }, ...(markLayer ? [{ input: markLayer }] : [])])
      .png().toBuffer();
    const embedded = async (id, buffer) =>
      `<image id="${id}" width="${rule.canvas[0]}" height="${rule.canvas[1]}" href="data:image/png;base64,${buffer.toString('base64')}"/>`;
    const files = [];
    for (const spec of rule.exports) {
      const out = await encode(clean, spec, rule.canvas);
      if (spec.maxBytes && out.data.length > spec.maxBytes)
        (spec === rule.exports[0] ? violations : warnings).push(
          (spec === rule.exports[0] ? block : warn)('file_too_large', `${spec.name}: supera ${Math.floor(spec.maxBytes / 1000)} KB.`));
      files.push({ name: spec.name, role: 'clean', ...out, ...(spec.note ? { note: spec.note } : {}) });
    }
    files.push({
      name: 'cover-editable.svg', role: 'editable', mime: 'image/svg+xml', width: rule.canvas[0], height: rule.canvas[1],
      data: svg(...rule.canvas, (base.image ? await embedded('photo', base.image) : '') + base.body + (markLayer ? await embedded('logo', markLayer) : '') + words.map(textTag).join('')),
    });
    for (const view of rule.views.filter((v) => !previews || previews.includes(v.id))) {
      const { data, info } = await proof(clean, rule, view);
      files.push({ name: `proof-${view.id}.png`, role: 'proof', view: view.id, mime: 'image/png', width: info.width, height: info.height, data });
    }
    return { files, violations, warnings, layers: composed.layers };
  }
  async function avatarSheet(clean) {
    const tile = async (px, round) => {
      const image = await sharp(clean).resize(px, px).ensureAlpha().png().toBuffer();
      return round ? sharp(image).composite([{ input: svg(px, px, `<circle cx="${px / 2}" cy="${px / 2}" r="${px / 2}"/>`), blend: 'dest-in' }]).png().toBuffer() : image;
    };
    const composites = [];
    for (const [row, y] of [[0, 20], [1, 240]])
      for (const [px, round, x] of [[180, true, 20], [180, false, 220], [48, true, 430], [32, true, 500]])
        composites.push({ input: await tile(px, round), left: x, top: y + (px < 100 ? 66 : 0) });
    return sharp(svg(560, 440, '<rect width="560" height="220" fill="#ffffff"/><rect y="220" width="560" height="220" fill="#15181c"/>')).composite(composites).png().toBuffer();
  }
  async function avatar(rule, { logo, surface }) {
    const violations = [], warnings = [];
    const source = await sharp(logo).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = source.info, px = source.data;
    let opaque = true;
    for (let i = 3; i < px.length; i += 4) if (px[i] < 250) { opaque = false; break; }
    const corner = [...px.subarray(0, 3)];
    let uniform = opaque;
    if (opaque)
      for (let y = 0; y < height && uniform; y++)
        for (let x = 0; x < width; x += y === 0 || y === height - 1 ? 1 : Math.max(1, width - 1)) {
          const i = (y * width + x) * 4;
          if ([0, 1, 2].some((c) => Math.abs(px[i + c] - corner[c]) > 14)) { uniform = false; break; }
        }
    // A plate with a flat border extends its own color. Transparent marks use the chosen surface.
    const plate = opaque ? (uniform ? hex(corner) : null) : surface;
    let left = width, top = height, right = 0, bottom = 0, sx = 0, sy = 0, sum = 0;
    const isInk = (i) => opaque
      ? !uniform || [0, 1, 2].some((c) => Math.abs(px[i + c] - corner[c]) > 14)
      : px[i + 3] > 24;
    const tone = [0, 0, 0];
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (!isInk(i)) continue;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
        sx += x; sy += y; sum++;
        for (const c of [0, 1, 2]) tone[c] += px[i + c];
      }
    if (!sum) fail('Il logo è vuoto. Scegli un altro file.');
    // Optical center: halfway between the bounding box and the visual weight.
    const cx = ((left + right) / 2 + sx / sum) / 2, cy = ((top + bottom) / 2 + sy / sum) / 2;
    let reach = 1;
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++)
        if (isInk((y * width + x) * 4)) reach = Math.max(reach, Math.hypot(x - cx, y - cy));
    let size = rule.canvas[0];
    const scaleFor = (s) => plate ? (s * (0.5 - rule.margin)) / reach : s / Math.min(width, height);
    // Never enlarge the mark: use a smaller canvas while the provider allows it.
    if (scaleFor(size) > 1) size = Math.floor(size / scaleFor(size));
    if (size < rule.min[0]) {
      violations.push(block('source_too_small', 'Il logo è troppo piccolo e verrebbe sfocato. Carica un originale più grande.'));
      size = rule.min[0];
    }
    const scale = scaleFor(size);
    let clean;
    if (plate) {
      const w = Math.max(1, Math.round((right - left + 1) * scale)), h = Math.max(1, Math.round((bottom - top + 1) * scale));
      const mark = await sharp(logo).ensureAlpha().extract({ left, top, width: right - left + 1, height: bottom - top + 1 }).resize(w, h, { fit: 'fill' }).png().toBuffer();
      const at = (c, start, len) => Math.max(0, Math.min(size - len, Math.round(size / 2 - (c - start) * scale)));
      clean = await sharp({ create: { width: size, height: size, channels: 3, background: plate } })
        .composite([{ input: mark, left: at(cx, left, w), top: at(cy, top, h) }]).png().toBuffer();
      const c = contrast(tone.map((v) => v / sum), rgb(plate));
      if (c < 1.6) violations.push(block('low_contrast', 'Il logo si confonde con lo sfondo: scegli un’altra superficie.'));
      else if (c < 3) warnings.push(warn('weak_contrast', 'Controlla la leggibilità del logo a 32 e 48 px.'));
    } else {
      warnings.push(warn('corners_cropped', 'Il logo riempie tutto il quadrato: il cerchio taglierà gli angoli.'));
      clean = await sharp(logo).resize(size, size, { fit: 'cover' }).removeAlpha().png().toBuffer();
    }
    return {
      violations, warnings, layers: [{ id: 'logo', scale: Number(scale.toFixed(3)), background: plate }],
      files: [
        { name: 'avatar.png', role: 'clean', mime: 'image/png', width: size, height: size, data: clean },
        { name: 'proof-avatar.png', role: 'proof', view: 'avatar', mime: 'image/png', width: 560, height: 440, data: await avatarSheet(clean) },
      ],
    };
  }
  // Find dense detail, such as words or a mark, in an imported picture. A flat file
  // has no text layer, so this is an estimate. null means it cannot be separated.
  async function detail(file, width) {
    const scale = Math.min(1, 750 / width), cell = 10;
    const { data, info } = await sharp(file).flatten({ background: '#ffffff' }).resize(Math.max(8, Math.round(width * scale))).greyscale().raw().toBuffer({ resolveWithObject: true });
    const step = info.channels, W = info.width, H = info.height, cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
    const edge = new Uint8Array(W * H), density = new Uint16Array(cols * rows);
    for (let y = 0; y < H - 1; y++)
      for (let x = 0; x < W - 1; x++) {
        const i = y * W + x, v = data[i * step];
        if (Math.abs(v - data[(i + 1) * step]) + Math.abs(v - data[(i + W) * step]) < 40) continue;
        edge[i] = 1;
        density[Math.floor(y / cell) * cols + Math.floor(x / cell)]++;
      }
    const dense = density.map((n) => (n >= cell * cell * 0.12 ? 1 : 0));
    const share = dense.reduce((n, v) => n + v, 0) / dense.length;
    if (share > 0.45) return null;
    // Words on one line are a few cells apart, lines of the same block closer.
    const seen = new Uint8Array(dense.length), boxes = [];
    for (let start = 0; start < dense.length; start++) {
      if (!dense[start] || seen[start]) continue;
      const queue = [start], group = [];
      seen[start] = 1;
      while (queue.length) {
        const at = queue.pop(), cx = at % cols, cy = Math.floor(at / cols);
        group.push(at);
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -3; dx <= 3; dx++) {
            const nx = cx + dx, ny = cy + dy, next = ny * cols + nx;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || !dense[next] || seen[next]) continue;
            seen[next] = 1;
            queue.push(next);
          }
      }
      if (group.length < 3) continue;
      const xs = group.map((g) => g % cols), ys = group.map((g) => Math.floor(g / cols));
      const from = [Math.max(0, Math.min(...xs) - 1) * cell, Math.max(0, Math.min(...ys) - 1) * cell];
      const to = [Math.min(W, (Math.max(...xs) + 2) * cell), Math.min(H, (Math.max(...ys) + 2) * cell)];
      let left = W, top = H, right = 0, bottom = 0;
      for (let y = from[1]; y < to[1]; y++)
        for (let x = from[0]; x < to[0]; x++)
          if (edge[y * W + x]) {
            left = Math.min(left, x); right = Math.max(right, x + 1);
            top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
          }
      boxes.push({ x: left / scale, y: top / scale, w: (right - left + 1) / scale, h: (bottom - top + 1) / scale });
    }
    return boxes;
  }
  const union = (boxes) => {
    const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
    return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
  };
  const between = (value, low, high) => Math.max(low, Math.min(high, value));
  // Place the untouched artwork on the canvas of one account. cover fills it and cuts
  // from the focal point, contain shows everything, safe keeps the content visible in
  // every view and moves it as little as possible.
  function placement(rule, round, { width, height }, fit, focal, content) {
    const [W, H] = rule.canvas;
    const fill = Math.max(W / width, H / height);
    const at = (size, length, f) => between(size / 2 - f * length, size - length, 0);
    const base = { left: at(W, width * fill, focal.x), top: at(H, height * fill, focal.y) };
    if (fit === 'cover') return { scale: fill, ...base };
    if (fit === 'contain') {
      const scale = Math.min(W / width, H / height);
      return { scale, left: (W - width * scale) / 2, top: (H - height * scale) / 2 };
    }
    if (round) {
      const scale = Math.min(fill, (W * (0.5 - rule.margin)) / (Math.hypot(content.w, content.h) / 2));
      return { scale, left: W / 2 - (content.x + content.w / 2) * scale, top: H / 2 - (content.y + content.h / 2) * scale };
    }
    // One pixel on each side absorbs the rounding to whole pixels.
    const options = safeAreas(rule).free.map(({ x, y, w, h }) => ({ x: x + 1, y: y + 1, w: w - 2, h: h - 2 })).filter((box) => box.w > 0 && box.h > 0).map((box) => {
      const scale = Math.min(fill, box.w / content.w, box.h / content.h);
      const wanted = { x: base.left + content.x * fill, y: base.top + content.y * fill };
      const x = between(wanted.x, box.x, box.x + box.w - content.w * scale), y = between(wanted.y, box.y, box.y + box.h - content.h * scale);
      return { scale, left: x - content.x * scale, top: y - content.y * scale, moved: Math.hypot(x - wanted.x, y - wanted.y) };
    });
    return options.sort((a, b) => b.scale - a.scale || a.moved - b.moved)[0];
  }
  // Adapt an uploaded picture to one account. The original file is only read.
  async function custom(rule, slot, { file, fit, focal, background, regions, previews }) {
    const violations = [], warnings = [], round = slot === 'avatar';
    const [W, H] = rule.canvas;
    const { width, height, hasAlpha } = await sharp(file).metadata();
    if ((regions || []).some((r) => r.x + r.w > width || r.y + r.h > height))
      fail(`regions_outside_artwork · Le aree indicate superano l’immagine (${width} × ${height}).`);
    const found = regions ? null : await detail(file, width);
    const boxes = regions || found || [];
    // The safe placement shows the entire picture, so nothing inside it can be cut.
    const bounds = regions ? 'declared' : fit === 'safe' ? 'contained' : found?.length ? 'estimated' : 'unknown';
    const whole = { x: 0, y: 0, w: width, h: height };
    const place = (way) => placement(rule, round, { width, height }, way, focal, regions?.length ? union(regions) : whole);
    const spot = place(fit);
    if (!spot) violations.push(block('no_safe_area', 'Le sagome di questo account non lasciano spazio libero. Controlla la calibrazione.'));
    const { scale, left, top } = spot ?? place('contain');
    // The frame around a reduced picture continues its own border color.
    const strip = (area) => sharp(file).flatten({ background: background || '#ffffff' }).toColourspace('srgb').extract(area).raw().toBuffer();
    const border = Buffer.concat(await Promise.all([
      strip({ left: 0, top: 0, width, height: 1 }), strip({ left: 0, top: height - 1, width, height: 1 }),
      strip({ left: 0, top: 0, width: 1, height }), strip({ left: width - 1, top: 0, width: 1, height }),
    ]));
    const median = [0, 1, 2].map((c) => border.filter((_, i) => i % 3 === c).sort()[Math.floor(border.length / 6)]);
    const even = border.every((v, i) => Math.abs(v - median[i % 3]) < 10);
    const color = background || hex(median);
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const x = Math.round(left), y = Math.round(top);
    const framed = x > 0 || y > 0 || x + w < W || y + h < H;
    if (framed && !even && !background)
      warnings.push(warn('visible_frame', 'Attorno all’immagine resta una cornice di colore uniforme: scegli il colore o un altro adattamento.'));
    if (hasAlpha && !background && !(await sharp(file).stats()).isOpaque)
      warnings.push(warn('transparency_filled', 'Le parti trasparenti vengono riempite: indica il colore se non va bene.'));
    const visible = { left: Math.max(0, -x), top: Math.max(0, -y) };
    const picture = await sharp(await sharp(file).flatten({ background: background || '#ffffff' }).resize(w, h, { fit: 'fill' }).png().toBuffer())
      .extract({ ...visible, width: Math.min(w, W - x) - visible.left, height: Math.min(h, H - y) - visible.top }).png().toBuffer();
    const clean = await sharp({ create: { width: W, height: H, channels: 3, background: color } })
      .composite([{ input: picture, left: Math.max(0, x), top: Math.max(0, y) }]).png().toBuffer();
    // Never enlarge the original: deliver fewer pixels while the network accepts them.
    const shrink = Math.min(1, 1 / scale);
    let output = [Math.floor(W * shrink), Math.floor(H * shrink)];
    if (output[0] < rule.min[0] || output[1] < rule.min[1]) {
      if (scale > 1.02) violations.push(block('source_too_small', `L’immagine è troppo piccola: servono almeno ${Math.ceil(width * scale * Math.max(rule.min[0] / W, rule.min[1] / H))} px di larghezza con questo adattamento.`));
      output = output.map((v, i) => Math.max(v, rule.min[i]));
    }
    // Declared areas are certain and block. Estimated detail only asks for a look.
    const placed = boxes.map((b) => ({ x: x + b.x * scale, y: y + b.y * scale, w: b.w * scale, h: b.h * scale }));
    placed.forEach((box, i) => {
      const id = `content-${i + 1}`, name = `Contenuto ${i + 1}`;
      let issues;
      if (round) {
        const reach = Math.max(...[box.x, box.x + box.w].flatMap((px) => [box.y, box.y + box.h].map((py) => Math.hypot(px - W / 2, py - H / 2))));
        issues = reach > W / 2 ? [{ ...block('outside_circle', `${name}: il cerchio lo taglia di ${Math.ceil(reach - W / 2)} px. Usa l’adattamento sicuro o un’immagine con più margine.`), layer: id, view: 'avatar' }] : [];
      } else {
        const outside = box.x < 0 || box.y < 0 || box.x + box.w > W || box.y + box.h > H;
        issues = [...(outside ? [{ ...block('outside_canvas', `${name}: esce dal file. Cambia adattamento o punto focale.`), layer: id }] : []), ...inspectBox(id, name, box, rule)];
      }
      box.bad = issues.length > 0;
      if (regions) violations.push(...issues);
      else warnings.push(...issues.map((v) => ({ ...v, severity: 'warning', code: 'possible_' + v.code, message: 'Possibile testo o dettaglio. ' + v.message })));
    });
    if (scale < 0.6 * Math.max(W / width, H / height) && !round)
      warnings.push(warn('artwork_reduced', `L’immagine viene ridotta al ${Math.round((100 * scale) / Math.max(W / width, H / height))}%: controlla che il testo si legga su telefono.`));
    if (bounds === 'estimated') warnings.push(warn('text_bounds_estimated', 'I limiti del testo sono stimati dall’immagine. Guarda le prove o indica le aree importanti.'));
    if (bounds === 'unknown') warnings.push(warn('text_bounds_unknown', 'Non è possibile riconoscere dove si trova il testo in questa immagine. Guarda le prove o indica le aree importanti.'));
    const files = [];
    if (round) {
      const data = await sharp(clean).resize(output[0], output[1]).png().toBuffer();
      warnings.push(...(!regions?.length && fit !== 'safe' ? [warn('corners_cropped', 'Il cerchio taglia gli angoli dell’immagine.')] : []));
      files.push({ name: 'avatar.png', role: 'clean', mime: 'image/png', width: output[0], height: output[1], data },
        { name: 'proof-avatar.png', role: 'proof', view: 'avatar', mime: 'image/png', width: 560, height: 440, data: await avatarSheet(clean) });
    } else {
      warnings.push(...maskWarnings(rule));
      for (const spec of rule.exports) {
        const out = await encode(clean, spec.width ? spec : { ...spec, width: output[0], height: output[1] }, rule.canvas);
        if (spec.maxBytes && out.data.length > spec.maxBytes)
          (spec === rule.exports[0] ? violations : warnings).push(
            (spec === rule.exports[0] ? block : warn)('file_too_large', `${spec.name}: supera ${Math.floor(spec.maxBytes / 1000)} KB.`));
        files.push({ name: spec.name, role: 'clean', ...out, ...(spec.note ? { note: spec.note } : {}) });
      }
      for (const view of rule.views.filter((v) => !previews || previews.includes(v.id))) {
        const { data, info } = await proof(clean, rule, view, placed);
        files.push({ name: `proof-${view.id}.png`, role: 'proof', view: view.id, mime: 'image/png', width: info.width, height: info.height, data });
      }
    }
    const rounded = (box) => ({ x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) });
    return {
      files, violations, warnings,
      layers: [{ id: 'artwork', x, y, w, h, scale: Number(scale.toFixed(4)) }, ...placed.map((box, i) => ({ id: `content-${i + 1}`, bounds, box: rounded(box) }))],
      transform: { version: transformVersion, fit, focal, background: framed || background ? color : null, original: [width, height], scale: Number(scale.toFixed(4)), canvas: rule.canvas, output, bounds },
    };
  }
  // Compare appearance after a provider recompresses or resizes the file. The
  // worst local block decides, so one changed word is not averaged away.
  async function similarity(a, b) {
    const side = 160, step = 16;
    const read = async (file) => {
      const { width, height } = await sharp(file).metadata();
      const image = (fit) => sharp(file).flatten({ background: '#ffffff' }).resize(side, side, { fit }).blur(0.8).toColourspace('srgb').removeAlpha().raw().toBuffer();
      return { ratio: width / height, image };
    };
    const [left, right] = await Promise.all([read(a), read(b)]);
    const cropped = Math.abs(left.ratio / right.ratio - 1) > 0.02;
    const [x, y] = await Promise.all([left, right].map((v) => v.image(cropped ? 'cover' : 'fill')));
    let worst = 0;
    for (let top = 0; top < side; top += step)
      for (let start = 0; start < side; start += step) {
        let total = 0;
        for (let row = top; row < top + step; row++)
          for (let i = (row * side + start) * 3; i < (row * side + start + step) * 3; i++) total += (x[i] - y[i]) ** 2;
        worst = Math.max(worst, Math.sqrt(total / (step * step * 3)) / 255);
      }
    if (worst > 0.12) return 'different';
    return worst < 0.05 && !cropped ? 'matching' : 'needs_review';
  }
  return { cover, avatar, custom, similarity };
}
// Only inputs that change the picture belong here, so unrelated brand edits keep previews valid.
function inputsHash(platform, slot, inputs) {
  return sha256(JSON.stringify([ruleVersion, platforms[platform][slot], inputs]));
}
function brief(platform, slot, { style, copy }, rule = platforms[platform][slot]) {
  return {
    platform, slot, canvas: rule.canvas, minimum: rule.min,
    safeAreas: (rule.views || []).map(({ id, crop, margin, exclusions, kind, confidence }) => ({ id, crop, margin, exclusions, kind, confidence })),
    subject: slot === 'cover' ? 'Tieni volti, prodotti e parole dentro l’intersezione delle aree e fuori dalle esclusioni.' : 'Marchio ufficiale centrato nel cerchio, senza ridisegnarlo.',
    palette: { background: style.background, text: style.textColor, accent: style.accent },
    fonts: { heading: style.headingFont, body: style.bodyFont },
    copy, exports: rule.exports,
    avoid: ['prezzi o dati che cambiano', 'guide, cornici o foto profilo simulate nel file finale'],
  };
}
module.exports = { createArtwork, transformVersion, inputsHash, brief, contrast, rgb, sha256, fonts };
