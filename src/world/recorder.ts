// PLA-I3-9 (Tu uso es la ley): the recorder Plania injects into a preview page it serves (src/world/walk-proxy.ts).
// It turns what the owner does into walk events of intent, never coordinates or selectors:
//
//   click   on something actionable (a button, a link, a tab…): {action: "click", role, name}
//   change  of a field: {action: "type", role, name, text}; of a select: "choose"; of a box: "check" / "uncheck"
//   appear  of an alert, a status, a dialog, a live region or a heading: {action: "see", text}
//   open    the page's path on load and on in-app navigation (no query string, no hash)
//
// A field is secret when it is type=password, or its autocomplete names a credential, a one-time code or a card
// (current-password, new-password, one-time-code, cc-*), or its label, name or id reads like one. Its value is never
// read: the check comes before any .value, and the event says only that it was filled (secret: true). The server
// cleans every event again (cleanWalkEvent in src/world/walks.ts), so a value that arrives anyway is stripped there.
//
// The script is plain ES5 in a string, the very code the browser runs; tests run this same string in a node:vm
// context with fake elements (test/walks.test.ts). It exposes window.__planiaWalk {eventOf, appearedOf, push, flush,
// queue} and posts batches to WALK_EVENTS_PATH on its own origin, with the owner's cookie.

export const WALK_EVENTS_PATH = "/__plania/walk/events";
export const WALK_RECORDER_PATH = "/__plania/walk/recorder.js";

