pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
const files = [];
const el = (html) => Object.assign(document.createElement("div"), { innerHTML: html });

function count(range, total) {
  if (!range.trim()) return total;
  const set = new Set();
  for (const part of range.split(",")) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) return 0;
    const a = +m[1], b = +(m[2] || a);
    if (a < 1 || b > total || a > b) return 0;
    for (let i = a; i <= b; i++) set.add(i);
  }
  return set.size;
}

function options(f) {
  const v = n => f.box.querySelector("[name=" + n + "]").value;
  const service = v("service");
  return { service, copies: +v("copies"), note: v("note"), range: v("range"),
    nup: service === "passport" ? 1 : +v("nup"), both: service !== "passport" && v("both") === "1",
    pages: service === "passport" ? 1 : count(v("range"), f.pages) };
}

function price(o) {
  const p = window.current.prices, s = Math.ceil(o.pages / o.nup), micro = o.nup > 1;
  if (o.service === "passport") return p.passport * o.copies;
  let one, two;
  if (o.service === "bw") { one = micro ? p.micro_bw : p.bw1; two = micro ? 2 * one : p.bw2; }
  else { one = micro ? p.micro_col1 : p.col1; two = micro ? p.micro_col2 : p.col2; }
  return o.copies * (o.both ? Math.floor(s / 2) * two + (s % 2) * one : s * one);
}

function total() {
  if (!window.current) return;
  let sum = 0;
  for (const f of files) {
    const select = f.box.querySelector("[name=service]");
    for (const op of select.options) op.disabled = op.hidden = !window.current.services.includes(op.value);
    if (!select.selectedOptions[0] || select.selectedOptions[0].disabled)
      select.value = [...select.options].find(op => !op.disabled)?.value || "";
    const o = options(f), pass = o.service === "passport";
    f.box.querySelector(".doc").hidden = pass;
    f.box.querySelector(".crop").hidden = !pass;
    if (pass) crop(f);
    const cost = o.pages && o.copies > 0 ? price(o) : 0;
    f.box.querySelector(".cost").textContent = o.pages ? "₹" + cost : "Check the page range";
    sum += cost;
  }
  $("total").textContent = "Total: ₹" + sum;
}

// Passport photo 30 x 45 mm: the two sliders move the crop
function crop(f) {
  const c = f.box.querySelector("canvas"), img = f.img;
  const w = Math.min(img.width, img.height * 2 / 3), h = w * 1.5;
  const [x, y] = [...f.box.querySelectorAll("[type=range]")].map(r => r.value / 100);
  c.getContext("2d").drawImage(img, (img.width - w) * x, (img.height - h) * y, w, h, 0, 0, c.width, c.height);
}

async function add(file) {
  if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type) || file.size > 25 * 1024 * 1024)
    return alert(file.name + ": only PDF, JPG or PNG up to 25 MB.");
  const f = { file, pages: 1 };
  const isPdf = file.type === "application/pdf";
  try {
    if (isPdf) f.pages = (await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise).numPages;
    else f.img = await createImageBitmap(file);
  } catch { return alert(file.name + ": cannot open this file. It may be damaged or password protected."); }
  f.box = el(`<strong></strong> (${f.pages} page)
    <label>Service<select name="service"><option value="bw">Black & White Xerox</option><option value="colour">Colour Xerox</option>${isPdf ? "" : '<option value="passport">Passport Size Photo (10 on 4×6)</option>'}</select></label>
    <div class="doc">Paper: A4
    <label>Layout<select name="nup"><option value="1">Normal</option><option value="2">Micro, 2 pages per side</option><option value="4">Micro, 4 pages per side</option></select></label>
    <label>Sides<select name="both"><option value="0">Single side</option><option value="1">Both sides</option></select></label>
    <label>Pages (empty = all)<input name="range" placeholder="1-3,5"></label></div>
    <div class="crop" hidden><canvas width="354" height="531" style="width:150px"></canvas>
    <label>Move left / right<input type="range" value="50"></label><label>Move up / down<input type="range" value="50"></label></div>
    <label>Copies / sets<input name="copies" type="number" min="1" max="100" value="1" required></label>
    <label>Note to shop<input name="note" maxlength="200"></label>
    <b class="cost"></b> <button type="button">Remove</button>`);
  f.box.className = "file";
  f.box.querySelector("strong").textContent = file.name;
  f.box.querySelector("button").onclick = () => { files.splice(files.indexOf(f), 1); f.box.remove(); total(); };
  f.box.oninput = total;
  files.push(f); $("files").append(f.box); total();
}

$("pick").onchange = async e => { for (const file of e.target.files) await add(file); e.target.value = ""; };

$("order").onsubmit = async e => {
  e.preventDefault();
  if (!files.length || files.length > 20) return alert("Add 1 to 20 files.");
  if (files.some(f => !options(f).pages)) return alert("Check the page range.");
  const button = $("send"), shop = window.current.id;
  button.disabled = true; button.textContent = "Uploading, please wait…";
  try {
    const items = [];
    for (const f of files) {
      const o = options(f);
      let body = f.file;
      if (o.service === "passport") body = await new Promise(r => f.box.querySelector("canvas").toBlob(r, "image/jpeg", 0.95));
      const path = crypto.randomUUID() + "." + { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" }[body.type];
      const { error } = await db.storage.from("orders").upload(path, body, { contentType: body.type });
      if (error) throw error;
      items.push({ ...o, path, name: f.file.name });
    }
    const { data, error } = await db.rpc("place_order", { shop, cname: $("cname").value, cmobile: $("mobile").value, items });
    if (error) throw error;
    files.length = 0; $("files").replaceChildren(); total();
    $("done").textContent = `Order placed. Order number: ${data.order_no}. Pickup code: ${data.pickup_code}. Pay ₹${data.total} at the shop. Please save these.`;
  } catch (err) { $("done").textContent = "Order not placed: " + err.message; }
  button.disabled = false; button.textContent = "Place order (Pay at Shop)";
};

$("track").onsubmit = async e => {
  e.preventDefault();
  const { data, error } = await db.rpc("track_order", { num: +$("tnum").value, cmobile: $("tmobile").value });
  $("result").textContent = error ? "Could not check. Try again." : !data ? "No order found." :
    `${data.status} · ${data.shop} · ₹${data.total} · Pickup code ${data.pickup_code} · Placed ${new Date(data.placed).toLocaleString("en-IN")}` + (data.reason ? " · " + data.reason : "");
};
