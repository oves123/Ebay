// 100% Cloudflare Stack: Worker (Backend + Cron) + D1 (Database) + Instagram Auto-Poster
const GLOBAL_MIN_PRICE_USD = 50.0;
const GLOBAL_MAX_PRICE_USD = 700.0;

const TARGETS = [
  { query: "(Omega Speedmaster, Omega Seamaster, Omega Constellation, Omega De Ville, Omega Geneve, Omega Dynamic, Omega Railmaster)", market: "EBAY_US", isLot: false },
  { query: "(Longines, Universal Geneve, Hamilton, Bulova, Tissot, Wittnauer, Zodiac)", market: "EBAY_US", isLot: false },
  { query: "(Seiko, Grand Seiko, King Seiko, Enicar, Mido, Favre-Leuba, Elgin, Girard-Perregaux)", market: "EBAY_US", isLot: false },
  { query: "(vintage automatic watch, vintage mechanical watch, vintage diver, vintage chronograph, vintage military watch, Swiss vintage watch)", market: "EBAY_US", isLot: false },
  { query: "(14k vintage watch, 18k vintage watch, solid gold vintage watch, estate watch, antique watch, watchmaker lot, vintage watch lot, junk drawer watch, estate watch lot)", market: "EBAY_US", isLot: true }
];

const EXCLUDE_WORDS = [
  "fake", "replica", "homage", "box only", "empty box", "aftermarket", "booklet",
  "catalog", "brochure", "instructions", "clone", "stand", "dealer display",
  "poster", "pen", "hat", "shirt", "wallet", "cufflinks", "keychain", "parts only",
  "dial only", "case only", "movement only", "smartwatch", "apple watch", "fitbit",
  "pocket watch", "wall clock", "alarm clock", "swatch", "moonswatch"
];