export const RECORDER_JS = String.raw`(function (win) {
  "use strict";
  var doc = win.document;
  var ENDPOINT = "${WALK_EVENTS_PATH}";
  var SECRET_AC = /(^|\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\s|$)/i;
  var SECRET_NAME = /contrase|clave|password|passwd|\bpin\b|cvv|cvc|c[oó]digo|one.?time|otp|tarjeta|card/i;
  var INPUT_ROLES = { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", hidden: "" };
  var ACTIONABLE = { button: 1, link: 1, checkbox: 1, radio: 1, tab: 1, menuitem: 1, option: 1, "switch": 1, combobox: 1, textbox: 1, slider: 1 };
  var SEEN_ROLES = { alert: 1, status: 1, dialog: 1, alertdialog: 1, heading: 1 };

  function attr(el, n) { var v = el && el.getAttribute ? el.getAttribute(n) : null; return v == null ? "" : String(v); }
  function tag(el) { return el && el.tagName ? String(el.tagName).toLowerCase() : ""; }
  function clean(s, max) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max || 120); }
  function fieldType(el) { return attr(el, "type").toLowerCase(); }
  function textOf(el) { return clean(el && el.textContent); }

  // Secret before value: nothing below reads .value of a field this says yes to.
  function secret(el, name) {
    if (fieldType(el) === "password") return true;
    if (SECRET_AC.test(attr(el, "autocomplete"))) return true;
    return SECRET_NAME.test([name, attr(el, "name"), attr(el, "id")].join(" "));
  }

  function roleOf(el) {
    var r = attr(el, "role");
    if (r) return r.split(/\s+/)[0].toLowerCase();
    var t = tag(el);
    if (t === "button" || t === "summary") return "button";
    if (t === "a" && attr(el, "href")) return "link";
    if (t === "select") return "combobox";
    if (t === "textarea") return "textbox";
    if (t === "input") { var ty = fieldType(el) || "text"; return ty in INPUT_ROLES ? INPUT_ROLES[ty] : "textbox"; }
    return "";
  }

  function actionable(el) {
    for (var i = 0; el && i < 6; i++, el = el.parentElement) if (ACTIONABLE[roleOf(el)]) return el;
    return null;
  }

  function nameOf(el) {
    var v = attr(el, "aria-label");
    if (v) return clean(v);
    var ids = attr(el, "aria-labelledby");
    if (ids && doc && doc.getElementById) {
      var parts = [];
      var list = ids.split(/\s+/);
      for (var k = 0; k < list.length; k++) { var n = doc.getElementById(list[k]); if (n) parts.push(textOf(n)); }
      if (parts.join("")) return clean(parts.join(" "));
    }
    var t = tag(el);
    if (t === "input" || t === "textarea" || t === "select") {
      var id = attr(el, "id");
      if (id && doc && doc.querySelector) { var l = doc.querySelector('label[for="' + id.replace(/["\\]/g, "") + '"]'); if (l) return textOf(l); }
      for (var p = el.parentElement, i = 0; p && i < 4; p = p.parentElement, i++) if (tag(p) === "label") return textOf(p);
      var ph = attr(el, "placeholder");
      if (ph) return clean(ph);
      if (t === "input" && /^(submit|button|reset)$/.test(fieldType(el))) return clean(attr(el, "value"));
      return clean(attr(el, "title") || attr(el, "name"));
    }
    return textOf(el) || clean(attr(el, "title") || attr(el, "alt"));
  }

  function eventOf(kind, raw) {
    var el, r, name;
    if (kind === "click") {
      el = actionable(raw);
      if (!el) return null;
      r = roleOf(el);
      // A click into a field or on a box says nothing yet: its change does.
      if (r === "textbox" || r === "combobox" || r === "checkbox" || r === "radio" || r === "slider") return null;
      name = nameOf(el);
      return name ? { action: "click", role: r, name: name } : null;
    }
    if (kind === "change") {
      el = raw;
      r = roleOf(el);
      name = nameOf(el);
      if (r === "checkbox" || r === "radio" || r === "switch") return { action: el.checked ? "check" : "uncheck", role: r, name: name };
      if (tag(el) === "select") { var o = el.options && el.options[el.selectedIndex]; return { action: "choose", role: "combobox", name: name, text: textOf(o) }; }
      if (r === "textbox" || r === "combobox") {
        var hint = { field_type: fieldType(el), autocomplete: attr(el, "autocomplete") };
        if (secret(el, name)) return { action: "type", role: "textbox", name: name, secret: true, field_type: hint.field_type, autocomplete: hint.autocomplete };
        return { action: "type", role: "textbox", name: name, text: clean(el.value, 200), field_type: hint.field_type, autocomplete: hint.autocomplete };
      }
      return null;
    }
    return null;
  }

  function appearedOf(node) {
    if (!node || node.nodeType !== 1) return null;
    var r = attr(node, "role").toLowerCase();
    var live = attr(node, "aria-live");
    var t = tag(node);
    var heading = /^h[1-3]$/.test(t);
    if (!SEEN_ROLES[r] && !(live && live !== "off") && !heading) return null;
    var text = textOf(node);
    return text ? { action: "see", role: r || (heading ? "heading" : "status"), text: text.slice(0, 200) } : null;
  }

  function liveAround(node) {
    for (var i = 0; node && i < 5; i++, node = node.parentNode) { var e = appearedOf(node); if (e) return e; }
    return null;
  }

  var queue = [];
  var last = "";
  function push(e) {
    if (!e) return;
    var k = JSON.stringify(e);
    if (k === last) return;
    last = k;
    queue.push(e);
    if (queue.length >= 20) flush();
  }
  function flush() {
    if (!queue.length) return;
    var body = JSON.stringify({ events: queue.splice(0, queue.length) });
    try {
      if (win.fetch) win.fetch(ENDPOINT, { method: "POST", credentials: "same-origin", keepalive: true, headers: { "content-type": "application/json" }, body: body });
    } catch (err) { /* the walk goes on without this batch */ }
  }
  function opened() { var l = win.location; if (l && l.pathname) push({ action: "open", path: String(l.pathname).slice(0, 200) }); }

  if (doc && doc.addEventListener && !win.__planiaWalkOn) {
    win.__planiaWalkOn = true;
    doc.addEventListener("click", function (ev) { push(eventOf("click", ev.target)); }, true);
    doc.addEventListener("change", function (ev) { push(eventOf("change", ev.target)); }, true);
    if (win.MutationObserver) {
      new win.MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var added = records[i].addedNodes || [];
          for (var j = 0; j < added.length; j++) push(appearedOf(added[j]) || (added[j].nodeType === 3 ? liveAround(records[i].target) : null));
          if (records[i].type === "characterData") push(liveAround(records[i].target));
        }
      }).observe(doc.documentElement || doc, { childList: true, subtree: true, characterData: true });
    }
    if (win.history && win.history.pushState) {
      var orig = win.history.pushState;
      win.history.pushState = function () { var out = orig.apply(this, arguments); opened(); return out; };
    }
    if (win.addEventListener) {
      win.addEventListener("popstate", opened);
      win.addEventListener("pagehide", flush);
    }
    if (win.setInterval) win.setInterval(flush, 1000);
    opened();
  }
  win.__planiaWalk = { eventOf: eventOf, appearedOf: appearedOf, push: push, flush: flush, queue: queue };
})(window);
`;

/** The page with the recorder's script tag: right after <head>, else before the first tag of the document. */
export function injectRecorder(html: string): string {
  const tag = `<script src="${WALK_RECORDER_PATH}"></script>`;
  if (html.includes(WALK_RECORDER_PATH)) return html;
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const doctype = /<!doctype[^>]*>/i.exec(html);
  if (doctype) return html.slice(0, doctype.index + doctype[0].length) + tag + html.slice(doctype.index + doctype[0].length);
  return tag + html;
}
