/* =============================================================================
   Cat Cooks — archive.js

   The archive is a plain list of every recipe title, one line after another,
   newest first. Nothing else: no dates on the page, no year or month headings,
   no categories, no photos. Dates still decide the ORDER — they are simply
   never shown, and no function in this file produces a date string.

   Same shape as app.js on purpose:
     1. pure logic   — no DOM, require()-able, unit tested by archive.test.js
     2. node exports
     3. browser UI   — only runs when a DOM exists

   Data loads dual-mode exactly like index.html:
     file://    -> the copy embedded by recipes-data.js (browsers block fetch()
                   of a local .json file as cross-origin)
     http(s):// -> fetch("recipes.json"), falling back to the embedded copy.

   Every URL here is RELATIVE (no leading "/") because the site is served from
   a random subpath, e.g. https://host/t/<token>/archive.html, and is also
   opened straight off disk.
   ========================================================================== */

'use strict';

/* =============================================================================
   1. PURE LOGIC — no DOM access below this banner until section 3.
   ========================================================================== */

/**
 * The rendering contract, in one greppable string: the page is a single flat
 * list of titles. Bumped whenever that contract changes, so a shipped copy can
 * be identified without diffing the whole file.
 */
var ARCHIVE_VIEW = 'flat-titles-v2';

/** Shown instead of an empty title so a line can never render blank. */
var UNTITLED = 'Untitled recipe';

/** Lowercase + collapse whitespace. Used for every comparison here. */
function normalizeText(value) {
  if (value === null || value === undefined) return '';
  return String(value).toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * "2010-05-02" -> 20100502, a plain sortable integer; null when the value is
 * unusable. Parsed by hand rather than with Date so a "2010-05-02" post can
 * never slide to 1 May in a timezone west of UTC. This is the only thing dates
 * are used for now — nothing here ever formats one for display.
 */
function dateValue(dateStr) {
  var s = String(dateStr === null || dateStr === undefined ? '' : dateStr).trim();
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  var month = Number(m[2]);
  var day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return Number(m[1]) * 10000 + month * 100 + day;
}

/**
 * Archive order: newest date first.
 *
 * The blog repeats dates hard — 7 posts share 2010-05-02 and 13 other dates
 * are doubled or tripled — so a comparator that returned 0 on a tie would let
 * the input sequence decide the order, and the page would reshuffle whenever
 * the data was rebuilt. Ties therefore fall through to title (A-Z) and then to
 * id, which is unique per post: a total order, identical on every run and for
 * any input permutation.
 *
 * Only the date is descending; the tie-breakers stay ascending so a run of
 * same-day posts reads alphabetically instead of backwards.
 */
function compareArchive(a, b) {
  var da = dateValue(a && a.date);
  var db = dateValue(b && b.date);
  if (da !== db) {
    if (da === null) return 1;          // undated sinks to the bottom
    if (db === null) return -1;
    return da > db ? -1 : 1;            // newest first
  }
  var ta = normalizeText(a && a.title);
  var tb = normalizeText(b && b.title);
  if (ta !== tb) return ta < tb ? -1 : 1;
  var ia = normalizeText(a && a.id);
  var ib = normalizeText(b && b.id);
  if (ia !== ib) return ia < ib ? -1 : 1;
  return 0;
}

/** Non-mutating newest-first sort. */
function sortArchive(list) {
  return (Array.isArray(list) ? list : []).slice().sort(compareArchive);
}

/**
 * archiveList(recipes) -> the exact array of recipes the page paints, in the
 * exact order it paints them: one flat run, newest first, junk dropped. The
 * whole page is this one call, which is why the rendered order cannot disagree
 * with anything. The input array and its recipe objects are never mutated.
 */
function archiveList(recipes) {
  return sortArchive((Array.isArray(recipes) ? recipes : []).filter(function (r) {
    return r && typeof r === 'object' && r.to_try !== true;   // "To try" recipes are not hers
  }));
}

/** The line at the top, always counted from the data: "84 recipes, newest first". */
function archiveCountLabel(recipes) {
  var n = archiveList(recipes).length;
  return n + (n === 1 ? ' recipe' : ' recipes') + ', newest first';
}

/** The whole visible content of a line: the recipe's title. */
function entryTitle(recipe) {
  var title = String((recipe && recipe.title) || '').trim();
  return title || UNTITLED;
}

/**
 * Deep link back into the gallery: "index.html#<id>". Relative on purpose, and
 * encoded so an id with a space or a "#" in it could never break the link.
 */
function recipeHref(recipe) {
  var id = String((recipe && recipe.id) || '').trim();
  return id ? 'index.html#' + encodeURIComponent(id) : 'index.html';
}

/* =============================================================================
   2. NODE EXPORTS — pure logic is testable with `node archive.test.js`.
   ========================================================================== */

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    ARCHIVE_VIEW: ARCHIVE_VIEW,
    UNTITLED: UNTITLED,
    normalizeText: normalizeText,
    dateValue: dateValue,
    compareArchive: compareArchive,
    sortArchive: sortArchive,
    archiveList: archiveList,
    archiveCountLabel: archiveCountLabel,
    entryTitle: entryTitle,
    recipeHref: recipeHref
  };
}

