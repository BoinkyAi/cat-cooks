/* =============================================================================
   Cat Cooks — app.js
   Vanilla JS, no dependencies. Runs in the browser AND is require()-able in
   node so the pure logic can be unit tested (see site.test.js).

   Everything the UI shows is derived at runtime from ./recipes.json:
   category chips, ingredient options, counts, dates. Nothing is hardcoded,
   so swapping the sample JSON for the real scrape needs no code change.

   All URLs used here are RELATIVE (no leading "/") because the site is served
   from a random subpath, e.g. https://host/t/<token>/.
   ========================================================================== */

'use strict';

/* =============================================================================
   1. PURE LOGIC — no DOM access below this banner until section 2.
   ========================================================================== */

var SORT_MODES = ['newest', 'oldest', 'az', 'za'];
var DEFAULT_SORT = 'newest';
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Lowercase + collapse whitespace. Used for every comparison in the app. */
function normalizeText(value) {
  if (value === null || value === undefined) return '';
  return String(value).toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * normalizeText + accents stripped, for the search box only, so "canele"
 * finds "Canelés" and "creme" finds "Crème". Facet keys and ids keep using
 * normalizeText, so no label or link changes meaning.
 */
function foldText(value) {
  var s = normalizeText(value);
  if (typeof s.normalize !== 'function') return s;
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/**
 * Make any data-supplied path safe for a random-subpath deployment:
 * strips leading "./" and any leading "/" so "images/x.jpg" resolves against
 * the current directory instead of the server root. Absolute URLs and data:
 * URIs are passed through untouched.
 */
function toRelativeUrl(path) {
  var p = String(path === null || path === undefined ? '' : path).trim();
  if (!p) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.slice(0, 2) === '//') return p;
  p = p.replace(/^(\.\/)+/, '');
  p = p.replace(/^\/+/, '');
  return p;
}

/** "YYYY-MM-DD" -> sortable integer (20260812). Unparseable -> null. */
function dateValue(dateStr) {
  var s = String(dateStr === null || dateStr === undefined ? '' : dateStr).trim();
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
  var t = Date.parse(s);
  if (isNaN(t)) return null;
  var d = new Date(t);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

/** "2026-08-12" -> "12 Aug 2026". Parsed by hand to avoid timezone drift. */
function formatDate(dateStr) {
  var s = String(dateStr === null || dateStr === undefined ? '' : dateStr).trim();
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return '';
  var month = MONTHS[Number(m[2]) - 1];
  if (!month) return '';
  return String(Number(m[3])) + ' ' + month + ' ' + m[1];
}

/** Haystack for the search box: title + ingredient text (display and key). */
function recipeSearchText(recipe) {
  var r = recipe || {};
  var parts = [r.title || ''];
  parts = parts.concat(r.ingredients_display || [], r.ingredients_key || []);
  return foldText(parts.join(' '));
}

/** Every whitespace-separated token must appear in the haystack. */
function matchesQuery(recipe, query) {
  var q = foldText(query);
  if (!q) return true;
  var hay = recipeSearchText(recipe);
  var tokens = q.split(' ').filter(Boolean);
  for (var i = 0; i < tokens.length; i++) {
    if (hay.indexOf(tokens[i]) === -1) return false;
  }
  return true;
}

/**
 * filterRecipes(recipes, state)
 *   state = { query, categories: [..], ingredients: [..] }
 *   - query       : token-AND substring match over title + ingredients
 *   - categories  : OR within the dimension (multi-select chips)
 *   - ingredients : AND within the dimension (recipe must contain them all)
 */
function filterRecipes(recipes, state) {
  var list = Array.isArray(recipes) ? recipes : [];
  var st = state || {};
  var cats = (st.categories || []).map(normalizeText).filter(Boolean);
  var ings = (st.ingredients || []).map(normalizeText).filter(Boolean);
  var query = st.query || '';

  return list.filter(function (recipe) {
    if (!matchesQuery(recipe, query)) return false;

    if (cats.length) {
      var recipeCats = (recipe.categories || []).map(normalizeText);
      var hitsAny = cats.some(function (c) { return recipeCats.indexOf(c) !== -1; });
      if (!hitsAny) return false;
    }

    if (ings.length) {
      var recipeIngs = (recipe.ingredients_key || []).map(normalizeText);
      var hasAll = ings.every(function (i) { return recipeIngs.indexOf(i) !== -1; });
      if (!hasAll) return false;
    }

    return true;
  });
}

/* -----------------------------------------------------------------------
   Sorting.

   The real blog repeats both dates (7 posts share 2010-05-02) and titles
   ("chicken porridge" and "low heat prime rib" each appear twice), so a
   comparator that returns 0 on a tie would leave the order at the mercy of
   the input sequence. Every comparator below therefore ends in a tie-break
   on `id`, which is unique per post, giving a total order.

   Comparators are written ASCENDING only. The descending modes negate the
   whole comparator (tie-break included), which makes "Newest" the exact
   mirror of "Oldest" and "Z–A" the exact mirror of "A–Z".
   ----------------------------------------------------------------------- */

/** Final tie-break: the post slug, unique per recipe. */
function compareByIdAsc(a, b) {
  var x = normalizeText(a && a.id);
  var y = normalizeText(b && b.id);
  if (x < y) return -1;
  if (x > y) return 1;
  return 0;
}

function compareByTitleAsc(a, b) {
  var x = normalizeText(a && a.title);
  var y = normalizeText(b && b.title);
  if (x < y) return -1;
  if (x > y) return 1;
  return compareByIdAsc(a, b);
}

/** Ascending by date; undated recipes sort after dated ones, then title, then id. */
function compareByDateAsc(a, b) {
  var da = dateValue(a && a.date);
  var db = dateValue(b && b.date);
  if (da !== db) {
    if (da === null) return 1;
    if (db === null) return -1;
    return da < db ? -1 : 1;
  }
  return compareByTitleAsc(a, b);
}

/** Non-mutating sort. Descending modes are exact reversals of ascending ones. */
function sortRecipes(list, mode) {
  var arr = (Array.isArray(list) ? list : []).slice();
  var m = SORT_MODES.indexOf(String(mode)) === -1 ? DEFAULT_SORT : String(mode);
  var compare = (m === 'az' || m === 'za') ? compareByTitleAsc : compareByDateAsc;
  var ascending = (m === 'az' || m === 'oldest');

  arr.sort(ascending ? compare : function (a, b) { return -compare(a, b); });
  return arr;
}

/**
 * Count distinct values of an array field across recipes.
 * Returns [{ name, key, count }] sorted by count desc, then name asc.
 * A value repeated inside one recipe is only counted once.
 */
function countFacet(recipes, field) {
  var list = Array.isArray(recipes) ? recipes : [];
  var order = [];
  var byKey = {};

  list.forEach(function (recipe) {
    var values = (recipe && recipe[field]) || [];
    var seen = {};
    values.forEach(function (raw) {
      var key = normalizeText(raw);
      if (!key || seen[key]) return;
      seen[key] = true;
      if (!byKey[key]) {
        byKey[key] = { name: String(raw).trim(), key: key, count: 0 };
        order.push(byKey[key]);
      }
      byKey[key].count += 1;
    });
  });

  return order.sort(function (a, b) {
    if (b.count !== a.count) return b.count - a.count;
    if (a.key < b.key) return -1;
    if (a.key > b.key) return 1;
    return 0;
  });
}

function deriveCategories(recipes) { return countFacet(recipes, 'categories'); }

/**
 * Chip order for the category row.
 *
 * Facets arrive sorted by size. Any facet named as a child in `groups`
 * ({ "Asian": ["Chinese", "Vietnamese", ...] }) is lifted out of that flat
 * order and re-inserted directly after its parent, so the sub-cuisines read as
 * belonging to Asian instead of being scattered by count. Inside the cluster
 * children keep the order they arrived in — biggest first, the same rule as the
 * rest of the row — so `groups` is a membership list, not a display order.
 * Children keep their own live counts; a child whose parent is missing keeps
 * its natural position.
 * Returns new objects carrying `parent` (null for top-level chips).
 */
function orderCategoryFacets(facets, groups) {
  var list = Array.isArray(facets) ? facets.slice() : [];
  var map = (groups && typeof groups === 'object') ? groups : {};

  var parentOf = {};
  Object.keys(map).forEach(function (parent) {
    var pk = normalizeText(parent);
    var kids = Array.isArray(map[parent]) ? map[parent] : [];
    kids.forEach(function (child) {
      var ck = normalizeText(child);
      if (pk && ck && ck !== pk) parentOf[ck] = pk;
    });
  });

  var present = {};
  list.forEach(function (f) { present[f.key] = true; });

  var kidsOf = {};
  var tops = [];
  list.forEach(function (f) {
    var pk = parentOf[f.key];
    if (pk && present[pk]) {
      if (!kidsOf[pk]) kidsOf[pk] = [];
      kidsOf[pk].push(f);
    } else {
      tops.push(f);
    }
  });

  var out = [];
  tops.forEach(function (f) {
    out.push({ name: f.name, key: f.key, count: f.count, parent: null });
    (kidsOf[f.key] || []).forEach(function (c) {
      out.push({ name: c.name, key: c.key, count: c.count, parent: f.key });
    });
  });
  return out;
}
function deriveIngredients(recipes) { return countFacet(recipes, 'ingredients_key'); }

/**
 * Image source resolution, in priority order:
 *   photos[0]  ->  suggested_photo.file (badge + credit)  ->  placeholder
 */
function choosePhoto(recipe) {
  var r = recipe || {};
  var photos = (Array.isArray(r.photos) ? r.photos : []).filter(function (p) {
    return typeof p === 'string' && p.trim();
  });

  if (photos.length) {
    return { kind: 'photo', src: toRelativeUrl(photos[0]), credit: '', license: '', sourceUrl: '' };
  }

  var s = r.suggested_photo;
  if (s && typeof s === 'object' && typeof s.file === 'string' && s.file.trim()) {
    return {
      kind: 'suggested',
      src: toRelativeUrl(s.file),
      credit: String(s.credit || '').trim(),
      license: String(s.license || '').trim(),
      sourceUrl: String(s.source_url || '').trim()
    };
  }

  return { kind: 'placeholder', src: '', credit: '', license: '', sourceUrl: '' };
}

/**
 * Front-page photo grid. Square thumbnails are made at build time by
 * make-thumbs.py as images/thumbs/<id>.jpg; a tile falls back to the full
 * image if its thumb is missing.
 */
function thumbPath(recipe) {
  var id = (recipe && typeof recipe.id === 'string') ? recipe.id.trim() : '';
  return id ? 'images/thumbs/' + id + '.jpg' : '';
}

/**
 * Display-size copies made by make-thumbs.py: 'card' = images/cards/<id>.jpg (4:3),
 * 'modal' = images/large/<id>.jpg (16:9). The original stays the fallback.
 */
function displayPath(recipe, variant) {
  var id = (recipe && typeof recipe.id === 'string') ? recipe.id.trim() : '';
  if (!id) return '';
  if (variant === 'card') return 'images/cards/' + id + '.jpg';
  if (variant === 'modal') return 'images/large/' + id + '.jpg';
  return '';
}

/**
 * "To try" = recipes she wants to try (manual entries with "to_try": true).
 * They live in their own section and never mix into her own recipe lists,
 * counts, filters, photo grid or the archive.
 */
function isToTry(recipe) {
  return !!(recipe && typeof recipe === 'object' && recipe.to_try === true);
}

/** { own: [...her recipes, input order], toTry: [...newest first] } */
function splitToTry(recipes) {
  var own = [];
  var toTry = [];
  (Array.isArray(recipes) ? recipes : []).forEach(function (r) {
    if (!r || typeof r !== 'object') return;
    (isToTry(r) ? toTry : own).push(r);
  });
  return { own: own, toTry: sortRecipes(toTry, 'newest') };
}

/** Where a recipe with no web page comes from ("Cookbook photo, p. 127"), or ''. */
function fromLine(recipe) {
  return (recipe && typeof recipe.from === 'string') ? recipe.from.trim() : '';
}

/** Every recipe with a picture (own or suggested), newest first. To-try recipes excluded. */
function photoGridRecipes(recipes) {
  var list = (Array.isArray(recipes) ? recipes : []).filter(function (r) {
    return r && typeof r === 'object' && !isToTry(r) && thumbPath(r) && choosePhoto(r).kind !== 'placeholder';
  });
  return sortRecipes(list, 'newest');
}

/**
 * Alt text for a recipe image. Prefixed rather than bare, because some real
 * post titles are a single short word ("bao") and a bare title does not read
 * as a description on its own.
 */
function photoAltText(recipe) {
  var title = String((recipe && recipe.title) || '').trim();
  return title ? 'Photo of ' + title : 'Recipe photo';
}

/** "Suggested photo: Name / Source (CC BY 2.0)" pieces, or null. */
function suggestedCreditParts(photo) {
  if (!photo || photo.kind !== 'suggested') return null;
  if (!photo.credit && !photo.license) return null;
  return {
    label: 'Suggested photo: ',
    credit: photo.credit || 'Unknown',
    license: photo.license ? ' (' + photo.license + ')' : '',
    sourceUrl: photo.sourceUrl || ''
  };
}

/**
 * Credit for a recipe added from another site (recipe.source), or null for
 * her own blog posts. { label, text: "Author / Site", url }.
 */
function sourceCreditParts(recipe) {
  var s = recipe && recipe.source;
  if (!s || typeof s !== 'object') return null;
  var name = String(s.name || '').trim();
  if (!name) return null;
  var author = String(s.author || '').trim();
  var url = String(s.url || '').trim();
  return {
    label: 'Recipe: ',
    text: author ? author + ' / ' + name : name,
    url: /^https?:\/\//i.test(url) ? url : ''
  };
}

/** Button text: her blog posts are "posts", recipes from elsewhere are not. */
function originalLinkLabel(recipe) {
  return sourceCreditParts(recipe) ? 'View original recipe →' : 'View original post →';
}

/** Short facts shown under the title ("Makes 16", "Prep 30 min"). */
function recipeDetails(recipe) {
  var d = recipe && recipe.details;
  return (Array.isArray(d) ? d : [])
    .map(function (x) { return String(x === null || x === undefined ? '' : x).trim(); })
    .filter(Boolean);
}

/**
 * recipe.notes -> [{ kind: 'label' | 'text', text }]. A bare "Note 1" line
 * is a label for the paragraphs under it; everything else is a paragraph.
 */
var NOTE_LABEL_RE = /^note\s*\d*\s*:?$/i;
function noteBlocks(notes) {
  return (Array.isArray(notes) ? notes : [])
    .map(function (x) { return String(x === null || x === undefined ? '' : x).trim(); })
    .filter(Boolean)
    .map(function (t) {
      return { kind: NOTE_LABEL_RE.test(t) ? 'label' : 'text', text: t.replace(/:$/, '') };
    });
}

function hashString(str) {
  var s = String(str === null || str === undefined ? '' : str);
  var h = 5381;
  for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

var EMOJI_RULES = [
  [/dessert|cake|cookie|shortbread|brownie|\bpie\b|tart|sweet|pudding|ice cream|custard/, '🍰'],
  [/bread|baking|dough|focaccia|sourdough|\bbun\b|popover|biscuit|scone/, '🍞'],
  [/chicken|poultry|turkey|\bwing/, '🍗'],
  [/beef|steak|burger|brisket|\blamb\b/, '🥩'],
  [/pork|bacon|\bham\b|sausage/, '🥓'],
  [/fish|salmon|tuna|seafood|shrimp|prawn|clam|crab|oyster|scallop/, '🐟'],
  [/pasta|noodle|spaghetti|ramen|linguine|lasagna/, '🍝'],
  [/sushi/, '🍣'],
  [/rice|risotto|pilaf|congee/, '🍚'],
  [/soup|stew|chowder|broth|chili|curry/, '🍲'],
  [/salad|greens|slaw/, '🥗'],
  [/egg|omelet|frittata|breakfast|pancake|waffle/, '🍳'],
  [/taco|burrito|quesadilla|salsa|mexican/, '🌮'],
  [/pizza/, '🍕'],
  [/eggplant|aubergine/, '🍆'],
  [/potato|fries/, '🥔'],
  [/\bdip\b|hummus|mezze|appetizer|snack|sauce/, '🥣'],
  [/drink|cocktail|smoothie|juice|\btea\b|coffee/, '🍹'],
  [/vegetarian|vegan|vegetable|salad|side/, '🥕']
];
var EMOJI_POOL = ['🍲', '🥘', '🍛', '🥙', '🍅', '🌿'];
var PLACEHOLDER_TONES = 5;

/**
 * Deterministic, tasteful stand-in for a missing photo: a warm CSS gradient
 * tone + a food emoji picked from the recipe's own words (never a broken
 * image icon).
 */
function placeholderFor(recipe) {
  var r = recipe || {};
  var hay = normalizeText([r.title || ''].concat(r.categories || [], r.ingredients_key || []).join(' '));
  var emoji = '';
  for (var i = 0; i < EMOJI_RULES.length; i++) {
    if (EMOJI_RULES[i][0].test(hay)) { emoji = EMOJI_RULES[i][1]; break; }
  }
  var seed = hashString(r.id || r.title || hay);
  if (!emoji) emoji = EMOJI_POOL[seed % EMOJI_POOL.length];
  var title = String(r.title || '').trim();
  return {
    emoji: emoji,
    initial: title ? title.charAt(0).toUpperCase() : '?',
    tone: seed % PLACEHOLDER_TONES
  };
}

/** "2 cups flour · 1 tsp salt · 4 eggs +6 more" */
function ingredientPreview(recipe, limit) {
  var r = recipe || {};
  var max = limit || 3;
  var source = (r.ingredients_display && r.ingredients_display.length)
    ? r.ingredients_display
    : (r.ingredients_key || []);
  var items = source.filter(function (x) { return typeof x === 'string' && x.trim(); });
  if (!items.length) return '';
  var head = items.slice(0, max).map(function (x) { return x.trim(); }).join(' · ');
  var rest = items.length - max;
  return rest > 0 ? head + ' · +' + rest + ' more' : head;
}

function createState() {
  return { query: '', categories: [], ingredients: [], sort: DEFAULT_SORT, ingredientQuery: '' };
}

function hasActiveFilters(state) {
  var st = state || {};
  return Boolean(
    normalizeText(st.query) ||
    (st.categories || []).length ||
    (st.ingredients || []).length ||
    (st.sort && st.sort !== DEFAULT_SORT)
  );
}

/** Toggle membership in an array without mutating it. */
function toggleValue(list, value) {
  var arr = (list || []).slice();
  var idx = arr.map(normalizeText).indexOf(normalizeText(value));
  if (idx === -1) arr.push(value);
  else arr.splice(idx, 1);
  return arr;
}

/* =============================================================================
   2. NODE EXPORTS — pure logic is testable with `node site.test.js`.
   ========================================================================== */

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SORT_MODES: SORT_MODES,
    DEFAULT_SORT: DEFAULT_SORT,
    normalizeText: normalizeText,
    foldText: foldText,
    toRelativeUrl: toRelativeUrl,
    dateValue: dateValue,
    formatDate: formatDate,
    recipeSearchText: recipeSearchText,
    matchesQuery: matchesQuery,
    filterRecipes: filterRecipes,
    sortRecipes: sortRecipes,
    countFacet: countFacet,
    deriveCategories: deriveCategories,
    orderCategoryFacets: orderCategoryFacets,
    deriveIngredients: deriveIngredients,
    choosePhoto: choosePhoto,
    thumbPath: thumbPath,
    displayPath: displayPath,
    photoGridRecipes: photoGridRecipes,
    isToTry: isToTry,
    splitToTry: splitToTry,
    fromLine: fromLine,
    photoAltText: photoAltText,
    compareByIdAsc: compareByIdAsc,
    compareByTitleAsc: compareByTitleAsc,
    compareByDateAsc: compareByDateAsc,
    suggestedCreditParts: suggestedCreditParts,
    sourceCreditParts: sourceCreditParts,
    originalLinkLabel: originalLinkLabel,
    recipeDetails: recipeDetails,
    noteBlocks: noteBlocks,
    placeholderFor: placeholderFor,
    hashString: hashString,
    ingredientPreview: ingredientPreview,
    createState: createState,
    hasActiveFilters: hasActiveFilters,
    toggleValue: toggleValue
  };
}

/* =============================================================================
   3. BROWSER UI — everything below only runs when a DOM exists.
   ========================================================================== */

if (typeof document !== 'undefined') (function () {

  var MAX_INGREDIENT_OPTIONS = 240;   // keeps the panel usable with 100s of keys
  var MAX_CARD_BADGES = 4;   // Asian recipes carry umbrella + sub-cuisine

  var state = createState();
  var allRecipes = [];
  var toTryRecipes = [];     // "To try" section, kept out of every list above
  var categoryGroups = {};   // { "Asian": ["Chinese", ...] } from the data file
  var visibleRecipes = [];
  var lastFocused = null;
  var renderQueued = false;

  var dom = {};

  /* ---------- tiny DOM helper (textContent only — never innerHTML) -------- */

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === null || value === undefined || value === false) return;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key.indexOf('on') === 0 && typeof value === 'function') {
          node.addEventListener(key.slice(2), value);
        } else if (value === true) node.setAttribute(key, '');
        else node.setAttribute(key, value);
      });
    }
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  /* ---------------------------- media / photos --------------------------- */

  function buildPlaceholder(recipe) {
    var p = placeholderFor(recipe);
    return el('div', { class: 'placeholder tone-' + p.tone, 'aria-hidden': 'true' }, [
      el('span', { class: 'placeholder-initial', text: p.initial }),
      el('span', { class: 'placeholder-emoji', text: p.emoji })
    ]);
  }

  function buildMedia(recipe, variant) {
    var photo = choosePhoto(recipe);
    var wrap = el('div', { class: 'media media--' + variant + ' media--' + photo.kind });

    if (photo.kind === 'placeholder') {
      wrap.appendChild(buildPlaceholder(recipe));
      return wrap;
    }

    var sized = displayPath(recipe, variant);
    var img = el('img', {
      class: 'media-img',
      src: sized || photo.src,
      alt: photoAltText(recipe),
      loading: variant === 'card' ? 'lazy' : 'eager',
      decoding: 'async'
    });

    // Missing small copy -> the original; that broken too -> the generated placeholder.
    img.addEventListener('error', function onError() {
      if (sized && img.getAttribute('src') !== photo.src) { img.setAttribute('src', photo.src); return; }
      img.removeEventListener('error', onError);
      clear(wrap);
      wrap.className = 'media media--' + variant + ' media--placeholder';
      wrap.appendChild(buildPlaceholder(recipe));
    });

    wrap.appendChild(img);
    if (photo.kind === 'suggested') {
      wrap.appendChild(el('span', { class: 'media-badge', text: 'suggested photo' }));
    }
    return wrap;
  }

  /* ------------------------- front-page photo grid ----------------------- */

  function buildPhotoTile(recipe) {
    var title = recipe.title || 'Untitled recipe';
    var full = choosePhoto(recipe).src;
    var tile = el('button', {
      class: 'pg-tile',
      type: 'button',
      title: title,
      'aria-label': 'Open recipe: ' + title
    });
    var img = el('img', {
      class: 'pg-img',
      src: thumbPath(recipe),
      alt: '',
      loading: 'lazy',
      decoding: 'async'
    });
    // Missing thumb -> the full photo; that missing too -> placeholder art.
    img.addEventListener('error', function onError() {
      if (full && img.getAttribute('src') !== full) { img.setAttribute('src', full); return; }
      img.removeEventListener('error', onError);
      if (img.parentNode === tile) tile.replaceChild(buildPlaceholder(recipe), img);
    });
    tile.appendChild(img);
    tile.appendChild(el('span', { class: 'pg-cap', 'aria-hidden': 'true', text: title }));
    tile.addEventListener('click', function () { openModal(recipe, tile); });
    return tile;
  }

  function renderToTry() {
    if (!dom.toTry || !dom.toTryGrid) return;
    clear(dom.toTryGrid);
    // Same square photo tiles as the front-page grid; a tap opens the recipe.
    toTryRecipes.forEach(function (r) { dom.toTryGrid.appendChild(buildPhotoTile(r)); });
    dom.toTry.hidden = toTryRecipes.length === 0;
    if (dom.toTryLink) dom.toTryLink.hidden = toTryRecipes.length === 0;
  }

  function renderPhotoGrid() {
    if (!dom.photoGrid) return;
    clear(dom.photoGrid);
    var list = photoGridRecipes(allRecipes);
    list.forEach(function (r) { dom.photoGrid.appendChild(buildPhotoTile(r)); });
    dom.photoGrid.hidden = list.length === 0;
  }

  /* -------------------------------- cards -------------------------------- */

  function buildCard(recipe) {
    var card = el('article', { class: 'card' });
    card.appendChild(buildMedia(recipe, 'card'));

    var body = el('div', { class: 'card-body' });

    var cats = (recipe.categories || []).filter(Boolean).slice(0, MAX_CARD_BADGES);
    if (cats.length) {
      var badges = el('div', { class: 'badges' });
      cats.forEach(function (c) { badges.appendChild(el('span', { class: 'badge', text: c })); });
      body.appendChild(badges);
    }

    body.appendChild(el('h3', { class: 'card-title', text: recipe.title || 'Untitled recipe' }));

    var preview = ingredientPreview(recipe, 3);
    if (preview) body.appendChild(el('p', { class: 'card-ings', text: preview }));

    var foot = el('div', { class: 'card-foot' });
    foot.appendChild(el('time', {
      class: 'card-date',
      datetime: recipe.date || null,
      text: formatDate(recipe.date) || 'Undated'
    }));
    var count = (recipe.ingredients_display || recipe.ingredients_key || []).length;
    if (count) {
      foot.appendChild(el('span', {
        class: 'card-count',
        text: count + (count === 1 ? ' ingredient' : ' ingredients')
      }));
    }
    body.appendChild(foot);
    card.appendChild(body);

    // Real <button> stretched over the card keeps the markup valid and the
    // whole card clickable + keyboard reachable.
    var opener = el('button', {
      class: 'card-open',
      type: 'button',
      'aria-label': 'Open recipe: ' + (recipe.title || 'Untitled recipe')
    });
    opener.addEventListener('click', function () { openModal(recipe, opener); });
    card.appendChild(opener);

    return card;
  }

  function buildSkeletons(n) {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < n; i++) {
      frag.appendChild(el('div', { class: 'skeleton' }, [
        el('div', { class: 'skeleton-media' }),
        el('div', { class: 'skeleton-line skeleton-line--sm' }),
        el('div', { class: 'skeleton-line' }),
        el('div', { class: 'skeleton-line skeleton-line--sm' })
      ]));
    }
    return frag;
  }

  /* -------------------------------- modal -------------------------------- */

  // `trigger` is the card button, so focus returns to the exact card on close
  // even in browsers that do not focus a <button> on click (Safari).
  function openModal(recipe, trigger) {
    lastFocused = trigger || document.activeElement;
    clear(dom.modalBody);

    var photo = choosePhoto(recipe);
    dom.modalBody.appendChild(buildMedia(recipe, 'modal'));

    var content = el('div', { class: 'modal-content' });

    var cats = (recipe.categories || []).filter(Boolean);
    if (cats.length) {
      var badges = el('div', { class: 'badges' });
      cats.forEach(function (c) { badges.appendChild(el('span', { class: 'badge', text: c })); });
      content.appendChild(badges);
    }

    content.appendChild(el('h2', {
      class: 'modal-title',
      id: 'modal-title',
      text: recipe.title || 'Untitled recipe'
    }));

    var meta = el('div', { class: 'modal-meta' });
    var when = formatDate(recipe.date);
    if (when) meta.appendChild(el('time', { class: 'modal-date', datetime: recipe.date, text: when }));
    var ingCount = (recipe.ingredients_display || recipe.ingredients_key || []).length;
    if (ingCount) meta.appendChild(el('span', { text: ingCount + (ingCount === 1 ? ' ingredient' : ' ingredients') }));
    var stepCount = (recipe.instructions || []).length;
    if (stepCount) meta.appendChild(el('span', { text: stepCount + (stepCount === 1 ? ' step' : ' steps') }));
    if (meta.childNodes.length) content.appendChild(meta);

    var details = recipeDetails(recipe);
    if (details.length) {
      content.appendChild(el('div', { class: 'modal-meta modal-details' },
        details.map(function (d) { return el('span', { text: d }); })));
    }

    var from = fromLine(recipe);
    if (from) {
      content.appendChild(el('p', { class: 'modal-credit modal-from' },
        [el('span', { text: 'From: ' }), el('span', { text: from })]));
    }

    var source = sourceCreditParts(recipe);
    if (source) {
      var sourceLine = el('p', { class: 'modal-credit modal-source' }, [el('span', { text: source.label })]);
      sourceLine.appendChild(source.url
        ? el('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer', text: source.text })
        : el('span', { text: source.text }));
      content.appendChild(sourceLine);
    }

    var credit = suggestedCreditParts(photo);
    if (credit) {
      var creditLine = el('p', { class: 'modal-credit' }, [el('span', { text: credit.label })]);
      if (credit.sourceUrl) {
        creditLine.appendChild(el('a', {
          href: credit.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: credit.credit
        }));
      } else {
        creditLine.appendChild(el('span', { text: credit.credit }));
      }
      if (credit.license) creditLine.appendChild(el('span', { text: credit.license }));
      content.appendChild(creditLine);
    }

    var ingredients = (recipe.ingredients_display && recipe.ingredients_display.length)
      ? recipe.ingredients_display
      : (recipe.ingredients_key || []);
    if (ingredients.length) {
      var ul = el('ul', { class: 'ing-list' });
      ingredients.forEach(function (line) { ul.appendChild(el('li', { text: String(line) })); });
      content.appendChild(el('section', { class: 'modal-section' }, [
        el('h3', { class: 'modal-h3', text: 'Ingredients' }), ul
      ]));
    }

    var steps = (recipe.instructions || []).filter(function (s) { return String(s || '').trim(); });
    if (steps.length) {
      var ol = el('ol', { class: 'step-list' });
      steps.forEach(function (line) { ol.appendChild(el('li', { text: String(line) })); });
      content.appendChild(el('section', { class: 'modal-section' }, [
        el('h3', { class: 'modal-h3', text: 'Instructions' }), ol
      ]));
    }

    var notes = noteBlocks(recipe.notes);
    if (notes.length) {
      content.appendChild(el('section', { class: 'modal-section modal-notes' },
        [el('h3', { class: 'modal-h3', text: 'Notes' })].concat(notes.map(function (n) {
          return el('p', { class: n.kind === 'label' ? 'note-label' : 'note-text', text: n.text });
        }))));
    }

    if (recipe.url) {
      content.appendChild(el('a', {
        class: 'btn btn--primary modal-original',
        href: recipe.url,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: originalLinkLabel(recipe)
      }));
    }

    dom.modalBody.appendChild(content);

    dom.modal.hidden = false;
    document.body.classList.add('is-locked');
    dom.modalClose.focus();
  }

  function closeModal() {
    if (dom.modal.hidden) return;
    dom.modal.hidden = true;
    document.body.classList.remove('is-locked');
    clear(dom.modalBody);
    clearHash();
    if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
    lastFocused = null;
  }

  /* ------------------------- deep links (#recipe-id) --------------------- */

  /**
   * archive.html links to "index.html#<recipe-id>". On load, and on every
   * hashchange, the id is looked up in the FULL recipe list (filters are
   * irrelevant to a direct link) and its modal is opened.
   *
   * An empty, unknown or malformed hash is ignored in silence: no error, no
   * blank modal — a stale bookmark should still land on a working gallery.
   */
  function recipeIdFromHash() {
    if (typeof location === 'undefined' || !location) return '';
    var raw = String(location.hash || '').replace(/^#/, '');
    if (!raw) return '';
    try { return decodeURIComponent(raw); } catch (err) { return raw; }
  }

  function findRecipeById(id) {
    var key = normalizeText(id);
    if (!key) return null;
    var pools = [allRecipes, toTryRecipes];
    for (var p = 0; p < pools.length; p++) {
      for (var i = 0; i < pools[p].length; i++) {
        if (normalizeText(pools[p][i].id) === key) return pools[p][i];
      }
    }
    return null;
  }

  function openFromHash() {
    var recipe = findRecipeById(recipeIdFromHash());
    if (!recipe) return;                       // silence is the whole point
    // Re-pointing an already-open modal keeps the original opener, so Esc
    // still returns focus where the visitor came from.
    openModal(recipe, dom.modal.hidden ? null : lastFocused);
  }

  /**
   * Closing really means closed: drop "#id" from the address bar so a refresh
   * does not reopen it and the same link can be followed again. replaceState
   * adds no history entry and fires no hashchange; the assignment is the
   * fallback for browsers without the History API.
   */
  function clearHash() {
    if (typeof location === 'undefined' || !location || !location.hash) return;
    var base = (typeof location.pathname === 'string' ? location.pathname : '') +
               (typeof location.search === 'string' ? location.search : '');
    var hist = (typeof history !== 'undefined') ? history : null;
    if (base && hist && typeof hist.replaceState === 'function') {
      hist.replaceState(null, '', base);
      return;
    }
    location.hash = '';
  }

  function trapTab(event) {
    if (event.key !== 'Tab' || dom.modal.hidden) return;
    var focusables = dom.dialog.querySelectorAll(
      'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    if (!focusables.length) return;
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ------------------------------- controls ------------------------------ */

  function chip(label, count, isActive, onClick, extraClass) {
    var btn = el('button', {
      class: 'chip' + (isActive ? ' is-active' : '') + (extraClass ? ' ' + extraClass : ''),
      type: 'button',
      'aria-pressed': isActive ? 'true' : 'false',
      onclick: onClick
    }, [el('span', { class: 'chip-label', text: label })]);
    if (count !== null && count !== undefined) {
      btn.appendChild(el('span', { class: 'chip-count', text: String(count) }));
    }
    return btn;
  }

  /** Keep selected values visible even when the current facet count is 0. */
  function withSelected(facets, selected) {
    var out = facets.slice();
    var present = {};
    out.forEach(function (f) { present[f.key] = true; });
    (selected || []).forEach(function (value) {
      var key = normalizeText(value);
      if (key && !present[key]) {
        present[key] = true;
        out.push({ name: value, key: key, count: 0 });
      }
    });
    return out;
  }

  function renderCategories() {
    // Facet counts respect the other dimensions, so they stay live.
    var base = filterRecipes(allRecipes, {
      query: state.query, categories: [], ingredients: state.ingredients
    });
    var facets = orderCategoryFacets(
      withSelected(deriveCategories(base), state.categories), categoryGroups);

    clear(dom.categoryChips);
    dom.categoryChips.appendChild(chip('All', allRecipes.length, state.categories.length === 0, function () {
      state.categories = [];
      scheduleRender();
    }, 'chip--all'));

    function categoryChip(facet) {
      var active = state.categories.map(normalizeText).indexOf(facet.key) !== -1;
      return chip(facet.name, facet.count, active, function () {
        state.categories = toggleValue(state.categories, facet.name);
        scheduleRender();
      }, facet.parent ? 'chip--sub' : '');
    }

    // A parent with children is drawn inside one bordered cluster, so the
    // sub-cuisines visibly belong to it and wrap together on a narrow screen.
    var i = 0;
    while (i < facets.length) {
      var facet = facets[i];
      var kids = [];
      var j = i + 1;
      while (j < facets.length && facets[j].parent === facet.key) { kids.push(facets[j]); j += 1; }

      if (kids.length) {
        var group = el('span', { class: 'chip-group', role: 'group',
                                 'aria-label': facet.name + ' and its cuisines' });
        group.appendChild(categoryChip(facet));
        kids.forEach(function (kid) { group.appendChild(categoryChip(kid)); });
        dom.categoryChips.appendChild(group);
      } else {
        dom.categoryChips.appendChild(categoryChip(facet));
      }
      i = j;
    }
  }

  function renderIngredientPanel() {
    var base = filterRecipes(allRecipes, {
      query: state.query, categories: state.categories, ingredients: state.ingredients
    });
    var facets = withSelected(deriveIngredients(base), state.ingredients);

    var needle = normalizeText(state.ingredientQuery);
    var matches = needle
      ? facets.filter(function (f) { return f.key.indexOf(needle) !== -1; })
      : facets;

    clear(dom.ingredientList);
    matches.slice(0, MAX_INGREDIENT_OPTIONS).forEach(function (facet) {
      var active = state.ingredients.map(normalizeText).indexOf(facet.key) !== -1;
      dom.ingredientList.appendChild(chip(facet.name, facet.count, active, function () {
        state.ingredients = toggleValue(state.ingredients, facet.name);
        scheduleRender();
      }, 'chip--sm'));
    });

    if (!matches.length) {
      dom.ingredientList.appendChild(el('p', { class: 'panel-empty', text: 'No ingredients match "' + state.ingredientQuery + '".' }));
    }

    if (matches.length > MAX_INGREDIENT_OPTIONS) {
      dom.ingredientHint.hidden = false;
      dom.ingredientHint.textContent =
        'Showing the first ' + MAX_INGREDIENT_OPTIONS + ' of ' + matches.length +
        ' ingredients — type above to narrow it down.';
    } else {
      dom.ingredientHint.hidden = true;
      dom.ingredientHint.textContent = '';
    }

    // Selected ingredients live outside the panel so they stay visible.
    clear(dom.ingredientSelected);
    state.ingredients.forEach(function (name) {
      dom.ingredientSelected.appendChild(el('button', {
        class: 'tag',
        type: 'button',
        'aria-label': 'Remove ingredient filter: ' + name,
        onclick: function () {
          state.ingredients = toggleValue(state.ingredients, name);
          scheduleRender();
        }
      }, [
        el('span', { text: name }),
        el('span', { class: 'tag-x', text: '×', 'aria-hidden': 'true' })
      ]));
    });
    dom.ingredientSelected.hidden = state.ingredients.length === 0;

    var n = state.ingredients.length;
    dom.ingredientCount.textContent = n ? String(n) : '';
    dom.ingredientCount.hidden = n === 0;
  }

  function toggleIngredientPanel(open) {
    var next = typeof open === 'boolean' ? open : dom.ingredientPanel.hidden;
    dom.ingredientPanel.hidden = !next;
    dom.ingredientToggle.setAttribute('aria-expanded', next ? 'true' : 'false');
    if (next) dom.ingredientSearch.focus();
  }

  /* -------------------------------- render ------------------------------- */

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    (window.requestAnimationFrame || function (fn) { setTimeout(fn, 16); })(function () {
      renderQueued = false;
      render();
    });
  }

  function render() {
    renderCategories();
    renderIngredientPanel();

    visibleRecipes = sortRecipes(filterRecipes(allRecipes, state), state.sort);

    var total = allRecipes.length;
    var shown = visibleRecipes.length;
    dom.resultCount.textContent =
      'Showing ' + shown + ' of ' + total + (total === 1 ? ' recipe' : ' recipes');

    dom.clearFilters.hidden = !hasActiveFilters(state);

    clear(dom.grid);
    if (shown) {
      var frag = document.createDocumentFragment();
      visibleRecipes.forEach(function (recipe) { frag.appendChild(buildCard(recipe)); });
      dom.grid.appendChild(frag);
      dom.grid.hidden = false;
      dom.emptyState.hidden = true;
    } else {
      dom.grid.hidden = true;
      dom.emptyState.hidden = false;
    }
  }

  function clearAllFilters() {
    var sort = dom.sortSelect;
    state = createState();
    dom.searchInput.value = '';
    dom.ingredientSearch.value = '';
    if (sort) sort.value = DEFAULT_SORT;
    scheduleRender();
    dom.searchInput.focus();
  }

  /* -------------------------------- data --------------------------------- */

  function showError(message) {
    dom.grid.hidden = true;
    dom.emptyState.hidden = true;
    dom.errorState.hidden = false;
    dom.errorMessage.textContent = message;
  }

  /**
   * The copy of the data embedded by recipes-data.js (loaded just before this
   * file). Returns null when that script is absent or malformed.
   */
  function embeddedData() {
    var root = (typeof window !== 'undefined') ? window : null;
    var data = root ? root.__CATCOOKS_DATA__ : null;
    if (data && typeof data === 'object' && Array.isArray(data.recipes)) return data;
    return null;
  }

  /** True when the page was opened straight off disk (double-clicked). */
  function isFileProtocol() {
    return (typeof location !== 'undefined') && location && location.protocol === 'file:';
  }

  /** Hand a parsed {generated, recipes} payload to the UI and draw it. */
  function applyData(data) {
    var recipes = (data && Array.isArray(data.recipes)) ? data.recipes : [];
    var split = splitToTry(recipes);
    allRecipes = split.own;
    toTryRecipes = split.toTry;
    categoryGroups = (data && data.category_groups && typeof data.category_groups === 'object')
      ? data.category_groups : {};
    dom.errorState.hidden = true;
    if (data && data.generated) {
      dom.updated.textContent = 'Updated ' + (formatDate(data.generated) || data.generated);
      dom.updated.hidden = false;
    }
    clear(dom.grid);
    renderPhotoGrid();
    renderToTry();
    render();
    openFromHash();          // honour "index.html#<id>" from archive.html
  }

  /**
   * Dual-mode load, one codebase:
   *   file://  -> use the embedded copy. Browsers treat a fetch() of a local
   *               .json file as cross-origin and block it, so we never try.
   *   http(s):// -> fetch recipes.json (relative path on purpose: the site is
   *               served from a random subpath), and fall back to the embedded
   *               copy if the request rejects or answers non-ok.
   * The error UI is reserved for the genuinely broken case: neither source.
   */
  function loadRecipes() {
    dom.grid.appendChild(buildSkeletons(6));

    // The embedded copy (recipes-data.js) is already loaded and is built from the same
    // recipes.json, so use it straight away: no second download before anything shows.
    var embedded = embeddedData();
    if (embedded) { applyData(embedded); return Promise.resolve(); }

    if (isFileProtocol() || typeof fetch !== 'function') {
      var offline = embeddedData();
      if (offline) { applyData(offline); return Promise.resolve(); }
      clear(dom.grid);
      showError('We could not load the recipe list (the recipe data file is missing). ' +
        'Make sure the whole folder was unzipped, then open index.html again.');
      return Promise.resolve();
    }

    return fetch('recipes.json', { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) {
        applyData(data);
      })
      .catch(function (err) {
        var fallback = embeddedData();
        if (fallback) { applyData(fallback); return; }
        clear(dom.grid);
        showError('We could not load the recipe list (' + err.message + '). Refresh the page to try again.');
      });
  }

  /* --------------------------------- init -------------------------------- */

  function init() {
    dom = {
      searchInput: document.getElementById('search-input'),
      categoryChips: document.getElementById('category-chips'),
      ingredientToggle: document.getElementById('ingredient-toggle'),
      ingredientCount: document.getElementById('ingredient-count'),
      ingredientPanel: document.getElementById('ingredient-panel'),
      ingredientSearch: document.getElementById('ingredient-search'),
      ingredientList: document.getElementById('ingredient-list'),
      ingredientHint: document.getElementById('ingredient-hint'),
      ingredientSelected: document.getElementById('ingredient-selected'),
      ingredientClear: document.getElementById('ingredient-clear'),
      sortSelect: document.getElementById('sort-select'),
      resultCount: document.getElementById('result-count'),
      clearFilters: document.getElementById('clear-filters'),
      grid: document.getElementById('grid'),
      photoGrid: document.getElementById('photo-grid'),
      toTry: document.getElementById('to-try'),
      toTryGrid: document.getElementById('to-try-grid'),
      toTryLink: document.getElementById('to-try-link'),
      emptyState: document.getElementById('empty-state'),
      emptyClear: document.getElementById('empty-clear'),
      errorState: document.getElementById('error-state'),
      errorMessage: document.getElementById('error-message'),
      updated: document.getElementById('updated'),
      modal: document.getElementById('modal'),
      dialog: document.getElementById('modal-dialog'),
      modalBody: document.getElementById('modal-body'),
      modalClose: document.getElementById('modal-close')
    };

    dom.searchInput.addEventListener('input', function (e) {
      state.query = e.target.value;
      scheduleRender();
    });

    dom.sortSelect.addEventListener('change', function (e) {
      state.sort = e.target.value;
      scheduleRender();
    });

    dom.ingredientToggle.addEventListener('click', function () { toggleIngredientPanel(); });

    dom.ingredientSearch.addEventListener('input', function (e) {
      state.ingredientQuery = e.target.value;
      scheduleRender();
    });

    dom.ingredientClear.addEventListener('click', function () {
      state.ingredients = [];
      state.ingredientQuery = '';
      dom.ingredientSearch.value = '';
      scheduleRender();
    });

    dom.clearFilters.addEventListener('click', clearAllFilters);
    dom.emptyClear.addEventListener('click', clearAllFilters);

    dom.modalClose.addEventListener('click', closeModal);
    dom.modal.addEventListener('mousedown', function (e) {
      if (e.target === dom.modal) closeModal();
    });
    dom.modal.addEventListener('keydown', trapTab);

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      if (!dom.modal.hidden) { closeModal(); return; }
      if (!dom.ingredientPanel.hidden) {
        toggleIngredientPanel(false);
        dom.ingredientToggle.focus();
      }
    });

    // Click outside the ingredient dropdown closes it.
    document.addEventListener('click', function (e) {
      if (dom.ingredientPanel.hidden) return;
      var box = document.getElementById('ingredient-field');
      if (box && !box.contains(e.target)) toggleIngredientPanel(false);
    });

    // Guarded: a hostless test shim may not implement window events.
    if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
      window.addEventListener('hashchange', openFromHash);
    }

    loadRecipes();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