const IG_TARGET_BRANDS = [
  "omega", "longines", "zodiac", "hamilton", "bulova", "tissot",
  "wittnauer", "universal geneve", "mido", "girard-perregaux", "enicar",
  "rolex", "tudor", "cartier", "patek", "zenith"
];

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function sanitizeIgText(text) {
  if (!text) return "";
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\$\s*\d[\d,]*(?:\.\d{1,2})?/g, "")
    .replace(/\bUSD\s*\d[\d,]*(?:\.\d{1,2})?/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

async function getEbayToken(env) {
  const creds = btoa(`${env.EBAY_PRD_APP_ID}:${env.EBAY_PRD_CERT_ID}`);
  const res = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: {
      "Authorization": `Basic ${creds}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials&scope=https://api.ebay.com/oauth/api_scope"
  });
  const data = await res.json();
  return data.access_token;
}

async function postToInstagram(env, title, condition, imageUrl, shortDesc, extraImages) {
  if (!env.INSTAGRAM_ACCOUNT_ID || !env.INSTAGRAM_ACCESS_TOKEN || !imageUrl) return;
  const titleLower = title.toLowerCase();
  if (!IG_TARGET_BRANDS.some(b => titleLower.includes(b))) return;

  const cleanTitle = sanitizeIgText(title.replace(/^\[.*?\]\s*/, ""));
  const cleanDesc = sanitizeIgText(shortDesc);
  const lines = [`⌚ ${cleanTitle}`];
  if (cleanDesc) lines.push("", cleanDesc.slice(0, 400));
  lines.push("");
  if (condition && condition !== "Unknown") lines.push(`Condition: ${condition}`);
  lines.push("", "📩 DM for price & details!", "", "#vintagewatch #vintagewatches #swisswatch #watchcollector #horology #timesquaretrading");
  const caption = lines.join("\n");

  const allImages = [imageUrl, ...(extraImages || [])].filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 10);
  let creationId = null;

  if (allImages.length > 1) {
    const childIds = [];
    for (const imgU of allImages) {
      const cr = await fetch(`https://graph.facebook.com/v21.0/${env.INSTAGRAM_ACCOUNT_ID}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ image_url: imgU, is_carousel_item: "true", access_token: env.INSTAGRAM_ACCESS_TOKEN })
      }).then(r => r.json());
      if (cr.id) childIds.push(cr.id);
    }
    if (childIds.length > 1) {
      const parent = await fetch(`https://graph.facebook.com/v21.0/${env.INSTAGRAM_ACCOUNT_ID}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ media_type: "CAROUSEL", children: childIds.join(","), caption, access_token: env.INSTAGRAM_ACCESS_TOKEN })
      }).then(r => r.json());
      creationId = parent.id;
    }
  }

  if (!creationId) {
    const single = await fetch(`https://graph.facebook.com/v21.0/${env.INSTAGRAM_ACCOUNT_ID}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ image_url: imageUrl, caption, access_token: env.INSTAGRAM_ACCESS_TOKEN })
    }).then(r => r.json());
    creationId = single.id;
  }

  if (creationId) {
    await fetch(`https://graph.facebook.com/v21.0/${env.INSTAGRAM_ACCOUNT_ID}/media_publish`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ creation_id: creationId, access_token: env.INSTAGRAM_ACCESS_TOKEN })
    });
  }

  // Trigger GitHub Actions to build & post 9:16 Reel MP4
  if (env.GITHUB_TOKEN) {
    await fetch("https://api.github.com/repos/oves123/Ebay/actions/workflows/post_reel.yml/dispatches", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.GITHUB_TOKEN}`,
        "Accept": "application/vnd.github+json",
        "User-Agent": "ebay-sniper-worker"
      },
      body: JSON.stringify({
        ref: "main",
        inputs: {
          images: allImages.slice(0, 8).join(","),
          caption
        }
      })
    });
  }
}

async function runSniperCycle(env) {
  const token = await getEbayToken(env);
  if (!token) return { error: "Failed to get eBay token" };

  const minute = new Date().getUTCMinutes();
  const buckets = [TARGETS[minute % TARGETS.length], TARGETS[(minute + 1) % TARGETS.length]];
  let newDeals = 0;

  for (const b of buckets) {
    const params = new URLSearchParams({
      q: b.query,
      limit: "50",
      sort: "newlyListed",
      filter: "itemLocationCountry:US"
    });
    if (!b.isLot) params.set("category_ids", "31387");

    const res = await fetch(`https://api.ebay.com/buy/browse/v1/item_summary/search?${params}`, {
      headers: { "Authorization": `Bearer ${token}`, "X-EBAY-C-MARKETPLACE-ID": b.market }
    });
    const data = await res.json();

    for (const item of data.itemSummaries || []) {
      const url = (item.itemWebUrl || "").split("?")[0];
      const price = parseFloat(item.price?.value || "0");
      if (!url || price < GLOBAL_MIN_PRICE_USD || price > GLOBAL_MAX_PRICE_USD) continue;

      const title = item.title || "Unknown";
      const fullText = `${title} ${item.shortDescription || ""}`.toLowerCase();
      if (EXCLUDE_WORDS.some(w => fullText.includes(w))) continue;

      const existing = await env.DB.prepare("SELECT id FROM live_snipes WHERE link = ?").bind(url).first();
      if (existing) continue;

      const imageUrl = item.image?.imageUrl || "";
      const extraImgs = (item.additionalImages || []).map(i => i.imageUrl).filter(Boolean);

      await env.DB.prepare(
        `INSERT INTO live_snipes (query, region, title, price, time_left, time_listed, gender, buying_options, condition, health, scrap_value, contacts, seller, link, excel_link, image_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        b.query, b.market, title, Math.round(price), "New Listing", "Just now",
        "Unisex", (item.buyingOptions || []).join(", "), item.condition || "Unknown",
        "[⚪ UNKNOWN STATUS]", "N/A", "Cloudflare D1", item.seller?.username || "Unknown",
        url, `=HYPERLINK("${url}", "Open eBay")`, imageUrl
      ).run();

      await postToInstagram(env, title, item.condition || "Unknown", imageUrl, item.shortDescription || "", extraImgs);
      newDeals++;
    }
  }
  return { status: "ok", newDeals };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runSniperCycle(env));
  },

  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === "/api/deals" || url.pathname === "/api/count") {
      const clauses = [];
      const bindings = [];
      const search = url.searchParams.get("search");
      const brand = url.searchParams.get("brand");
      const condition = url.searchParams.get("condition");
      const health = url.searchParams.get("health");
      const gender = url.searchParams.get("gender");

      if (search) { clauses.push("title LIKE ?"); bindings.push(`%${search}%`); }
      if (brand) { clauses.push("title LIKE ?"); bindings.push(`%${brand}%`); }
      if (condition) { clauses.push("condition LIKE ?"); bindings.push(`%${condition}%`); }
      if (health) { clauses.push("health LIKE ?"); bindings.push(`%${health}%`); }
      if (gender) { clauses.push("gender LIKE ?"); bindings.push(`%${gender}%`); }

      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";

      if (url.pathname === "/api/count") {
        const row = await env.DB.prepare(`SELECT COUNT(*) as total FROM live_snipes ${where}`).bind(...bindings).first();
        return new Response(JSON.stringify({ total: row?.total || 0 }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
      }

      const limit = Math.min(parseInt(url.searchParams.get("limit") || "100"), 200);
      const offset = parseInt(url.searchParams.get("offset") || "0");
      const { results } = await env.DB.prepare(`SELECT * FROM live_snipes ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).bind(...bindings, limit, offset).all();
      return new Response(JSON.stringify(results), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }

    if (url.pathname === "/api/fcm-token" && request.method === "POST") {
      const body = await request.json();
      if (body.token) {
        await env.DB.prepare("INSERT OR REPLACE INTO fcm_tokens (token, device_info, updated_at) VALUES (?, ?, datetime('now'))")
          .bind(body.token, body.device_info || "Unknown").run();
      }
      return new Response(JSON.stringify({ ok: true }), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
    }

    const result = await runSniperCycle(env);
    return new Response(JSON.stringify(result), { headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });
  }
};
