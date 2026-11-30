// "Who doesn't follow back": reads the Instagram export on this device and compares the two lists.
// Nothing is uploaded: the files never leave the browser and no external library is used.
(function () {
  const $ = (id) => document.getElementById(id);
  const input = $("igFiles"), drop = $("igDrop"), status = $("igStatus"), list = $("igList"), search = $("igSearch");
  if (!input) return;
  const T = (en, it) => window.I18N.pick(en, it);
  const KEY = "dreveen-ig-gone";            // profiles she marked as not existing any more
  let gone = new Set();
  try { gone = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...gone])); } catch (e) {} };

  let following = new Set(), followers = new Set(), showGone = false, message = null;
  // Instagram splits long lists (followers_1, followers_2, ...): every file is remembered by name and the lists are joined
  const files_ = { followers: new Map(), following: new Map() };
  const union = (map) => new Set([...map.values()].flatMap((s) => [...s]));
  const say = (m) => { message = m; status.textContent = m ? T(m[0], m[1]) : ""; };

  // ---------------------------------------------------------------- reading the files
  const VALID = /^[a-z0-9._]{1,30}$/;
  const fromHref = (href) => {
    const m = /instagram\.com\/(?:_u\/)?([A-Za-z0-9._]+)/.exec(href || "");
    return m ? m[1] : "";
  };
  const add = (set, name) => {
    const n = String(name || "").trim().toLowerCase();
    // Instagram renames deleted accounts to "__deleted__...": those are certainly gone
    if (VALID.test(n) && !n.startsWith("__deleted__")) set.add(n);
  };

  // which list is this file? followers_1.json, followers.html, following.json ... everything else is ignored
  function kind(path) {
    const name = path.split(/[\\/]/).pop().toLowerCase();   // some zip tools write backslashes
    if (/^followers(_\d+)?\.(json|html)$/.test(name)) return "followers";
    if (/^following(_\d+)?\.(json|html)$/.test(name)) return "following";
    return "";
  }

  function parse(path, text, out) {
    const k = kind(path);
    if (!k) return false;
    const set = new Set();
    if (path.toLowerCase().endsWith(".html")) {
      const doc = new DOMParser().parseFromString(text, "text/html");   // parsed, never put into the page
      doc.querySelectorAll('a[href*="instagram.com/"]').forEach((a) => add(set, fromHref(a.getAttribute("href"))));
    } else {
      const data = JSON.parse(text);
      const items = Array.isArray(data) ? data : data.relationships_following || data.relationships_followers || [];
      for (const it of items) {
        const d = (it.string_list_data || [])[0] || {};
        add(set, d.value || fromHref(d.href) || it.title);
      }
    }
    if (set.size) out[k].set(path.split(/[\\/]/).pop().toLowerCase(), set);
    return true;
  }

  // a small .zip reader: only the two lists are unpacked
  async function readZip(file, out) {
    const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
    const tailStart = Math.max(0, file.size - 66000);
    const tail = await view(tailStart, file.size);
    let end = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error("zip");
    const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), start = tail.getUint32(end + 16, true);
    const dir = await view(start, start + size);
    let p = 0, found = 0;
    for (let i = 0; i < count && p + 46 <= dir.byteLength; i++) {
      const method = dir.getUint16(p + 10, true), packed = dir.getUint32(p + 20, true);
      const nLen = dir.getUint16(p + 28, true), eLen = dir.getUint16(p + 30, true), cLen = dir.getUint16(p + 32, true);
      const local = dir.getUint32(p + 42, true);
      const path = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, nLen));
      p += 46 + nLen + eLen + cLen;
      if (!kind(path)) continue;
      const head = await view(local, local + 30);
      const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      let blob = file.slice(from, from + packed);
      if (method === 8) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      else if (method !== 0) throw new Error("zip");
      if (parse(path, await blob.text(), out)) found++;
    }
    return found;
  }

  async function load(files) {
    if (!files.length) return;
    say(["Reading…", "Leggo i file…"]);
    const out = { followers: new Map(), following: new Map() };
    try {
      for (const f of files) {
        if (f.name.toLowerCase().endsWith(".zip")) await readZip(f, out);
        else parse(f.name, await f.text(), out);
      }
    } catch (e) {
      say(["I could not read this file. Is it the one downloaded from Instagram?", "Non riesco a leggere il file. È quello scaricato da Instagram?"]);
      return;
    }
    // keep what was already loaded, so the files can also be chosen one at a time; a new .zip starts again
    const isZip = [...files].some((f) => f.name.toLowerCase().endsWith(".zip"));
    for (const k of ["followers", "following"]) {
      if (isZip && out[k].size) files_[k].clear();
      out[k].forEach((set, name) => files_[k].set(name, set));
    }
    followers = union(files_.followers);
    following = union(files_.following);
    if (!out.followers.size && !out.following.size) {   // nothing new was read: never say "done"
      say(["I found no list in these files. I need followers_1 and following.", "In questi file non trovo nessuna lista. Servono followers_1 e following."]);
    } else if (!followers.size) {
      say(["I have the profiles you follow. Now choose followers_1 too.", "Ho i profili che segui. Ora scegli anche followers_1."]);
    } else if (!following.size) {
      say(["I have your followers. Now choose following too.", "Ho i tuoi follower. Ora scegli anche following."]);
    } else {
      say(["Done.", "Fatto."]);
    }
    render();
  }

  // ---------------------------------------------------------------- showing the result
  function render() {
    const ready = followers.size && following.size;
    $("igResult").hidden = !ready;
    if (!ready) return;
    const not = [...following].filter((n) => !followers.has(n)).sort();
    const hidden = not.filter((n) => gone.has(n));
    $("igNFollowing").textContent = following.size;
    $("igNFollowers").textContent = followers.size;
    $("igNNot").textContent = not.length - hidden.length;

    const q = search.value.trim().toLowerCase();
    search.placeholder = T("Search…", "Cerca…");
    list.textContent = "";
    for (const [index, name] of not.entries()) {   // the number stays with the profile, also when others are hidden
      const isGone = gone.has(name);
      if ((isGone && !showGone) || (q && !name.includes(q))) continue;
      const li = document.createElement("li"), a = document.createElement("a"), b = document.createElement("button");
      li.className = isGone ? "gone" : "";
      a.href = "https://www.instagram.com/" + encodeURIComponent(name) + "/";
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "@" + name;
      const num = document.createElement("span");
      num.className = "ig-num";
      num.textContent = index + 1 + ".";
      b.type = "button";
      b.textContent = isGone ? T("Restore", "Rimetti") : T("Gone", "Non esiste");
      b.addEventListener("click", () => {
        if (gone.has(name)) gone.delete(name); else gone.add(name);
        save();
        render();
      });
      li.append(num, a, b);
      list.append(li);
    }
    $("igHiddenInfo").textContent = !not.length ? T("Everyone you follow follows you back.", "Tutti quelli che segui ti seguono.")
      : hidden.length ? T(hidden.length + " hidden because gone", hidden.length + " nascosti perché non esistono") : "";
    const toggle = $("igShowGone");
    toggle.hidden = !hidden.length;
    toggle.textContent = showGone ? T("Hide them again", "Nascondili di nuovo") : T("Show them", "Mostrali");
  }

  input.addEventListener("change", () => { load([...input.files]); input.value = ""; });
  ["dragover", "dragenter"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => load([...e.dataTransfer.files]));
  search.addEventListener("input", render);
  $("igShowGone").addEventListener("click", () => { showGone = !showGone; render(); });
  window.addEventListener("langchange", () => { say(message); render(); });
})();