/* =============================================================================
   3. BROWSER UI — everything below only runs when a DOM exists.
   ========================================================================== */

if (typeof document !== 'undefined') (function () {

  var allRecipes = [];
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
        else if (value === true) node.setAttribute(key, '');
        else node.setAttribute(key, value);
      });
    }
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  /* ------------------------------- building ------------------------------ */

  /** One line: the title, as a link into the gallery. Nothing else, ever. */
  function buildEntry(recipe) {
    return el('li', { class: 'archive-entry' }, [
      el('a', {
        class: 'archive-link',
        href: recipeHref(recipe),
        text: entryTitle(recipe)
      })
    ]);
  }

  function render() {
    dom.count.textContent = archiveCountLabel(allRecipes);

    var list = el('ol', { class: 'archive-entries' });
    archiveList(allRecipes).forEach(function (recipe) {
      list.appendChild(buildEntry(recipe));
    });

    clear(dom.list);
    dom.list.appendChild(list);
    dom.list.hidden = false;
  }

  /* -------------------------------- data --------------------------------- */

  function showError(message) {
    dom.list.hidden = true;
    dom.errorState.hidden = false;
    dom.errorMessage.textContent = message;
    dom.count.textContent = '';
  }

  /** The copy embedded by recipes-data.js, or null when it is absent. */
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

  function applyData(data) {
    var recipes = (data && Array.isArray(data.recipes)) ? data.recipes : [];
    allRecipes = recipes.filter(function (r) { return r && typeof r === 'object'; });
    dom.errorState.hidden = true;
    render();
  }

  /** Identical dual-mode load to index.html — see the header comment. */
  function loadRecipes() {
    if (isFileProtocol() || typeof fetch !== 'function') {
      var offline = embeddedData();
      if (offline) { applyData(offline); return Promise.resolve(); }
      showError('We could not load the recipe list (the recipe data file is missing). ' +
        'Make sure the whole folder was unzipped, then open archive.html again.');
      return Promise.resolve();
    }

    return fetch('recipes.json', { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) { applyData(data); })
      .catch(function (err) {
        var fallback = embeddedData();
        if (fallback) { applyData(fallback); return; }
        showError('We could not load the recipe list (' + err.message + '). Refresh the page to try again.');
      });
  }

  /* --------------------------------- init -------------------------------- */

  function init() {
    dom = {
      count: document.getElementById('archive-count'),
      list: document.getElementById('archive-list'),
      errorState: document.getElementById('error-state'),
      errorMessage: document.getElementById('error-message')
    };
    loadRecipes();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
