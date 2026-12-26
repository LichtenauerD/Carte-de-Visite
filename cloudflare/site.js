/* Deux rôles, toutes les autres pages sont servies directement par Cloudflare sans passer ici :
   1. /outils/videos/ : vidéos envoyées par morceaux (réponse 206), sinon Safari et l'iPhone refusent de les lire.
   2. /envoi : formulaire « Laisser mes coordonnées ». Le message part par e-mail vers une seule adresse,
      fixée dans la liaison EMAIL. Rien n'est enregistré ici, ni base de données ni journal. */
const SITES = ["https://dlichtenauer.fr", "https://carte.dlichtenauer.fr", "https://lichtenauerd.github.io"];
const BOITE = "d@dlichtenauer.fr";

export default {
  async fetch(request, env) {
    return new URL(request.url).pathname === "/envoi" ? envoi(request, env) : video(request, env);
  }
};

async function envoi(request, env) {
  const origine = request.headers.get("Origin") || "", permis = SITES.includes(origine);
  const h = { "Cache-Control": "no-store", "Vary": "Origin", "X-Robots-Tag": "noindex" };
  if (permis) h["Access-Control-Allow-Origin"] = origine;
  const rep = (status, ok) => new Response(JSON.stringify({ ok }), { status, headers: { ...h, "Content-Type": "application/json" } });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...h, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" } });
  if (request.method !== "POST") return rep(405, false);
  if (!permis) return rep(403, false);
  if (!(await env.LIMITE.limit({ key: request.headers.get("CF-Connecting-IP") || "?" })).success) return rep(429, false);
  let d;
  try {
    const brut = await request.text();
    if (brut.length > 12000) return rep(413, false);
    d = JSON.parse(brut);
  } catch (e) { return rep(400, false); }
  if (!d || typeof d !== "object") return rep(400, false);
  const ligne = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim().slice(0, n);
  const nom = ligne(d.name, 120), mail = ligne(d.email, 200), tel = ligne(d.phone, 40);
  const texte = String(d.message == null ? "" : d.message).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim().slice(0, 5000);
  if (d.piege) return rep(200, true); // case invisible cochée : c'est un robot
  if (!nom || !/^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]{2,}$/.test(mail)) return rep(400, false);
  try {
    await env.EMAIL.send({
      from: { email: "formulaire@dlichtenauer.fr", name: "Formulaire du site" },
      to: BOITE,
      replyTo: mail,
      subject: "Nouveau contact depuis ton site", // volontairement sans nom : l'objet figure dans les journaux d'envoi
      text: "Nom : " + nom + "\nE-mail : " + mail + "\nTéléphone : " + (tel || "non indiqué") + "\nLangue : " + (d.langue === "en" ? "anglais" : "français") + "\n\n" + (texte || "(pas de message)") + "\n\n--\nPour répondre à cette personne, réponds simplement à ce mail."
    });
    return rep(200, true);
  } catch (e) { return rep(502, false); }
}

async function video(request, env) {
  const res = await env.ASSETS.fetch(new Request(request.url, { method: "GET" }));
  if (res.status !== 200) return res;
  const h = new Headers(res.headers);
  h.set("Accept-Ranges", "bytes");
  h.set("Cache-Control", "public, max-age=86400");
  const tete = request.method === "HEAD";
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") || "");
  if (!m || (!m[1] && !m[2])) return new Response(tete ? null : res.body, { status: 200, headers: h });
  const buf = await res.arrayBuffer(), n = buf.byteLength;
  const a = m[1] ? +m[1] : Math.max(0, n - +m[2]);
  const b = m[1] && m[2] ? Math.min(+m[2], n - 1) : n - 1;
  if (a >= n || a > b) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + n } });
  h.set("Content-Range", "bytes " + a + "-" + b + "/" + n);
  h.set("Content-Length", String(b - a + 1));
  return new Response(tete ? null : buf.slice(a, b + 1), { status: 206, headers: h });
}
