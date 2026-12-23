/**
 * Pure converter: plain style/tree objects -> Tailwind classes, raw CSS and markup.
 * No DOM or chrome.* access. Injected as a classic script (content scripts cannot
 * be ES modules), and also loadable with require() in Node.
 */
(() => {
  'use strict';

  if (globalThis.DesignLiftMapper) return;

  const MAX_DEPTH = 4; // root element is depth 0

  const SIDES = ['top', 'right', 'bottom', 'left'];
  const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

  /** Computed properties the caller needs to read for each element. */
  const STYLE_PROPS = [
    'display', 'position', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items',
    'row-gap', 'column-gap', 'grid-template-columns',
    ...SIDES.map((s) => `padding-${s}`),
    ...SIDES.map((s) => `margin-${s}`),
    'font-size', 'font-weight', 'text-align', 'line-height', 'color', 'background-color',
    ...CORNERS.map((c) => `border-${c}-radius`),
    ...SIDES.flatMap((s) => [`border-${s}-width`, `border-${s}-style`, `border-${s}-color`]),
    'box-shadow', 'opacity',
    'font-family', 'letter-spacing', 'text-decoration-line',
    'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'box-sizing',
    'flex-grow', 'flex-shrink', 'flex-basis', 'align-self',
    ...SIDES, 'z-index', 'overflow-x', 'overflow-y', 'visibility', 'clip', 'clip-path',
    'background-image', 'background-size', 'background-position', 'background-repeat', 'background-clip',
  ];

  /** Properties whose authored value matters ("auto", "50%"), not the resolved pixels. */
  const AUTHORED_PROPS = ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', ...SIDES,
    'margin-left', 'margin-right'];

  // Standard spacing scale steps (1 step = 0.25rem = 4px).
  const SPACING_STEPS = new Set([
    0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32,
    36, 40, 44, 48, 52, 56, 60, 64, 72, 80, 96,
  ]);
  const FONT_SIZES = { 12: 'xs', 14: 'sm', 16: 'base', 18: 'lg', 20: 'xl', 24: '2xl', 30: '3xl', 36: '4xl', 48: '5xl', 60: '6xl' };
  // Line height (px) that each text-* utility already applies.
  const DEFAULT_LEADING = { 12: 16, 14: 20, 16: 24, 18: 28, 20: 28, 24: 32, 30: 36, 36: 40, 48: 48, 60: 60 };
  const WEIGHTS = { 100: 'thin', 200: 'extralight', 300: 'light', 400: 'normal', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'extrabold', 900: 'black' };
  const RADII = { 2: '-sm', 4: '', 6: '-md', 8: '-lg', 12: '-xl', 16: '-2xl', 24: '-3xl' };

  const BLOCK_TAGS = new Set(('address article aside blockquote details dialog dd div dl dt fieldset figcaption figure '
    + 'footer form h1 h2 h3 h4 h5 h6 header hr main menu nav ol p pre section summary ul').split(' '));
  const DEFAULT_DISPLAY = {
    button: 'inline-block', input: 'inline-block', select: 'inline-block', textarea: 'inline-block',
    meter: 'inline-block', progress: 'inline-block', li: 'list-item', table: 'table', thead: 'table-header-group',
    tbody: 'table-row-group', tfoot: 'table-footer-group', tr: 'table-row', td: 'table-cell', th: 'table-cell',
    caption: 'table-caption', colgroup: 'table-column-group', col: 'table-column',
  };
  const DISPLAY_CLASSES = {
    flex: 'flex', 'inline-flex': 'inline-flex', grid: 'grid', 'inline-grid': 'inline-grid', block: 'block',
    'inline-block': 'inline-block', inline: 'inline', none: 'hidden', contents: 'contents', 'flow-root': 'flow-root',
  };
  const FORM_TAGS = new Set(['button', 'input', 'select', 'textarea']);
  const REPLACED_TAGS = new Set(['img', 'svg', 'video', 'canvas']); // display:block under preflight

  const px = (v) => (typeof v === 'string' && /^-?[\d.]+(e\+?\d+)?px$/.test(v) ? parseFloat(v) : 0);
  const num = (n) => String(Math.round(n * 100) / 100);
  const arbitrary = (v) => v.trim().replace(/,\s+/g, ',').replace(/\s+/g, '_');

  /** Parse rgb()/rgba()/color(srgb) into {hex, alpha}; null for other colour spaces. */
  function parseColor(value) {
    if (!value) return null;
    if (value === 'transparent') return { hex: '#000000', alpha: 0 };
    let parts;
    let scale = 1;
    let m = /^rgba?\(([^)]+)\)$/.exec(value);
    if (m) {
      parts = m[1].split(/[\s,/]+/).filter(Boolean);
    } else if ((m = /^color\(srgb ([^)]+)\)$/.exec(value))) {
      parts = m[1].split(/[\s/]+/).filter(Boolean);
      scale = 255;
    } else {
      return null;
    }
    const channel = (p) => Math.max(0, Math.min(255, Math.round(parseFloat(p) * scale)));
    const hex = '#' + parts.slice(0, 3).map((p) => channel(p).toString(16).padStart(2, '0')).join('');
    let alpha = 1;
    if (parts[3] !== undefined) alpha = parseFloat(parts[3]) / (parts[3].endsWith('%') ? 100 : 1);
    return { hex, alpha };
  }

  const isTransparent = (value) => {
    const c = parseColor(value);
    return c ? c.alpha === 0 : /\/\s*0\)$/.test(value || '');
  };

  function colorClass(prefix, value) {
    if (!value) return null;
    const c = parseColor(value);
    if (!c) return isTransparent(value) ? null : `${prefix}-[${arbitrary(value)}]`; // oklch(), lab(), ...
    if (c.alpha === 0) return null;
    const name = c.hex === '#ffffff' ? 'white' : c.hex === '#000000' ? 'black' : `[${c.hex}]`;
    if (c.alpha >= 1) return `${prefix}-${name}`;
    const pct = Math.round(c.alpha * 100);
    return `${prefix}-${name}/${pct % 5 === 0 && pct > 0 ? pct : `[${num(c.alpha)}]`}`;
  }

  function cssColor(value) {
    const c = parseColor(value);
    return c && c.alpha >= 1 ? c.hex : value;
  }

  /** One spacing utility, e.g. ("p", 16) -> "p-4", ("mt", -18) -> "-mt-[18px]". */
  function space(prefix, value) {
    const sign = value < 0 ? '-' : '';
    const abs = Math.abs(value);
    if (abs === 0) return `${prefix}-0`;
    if (abs === 1) return `${sign}${prefix}-px`;
    if (SPACING_STEPS.has(abs / 4)) return `${sign}${prefix}-${abs / 4}`;
    return `${sign}${prefix}-[${num(abs)}px]`;
  }

  /** Collapse [top, right, bottom, left] (numbers or 'auto') into the fewest utilities. */
  function collapseSpacing(p, [t, r, b, l]) {
    const one = (prefix, v) => (v === 0 ? null : v === 'auto' ? `${prefix}-auto` : space(prefix, v));
    if (t === r && r === b && b === l) return [one(p, t)].filter(Boolean);
    const y = t === b ? [one(`${p}y`, t)] : [one(`${p}t`, t), one(`${p}b`, b)];
    const x = l === r ? [one(`${p}x`, l)] : [one(`${p}r`, r), one(`${p}l`, l)];
    return [...y, ...x].filter(Boolean);
  }

  function cssShorthand([t, r, b, l]) {
    const f = (v) => (v === 'auto' ? 'auto' : v === 0 ? '0' : `${num(v)}px`);
    if (l !== r) return [t, r, b, l].map(f).join(' ');
    if (t !== b) return [t, r, b].map(f).join(' ');
    if (t !== r) return `${f(t)} ${f(r)}`;
    return f(t);
  }

  function radiusClass(prefix, value) {
    if (value.endsWith('%')) return parseFloat(value) >= 50 ? `${prefix}-full` : `${prefix}-[${value}]`;
    const n = px(value);
    if (n >= 9999) return `${prefix}-full`;
    if (RADII[n] !== undefined) return `${prefix}${RADII[n]}`;
    return `${prefix}-[${arbitrary(value)}]`;
  }

  function gridColumns(value) {
    if (!value || value === 'none') return null;
    const tracks = value.split(/\s+/);
    if (tracks.every((t) => /^[\d.]+px$/.test(t))) {
      const widths = tracks.map(parseFloat);
      if (widths.every((w) => Math.abs(w - widths[0]) <= 1)) return `grid-cols-${tracks.length}`;
    }
    return `grid-cols-[${arbitrary(value)}]`;
  }

  /** Split on commas that are not inside parentheses. */
  function splitLayers(value) {
    return value.split(/,(?![^(]*\))/).map((s) => s.trim());
  }

  /** Drop invisible shadow layers and move the colour after the offsets, as Tailwind expects. */
  function normalizeShadow(value) {
    if (!value || value === 'none') return null;
    const layers = [];
    for (const layer of splitLayers(value)) {
      const color = (/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-f]{3,8}/i.exec(layer) || [''])[0];
      if (color && isTransparent(color)) continue;
      let rest = layer.replace(color, '').trim().split(/\s+/);
      const inset = rest.includes('inset');
      rest = rest.filter((t) => t !== 'inset');
      if (rest.every((t) => parseFloat(t) === 0)) continue;
      layers.push([inset ? 'inset' : '', ...rest, color].filter(Boolean).join(' '));
    }
    return layers.length ? layers : null;
  }

  /** Arbitrary value for strings that may hold quotes or literal underscores. */
  const arbitraryText = (v) => arbitrary(v.replace(/_/g, '\\_').replace(/"/g, "'"));

  const SIZE_KEYWORDS = { '100%': 'full', '50%': '1/2', 'fit-content': 'fit', 'min-content': 'min', 'max-content': 'max' };

  function sizeClass(prefix, value) {
    if (SIZE_KEYWORDS[value]) return `${prefix}-${SIZE_KEYWORDS[value]}`;
    if (/^-?[\d.]+px$/.test(value)) return space(prefix, px(value));
    return `${prefix}-[${arbitrary(value)}]`;
  }

  /** The 1px clipped box that hides text visually but keeps it for screen readers. */
  function isScreenReaderOnly(get) {
    if (get('position') !== 'absolute') return false;
    if (/^rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)$/.test(get('clip')) || get('clip-path') === 'inset(50%)') return true;
    return px(get('width')) === 1 && px(get('height')) === 1 && get('overflow-x') === 'hidden';
  }

  /** Sizing, flex item, positioning, overflow and decoration. */
  function analyzeBox(get, add, { tag, parent, rect }) {
    const isRoot = !parent;

    let position = get('position');
    if (isRoot && /^(absolute|fixed|sticky)$/.test(position)) position = 'relative';
    if (position && position !== 'static') add(position, 'position', position);
    if (position && position !== 'static' && !isRoot) {
      for (const side of SIDES) {
        const v = get(side);
        if (v && v !== 'auto') add(sizeClass(side, v), side, v);
      }
      const z = get('z-index');
      if (z && z !== 'auto') add(`z-[${z}]`, 'z-index', z);
    }

    if (tag !== 'svg') {
      for (const [prop, prefix] of [['width', 'w'], ['height', 'h'], ['min-width', 'min-w'], ['min-height', 'min-h'],
        ['max-width', 'max-w'], ['max-height', 'max-h']]) {
        // The root is taken out of its layout, so it is sized from what was on screen.
        if (isRoot && rect && /^(width|height|min-height)$/.test(prop)) continue;
        let v = get(prop);
        if (!v || v === 'auto' || v === 'none' || v === '0px') continue;
        // Tailwind sizes include padding and border; content-box values do not.
        if (get('box-sizing') === 'content-box' && /^[\d.]+px$/.test(v)) {
          const sides = /width/.test(prop) ? ['left', 'right'] : ['top', 'bottom'];
          v = `${num(sides.reduce((sum, s) => sum + px(get(`padding-${s}`)) + px(get(`border-${s}-width`)), px(v)))}px`;
        }
        add(sizeClass(prefix, v), prop, v);
      }
      if (isRoot && rect) {
        add(sizeClass('w', `${num(rect.width)}px`), 'width', `${num(rect.width)}px`);
        add(sizeClass('min-h', `${num(rect.height)}px`), 'min-height', `${num(rect.height)}px`);
      }
    }

    if (parent && (parent.display || '').endsWith('flex')) {
      const grow = parseFloat(get('flex-grow')) || 0;
      if (grow) add(grow === 1 ? 'grow' : `grow-[${num(grow)}]`, 'flex-grow', num(grow));
      if (get('flex-shrink') === '0') add('shrink-0', 'flex-shrink', '0');
      const basis = get('flex-basis');
      if (basis && basis !== 'auto') add(sizeClass('basis', basis === '0%' ? '0px' : basis), 'flex-basis', basis);
    }
    const self = get('align-self');
    const s = { center: 'center', 'flex-start': 'start', start: 'start', 'flex-end': 'end', end: 'end', stretch: 'stretch', baseline: 'baseline' }[self];
    if (parent && s) add(`self-${s}`, 'align-self', self);

    const [ox, oy] = [get('overflow-x'), get('overflow-y')].map((v) => (v === 'scroll' ? 'auto' : v));
    const scrolls = (v) => /^(hidden|auto|clip)$/.test(v);
    if (tag !== 'svg' && !FORM_TAGS.has(tag)) {
      if (ox === oy && scrolls(ox)) add(`overflow-${ox}`, 'overflow', ox);
      else {
        if (scrolls(ox)) add(`overflow-x-${ox}`, 'overflow-x', ox);
        if (scrolls(oy)) add(`overflow-y-${oy}`, 'overflow-y', oy);
      }
    }
    if (get('visibility') === 'hidden' && (!parent || parent.visibility !== 'hidden')) add('invisible', 'visibility', 'hidden');

    for (const line of get('text-decoration-line').split(' ')) {
      const cls = { underline: 'underline', 'line-through': 'line-through', overline: 'overline' }[line];
      if (cls) add(cls, 'text-decoration-line', line);
    }

    const image = get('background-image');
    if (image && image !== 'none' && !(image.includes('data:') && image.length > 2000)) {
      add(`bg-[${arbitraryText(image.replace(/url\("([^"()\s]+)"\)/g, 'url($1)'))}]`, 'background-image', image);
      for (const [prop, initial] of [['background-size', 'auto'], ['background-position', '0% 0%'], ['background-repeat', 'repeat']]) {
        const v = get(prop);
        if (v && v !== initial) add(`[${prop}:${arbitraryText(v)}]`, prop, v);
      }
      if (get('background-clip') === 'text') add(['bg-clip-text', 'text-transparent'], '-webkit-background-clip', 'text');
    }
  }

  function defaultDisplay(tag) {
    return DEFAULT_DISPLAY[tag] || (BLOCK_TAGS.has(tag) ? 'block' : 'inline');
  }

  /**
   * Convert one element's computed styles.
   * @param {Object<string,string>} style computed values keyed by CSS property name
   * @param {{tag?: string, parent?: Object<string,string>|null}} [ctx] parent is null for the root
   * @returns {{classes: string[], decls: [string, string][]}}
   */
  function analyzeStyle(style, ctx = {}) {
    const tag = (ctx.tag || 'div').toLowerCase();
    const parent = ctx.parent || null;
    const get = (p) => style[p] || '';
    const classes = [];
    const decls = [];
    const add = (cls, prop, value) => {
      if (cls) classes.push(...[].concat(cls));
      if (prop) decls.push([prop, value]);
    };

    if (isScreenReaderOnly(get)) {
      return {
        classes: ['sr-only'],
        decls: [['position', 'absolute'], ['width', '1px'], ['height', '1px'], ['overflow', 'hidden'],
          ['clip', 'rect(0, 0, 0, 0)'], ['white-space', 'nowrap']],
      };
    }

    // Layout
    const display = get('display');
    const isFlex = display.endsWith('flex');
    const isGrid = display.endsWith('grid');
    const blockified = display === 'block'
      && (/flex|grid/.test((parent && parent.display) || '') || /^(absolute|fixed)$/.test(get('position')));
    if (display && display !== defaultDisplay(tag) && !blockified) {
      add(DISPLAY_CLASSES[display], DISPLAY_CLASSES[display] && 'display', display);
    }
    if (REPLACED_TAGS.has(tag) && display === 'inline' && !/flex|grid/.test((parent && parent.display) || '')) {
      classes.push('inline');
    }
    if (isFlex) {
      const dir = { column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' }[get('flex-direction')];
      if (dir) add(dir, 'flex-direction', get('flex-direction'));
      const wrap = { wrap: 'flex-wrap', 'wrap-reverse': 'flex-wrap-reverse' }[get('flex-wrap')];
      if (wrap) add(wrap, 'flex-wrap', get('flex-wrap'));
    }
    if (isFlex || isGrid) {
      const justify = get('justify-content');
      const j = { center: 'center', 'flex-end': 'end', end: 'end', right: 'end', 'space-between': 'between', 'space-around': 'around', 'space-evenly': 'evenly' }[justify];
      if (j) add(`justify-${j}`, 'justify-content', justify);
      const items = get('align-items');
      const i = { center: 'center', 'flex-start': 'start', start: 'start', 'flex-end': 'end', end: 'end', baseline: 'baseline' }[items];
      if (i) add(`items-${i}`, 'align-items', items);

      const rowGap = px(get('row-gap'));
      const colGap = px(get('column-gap'));
      if (rowGap && rowGap === colGap) add(space('gap', rowGap), 'gap', `${num(rowGap)}px`);
      else {
        if (rowGap) add(space('gap-y', rowGap), 'row-gap', `${num(rowGap)}px`);
        if (colGap) add(space('gap-x', colGap), 'column-gap', `${num(colGap)}px`);
      }
    }
    if (isGrid) {
      const cols = gridColumns(get('grid-template-columns'));
      if (cols) add(cols, 'grid-template-columns', get('grid-template-columns'));
    }

    // Spacing
    const nativeControl = FORM_TAGS.has(tag) && /^(inset|outset)$/.test(get('border-top-style'));
    for (const [prop, prefix] of [['padding', 'p'], ['margin', 'm']]) {
      if (prop === 'padding' && nativeControl) continue; // unstyled browser control
      const values = SIDES.map((s) => (get(`${prop}-${s}`) === 'auto' ? 'auto' : px(get(`${prop}-${s}`))));
      if (values.some((v) => v !== 0)) add(collapseSpacing(prefix, values), prop, cssShorthand(values));
    }

    // Typography (inherited: children only report what differs from their parent)
    const changed = (prop, initial) => {
      const v = get(prop);
      if (!v) return false;
      return parent ? v !== parent[prop] : !initial.includes(v);
    };
    const size = px(get('font-size'));
    // Chrome gives form controls their own 13.33px font; that is not page styling.
    const nativeFont = FORM_TAGS.has(tag) && get('font-size') === '13.3333px';
    const sizeChanged = size > 0 && !nativeFont && changed('font-size', ['16px']);
    if (sizeChanged) add(FONT_SIZES[size] ? `text-${FONT_SIZES[size]}` : `text-[${num(size)}px]`, 'font-size', get('font-size'));
    if (changed('font-weight', ['400'])) {
      const w = get('font-weight');
      add(WEIGHTS[w] ? `font-${WEIGHTS[w]}` : `font-[${w}]`, 'font-weight', w);
    }
    const buttonCenter = tag === 'button' && get('text-align') === 'center'; // browser and preflight default
    if (!buttonCenter && changed('text-align', ['start', 'left'])) {
      const align = get('text-align').replace('-webkit-', '');
      if (['left', 'center', 'right', 'justify', 'start', 'end'].includes(align)) add(`text-${align}`, 'text-align', align);
    }
    const family = get('font-family');
    if (!nativeControl && family && changed('font-family', ['"Times New Roman"', 'Times'])) {
      add(`font-[${arbitraryText(family)}]`, 'font-family', family);
    }
    const tracking = get('letter-spacing');
    if (tracking && !nativeControl && changed('letter-spacing', ['normal'])) {
      add(tracking === 'normal' ? 'tracking-normal' : `tracking-[${tracking}]`, 'letter-spacing', tracking);
    }
    const leading = px(get('line-height'));
    if (leading && (changed('line-height', ['normal']) || (sizeChanged && !parent))) {
      let cls = null;
      if (DEFAULT_LEADING[size] !== leading) {
        if (leading === size) cls = 'leading-none';
        else if (leading % 4 === 0 && leading >= 12 && leading <= 40) cls = `leading-${leading / 4}`;
        else cls = `leading-[${num(leading)}px]`;
      }
      add(cls, 'line-height', `${num(leading)}px`);
    }
    const nativeColor = nativeControl && get('color') === 'rgb(0, 0, 0)';
    if (!nativeColor && changed('color', ['rgb(0, 0, 0)'])) {
      const value = get('color');
      add(colorClass('text', value), !isTransparent(value) && 'color', cssColor(value));
    }

    // Background
    const bg = get('background-color');
    const nativeBg = nativeControl && ['rgb(239, 239, 239)', 'rgb(240, 240, 240)', 'rgb(255, 255, 255)'].includes(bg);
    if (bg && !isTransparent(bg) && !nativeBg) add(colorClass('bg', bg), 'background-color', cssColor(bg));

    // Radius
    const radii = CORNERS.map((c) => get(`border-${c}-radius`).split(' ')[0] || '0px');
    if (radii.some((r) => parseFloat(r) > 0)) {
      const [tl, tr, br, bl] = radii;
      const css = (v) => (px(v) >= 9999 ? '9999px' : v);
      if (radii.every((r) => r === tl)) add(radiusClass('rounded', tl), 'border-radius', css(tl));
      else {
        const nonZero = (p, v) => (parseFloat(v) > 0 ? radiusClass(p, v) : null);
        let cls;
        if (tl === tr && bl === br) cls = [nonZero('rounded-t', tl), nonZero('rounded-b', bl)];
        else if (tl === bl && tr === br) cls = [nonZero('rounded-l', tl), nonZero('rounded-r', tr)];
        else cls = [nonZero('rounded-tl', tl), nonZero('rounded-tr', tr), nonZero('rounded-br', br), nonZero('rounded-bl', bl)];
        add(cls.filter(Boolean), 'border-radius', radii.map(css).join(' '));
      }
    }

    // Borders
    if (!nativeControl) {
      const borders = SIDES.map((side) => ({
        side,
        width: /^(none|hidden|)$/.test(get(`border-${side}-style`)) ? 0 : px(get(`border-${side}-width`)),
        style: get(`border-${side}-style`),
        color: get(`border-${side}-color`),
      }));
      const visible = borders.filter((b) => b.width > 0);
      if (visible.length) {
        const widthClass = (p, w) => (w === 1 ? p : [2, 4, 8].includes(w) ? `${p}-${w}` : `${p}-[${num(w)}px]`);
        const first = visible[0];
        const uniform = visible.length === 4
          && visible.every((b) => b.width === first.width && b.style === first.style && b.color === first.color);
        if (uniform) {
          add(widthClass('border', first.width), 'border', `${num(first.width)}px ${first.style} ${cssColor(first.color)}`);
          add(colorClass('border', first.color));
        } else {
          const sameColor = visible.every((b) => b.color === first.color);
          for (const b of visible) {
            const p = `border-${b.side[0]}`;
            add(widthClass(p, b.width), `border-${b.side}`, `${num(b.width)}px ${b.style} ${cssColor(b.color)}`);
            if (!sameColor) add(colorClass(p, b.color));
          }
          if (sameColor) add(colorClass('border', first.color));
        }
        if (['dashed', 'dotted', 'double'].includes(first.style)) add(`border-${first.style}`);
      }
    }

    // Effects
    const shadow = normalizeShadow(get('box-shadow'));
    if (shadow) add(`shadow-[${shadow.map(arbitrary).join(',')}]`, 'box-shadow', shadow.join(', '));
    const opacity = get('opacity') === '' ? 1 : parseFloat(get('opacity'));
    if (opacity < 1) {
      const pct = Math.round(opacity * 100);
      add(pct % 5 === 0 ? `opacity-${pct}` : `opacity-[${num(opacity)}]`, 'opacity', num(opacity));
    }

    analyzeBox(get, add, { tag, parent, rect: ctx.rect });

    return { classes: classes.filter(Boolean), decls };
  }

  // ---------------------------------------------------------------- sanitizing

  const DROP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'link', 'meta', 'base', 'iframe', 'frame', 'object', 'embed']);
  const VOID_TAGS = new Set(['area', 'br', 'col', 'hr', 'img', 'input', 'source', 'track', 'wbr']);
  const HTML_ATTRS = new Set(('href src alt title type name value placeholder for role disabled checked selected readonly '
    + 'required multiple colspan rowspan width height target rel open datetime label rows cols maxlength min max step '
    + 'controls loop muted autoplay poster tabindex lang dir').split(' '));
  const URL_ATTRS = new Set(['href', 'src', 'poster', 'xlink:href']);

  function cleanAttrs(node) {
    const out = {};
    for (const [rawName, value] of Object.entries(node.attrs || {})) {
      const name = node.svg ? rawName : rawName.toLowerCase();
      if (!/^[a-zA-Z_:][\w:.-]*$/.test(name)) continue;
      if (/^(on|data-)/i.test(name) || name === 'class' || name === 'style') continue;
      if (!node.svg && !HTML_ATTRS.has(name) && !name.startsWith('aria-')) continue;
      if (URL_ATTRS.has(name) && /^\s*(javascript|vbscript):/i.test(value)) continue;
      if (name === 'value' && node.tag === 'input' && /password|hidden/i.test(node.attrs.type || '')) continue;
      out[name] = String(value);
    }
    return out;
  }

  const CONTENT_TAGS = new Set(['img', 'svg', 'picture', 'video', 'canvas', 'input', 'select', 'textarea', 'button']);

  /** Does this subtree hold anything a reader would miss? */
  function hasContent(node) {
    if (DROP_TAGS.has(node.tag.toLowerCase())) return false;
    return CONTENT_TAGS.has(node.tag) || (node.children || []).some((c) => (typeof c === 'string' ? !!c.trim() : hasContent(c)));
  }

  /**
   * Strip noise and enforce the depth limit. Returns a new tree (or null).
   * Node shape: {tag, svg?, attrs, style, children: (node|string)[], truncated?}
   */
  function sanitizeTree(node, maxDepth = MAX_DEPTH, depth = 0, keep = {}) {
    const tag = node.svg ? node.tag : node.tag.toLowerCase();
    if (DROP_TAGS.has(tag.toLowerCase())) return null;
    if (tag === 'input' && (node.attrs || {}).type === 'hidden') return null;
    const pre = keep.pre || tag === 'pre' || tag === 'textarea';
    const out = { tag, svg: !!node.svg, attrs: cleanAttrs(node), style: node.style || {}, children: [], truncated: !!node.truncated };

    for (const child of node.children || []) {
      if (typeof child === 'string') {
        let text = pre ? child : child.replace(/[ \t\r\n\f]+/g, ' ');
        if (!text) continue;
        out.children.push(text);
      } else if (depth >= maxDepth && !node.svg && !hasContent(child)) {
        // Past the limit only empty decoration is pruned.
        if (!DROP_TAGS.has(child.tag.toLowerCase())) out.truncated = true;
      } else {
        const clean = sanitizeTree(child, maxDepth, depth + 1, { pre });
        if (clean) out.children.push(clean);
      }
    }
    // Where siblings flow inline, a space (or its absence) is visible, so keep the source's.
    out.tight = !/flex|grid/.test(out.style.display || '')
      && out.children.some((c) => typeof c !== 'string' && /^inline/.test(c.style.display || ''));
    if (!pre) trimEdges(out);
    return out;
  }

  /** Remove indentation whitespace at the edges of an element's content. */
  function trimEdges(node) {
    const c = node.children;
    if (!node.tight && c.every((x) => typeof x !== 'string' || !x.trim())) {
      // Between block, flex or grid children, whitespace is only source indentation.
      node.children = c.filter((x) => typeof x !== 'string');
      return;
    }
    if (typeof c[0] === 'string') c[0] = c[0].trimStart();
    if (typeof c[c.length - 1] === 'string') c[c.length - 1] = c[c.length - 1].trimEnd();
    node.children = c.filter((x) => x !== '');
  }

  // ----------------------------------------------------------------- rendering

  const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escapeAttr = (s) => escapeText(s).replace(/"/g, '&quot;');
  const jsxText = (s) => (/[{}<>\n]/.test(s) || /^\s|\s$/.test(s) ? `{${JSON.stringify(s)}}` : s.replace(/&/g, '&amp;'));

  const JSX_NAMES = {
    for: 'htmlFor', tabindex: 'tabIndex', colspan: 'colSpan', rowspan: 'rowSpan', readonly: 'readOnly',
    maxlength: 'maxLength', datetime: 'dateTime', autoplay: 'autoPlay', value: 'defaultValue', checked: 'defaultChecked',
  };
  const NUMERIC_JSX = new Set(['tabIndex', 'colSpan', 'rowSpan', 'rows', 'cols', 'maxLength']);
  const BOOLEAN_ATTRS = new Set(['disabled', 'checked', 'selected', 'readonly', 'required', 'multiple', 'open', 'controls', 'loop', 'muted', 'autoplay']);

  function renderAttr(name, value, node, jsx) {
    let out = name;
    if (jsx) {
      if (name === 'selected') return null; // React wants this on <select defaultValue>
      const keepValue = name === 'value' && (!/^(input|select|textarea)$/.test(node.tag)
        || /button|submit|checkbox|radio/.test(node.attrs.type || ''));
      if (!keepValue) out = JSX_NAMES[name] || name;
      if (!/^(aria|data)-/.test(out)) out = out.replace(/[-:]([a-z])/g, (_, c) => c.toUpperCase());
    }
    if (BOOLEAN_ATTRS.has(name)) return out;
    if (jsx && NUMERIC_JSX.has(out) && /^-?\d+$/.test(value)) return `${out}={${value}}`;
    return `${out}="${jsx ? value.replace(/&/g, '&amp;').replace(/"/g, '&quot;') : escapeAttr(value)}"`;
  }

  function openTag(node, classes, jsx) {
    const parts = [node.tag];
    if (classes.length) parts.push(`${jsx ? 'className' : 'class'}="${escapeAttr(classes.join(' '))}"`);
    for (const [name, value] of Object.entries(node.attrs)) {
      const attr = renderAttr(name, value, node, jsx);
      if (attr) parts.push(attr);
    }
    return parts.join(' ');
  }

  /** @param {boolean} inline render on one line so significant whitespace survives */
  function render(node, classesFor, jsx, indent, inline) {
    const pad = inline ? '' : indent;
    const head = openTag(node, classesFor(node), jsx);
    const marker = node.truncated ? (jsx ? '{/* … */}' : '<!-- … -->') : '';
    let kids = node.children;
    // React takes textarea content as defaultValue, not as children.
    if (jsx && node.tag === 'textarea' && kids.length) {
      return `${pad}<${head} defaultValue={${JSON.stringify(kids.join(''))}} />`;
    }
    if (!kids.length && !marker) {
      if (VOID_TAGS.has(node.tag)) return `${pad}<${head}${jsx ? ' /' : ''}>`;
      if (jsx || node.svg) return `${pad}<${head} />`;
      return `${pad}<${head}></${node.tag}>`;
    }
    const oneLine = inline || node.tight || node.tag === 'pre' || node.tag === 'textarea' || kids.some((k) => typeof k === 'string');
    if (oneLine) {
      const body = kids.map((k) => (typeof k === 'string'
        ? (jsx ? jsxText(k) : escapeText(k))
        : render(k, classesFor, jsx, '', true))).join('');
      return `${pad}<${head}>${body}${marker}</${node.tag}>`;
    }
    const lines = kids.map((k) => render(k, classesFor, jsx, `${indent}  `, false));
    if (marker) lines.push(`${indent}  ${marker}`);
    return `${pad}<${head}>\n${lines.join('\n')}\n${pad}</${node.tag}>`;
  }

  // Zero specificity: replaces browser defaults without overriding any snippet rule.
  const RESET = `:where(.lift-card, .lift-card *) {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  border: 0 solid;
  background: transparent;
  font: inherit;
  letter-spacing: inherit;
  color: inherit;
  text-decoration: inherit;
  list-style: none;
}`;

  /**
   * Turn a raw element tree into every output format.
   * @returns {{htmlTailwind: string, jsxTailwind: string, htmlRaw: string, rawCss: string}}
   */
  function buildSnippet(tree, { maxDepth = MAX_DEPTH } = {}) {
    const root = sanitizeTree(tree, maxDepth) || { tag: 'div', attrs: {}, style: {}, children: [] };
    const tailwind = new Map();
    const raw = new Map();
    const rules = new Map(); // declaration body -> class name, so identical elements share a rule

    (function visit(node, parentStyle) {
      // SVG internals are styled through attributes; only the <svg> itself gets classes.
      const inner = node.svg && node.tag !== 'svg';
      const { classes, decls } = inner ? { classes: [], decls: [] } : analyzeStyle(node.style, {
        tag: node.tag, parent: parentStyle, rect: node === root ? tree.rect : null,
      });
      tailwind.set(node, classes);
      const body = decls.map(([p, v]) => `  ${p}: ${String(v).replace(/</g, '%3C')};`).join('\n');
      const isRoot = node === root;
      if (body || isRoot) {
        if (!rules.has(body)) rules.set(body, isRoot ? 'lift-card' : `lift-${rules.size}`);
        raw.set(node, [rules.get(body)]);
      }
      for (const child of node.children) if (typeof child !== 'string') visit(child, node.style);
    })(root, null);

    const of = (map) => (node) => map.get(node) || [];
    return {
      htmlTailwind: render(root, of(tailwind), false, '', false),
      jsxTailwind: render(root, of(tailwind), true, '', false),
      htmlRaw: render(root, of(raw), false, '', false),
      rawCss: [RESET, ...[...rules].filter(([body]) => body).map(([body, name]) => `.${name} {\n${body}\n}`)].join('\n\n'),
    };
  }

  const api = Object.freeze({ MAX_DEPTH, STYLE_PROPS, AUTHORED_PROPS, parseColor, colorClass, collapseSpacing, analyzeStyle, sanitizeTree, buildSnippet });
  globalThis.DesignLiftMapper = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
