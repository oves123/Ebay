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
  "omega", "zodiac", "bulova", "wittnauer", "longines", "hamilton",
  "universal geneve", "girard-perregaux", "tissot", "mido", "enicar",
  "rolex", "tudor", "cartier", "patek", "zenith"
];

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function pemToArrayBuffer(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

function b64url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getFirebaseAccessToken(env) {
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) return null;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claim}`));
  const jwt = `${header}.${claim}.${b64url(sig)}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt })
  });
  const data = await res.json();
  return { token: data.access_token, projectId: sa.project_id };
}

async function sendMobilePush(env, title, price, url, imageUrl, condition, sellerFeedback, buyingOpts, fullText) {
  try {
    const auth = await getFirebaseAccessToken(env);
    if (!auth || !auth.token) return;
    const { results } = await env.DB.prepare("SELECT token FROM fcm_tokens").all();
    if (!results || results.length === 0) return;

    const itemMatch = url.match(/\/itm\/(?:[^\/]+\/)?(\d{9,14})/) || url.match(/(\d{9,14})/);
    const itemId = itemMatch ? itemMatch[1] : "";
    const pwaLink = `https://ebay-1e4.pages.dev/open.html?item_id=${encodeURIComponent(itemId)}&go=${encodeURIComponent(url)}`;

    const isOmega = fullText.includes("omega");
    const isRunning = /\b(running|working|keeps time|runs)\b/.test(fullText);
    const isBroken = /\b(untested|not running|for parts|repair|not working|needs battery|project)\b/.test(fullText);
    const healthTag = isRunning ? "🟢 RUNNING" : (isBroken ? "🟠 BROKEN/REPAIR" : "⚪ UNKNOWN");
    const fbTag = `Feedback: ${sellerFeedback ?? 0}`;
    const optsTag = (buyingOpts || "").replace("FIXED_PRICE", "BIN").replace("AUCTION", "Bid").replace("BEST_OFFER", "Offer") || "BIN";

    const notifTitle = isOmega
      ? `🚨 OMEGA $${Math.round(price)} | ${title.slice(0, 45)}`
      : `⚡ $${Math.round(price)} | ${title.slice(0, 50)}`;
    const notifBody = `${healthTag} | ${fbTag} | ${optsTag}\n🏷️ ${condition || "Watch"}`;

    for (const row of results) {
      await fetch(`https://fcm.googleapis.com/v1/projects/${auth.projectId}/messages:send`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${auth.token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          message: {
            token: row.token,
            notification: { title: notifTitle, body: notifBody, ...(imageUrl ? { image: imageUrl } : {}) },
            webpush: {
              fcm_options: { link: pwaLink },
              notification: { title: notifTitle, body: notifBody, icon: imageUrl || "https://ir.ebaystatic.com/cr/v/c1/ebay-logo-1-1.png", tag: itemId || url }
            },
            data: { url, link: pwaLink, go: url, price: String(Math.round(price)), title: title.slice(0, 80), item_id: itemId }
          }
        })
      });
    }
  } catch (e) {
    console.error("FCM Push Error:", e);
  }
}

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
  const combinedLower = `${titleLower} ${(shortDesc || "").toLowerCase()}`;

  // Skip lots/bundles and women's/ladies watches — only Men's/Unisex single vintage watches
  if (/\b(lot|lots|bundle|bulk|wholesale|junk drawer)\b/.test(combinedLower)) return;
  if (/\b(women|womens|women's|ladies|lady|ladys|female|girl|girls)\b/.test(combinedLower)) return;
  if (!IG_TARGET_BRANDS.some(b => titleLower.includes(b))) return;

  // Enforce 60-minute cooldown & max 12 posts/day in D1 so Meta never blocks the account
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS ig_state (id INTEGER PRIMARY KEY, last_post_ts INTEGER, daily_date TEXT, daily_count INTEGER)").run();
  const nowSec = Math.floor(Date.now() / 1000);
  const todayStr = new Date().toISOString().slice(0, 10);
  const state = await env.DB.prepare("SELECT * FROM ig_state WHERE id = 1").first();
  const lastTs = state?.last_post_ts || 0;
  const dailyCount = (state?.daily_date === todayStr) ? (state?.daily_count || 0) : 0;

  if (nowSec - lastTs < 3600 || dailyCount >= 12) return;

  await env.DB.prepare(
    "INSERT OR REPLACE INTO ig_state (id, last_post_ts, daily_date, daily_count) VALUES (1, ?, ?, ?)"
  ).bind(nowSec, todayStr, dailyCount + 1).run();

  const cleanTitle = sanitizeIgText(title.replace(/^\[.*?\]\s*/, ""));
  const cleanDesc = sanitizeIgText(shortDesc);
  const lines = [`⌚ ${cleanTitle}`];
  if (cleanDesc) lines.push("", cleanDesc.slice(0, 400));
  lines.push("");
  if (condition && condition !== "Unknown") lines.push(`Condition: ${condition}`);
  lines.push("", "💬 Comment 'PRICE' & I'll DM you!", "", "#vintagewatchindia #watchcollectorindia #indianwatchcommunity #vintagewatches #swisswatch #omegavintage #timesquaretrading");
  const caption = lines.join("\n");

  const toHd = (u) => (u ? u.replace(/\/s-l\d+\./, "/s-l1600.") : "");
  const allImages = [imageUrl, ...(extraImages || [])].map(toHd).filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 10);
  const hdMainImage = toHd(imageUrl);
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
      body: new URLSearchParams({ image_url: hdMainImage, caption, access_token: env.INSTAGRAM_ACCESS_TOKEN })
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

  // Also post directly to Facebook Page (Time Square Trading)
  try {
    const pagesRes = await fetch(`https://graph.facebook.com/v21.0/me/accounts?fields=id,access_token&access_token=${env.INSTAGRAM_ACCESS_TOKEN}`).then(r => r.json());
    const page = (pagesRes.data || [])[0];
    if (page && page.id && page.access_token) {
      await fetch(`https://graph.facebook.com/v21.0/${page.id}/photos`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ url: imageUrl, message: caption, access_token: page.access_token })
      });
    }
  } catch (fbErr) {
    console.error("FB Page Post Error:", fbErr);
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

  // Omega Priority: ALWAYS scan Omega (TARGETS[0]) every 1 minute + 1 rotating bucket
  const minute = new Date().getUTCMinutes();
  const otherIdx = 1 + (minute % (TARGETS.length - 1));
  const buckets = [TARGETS[0], TARGETS[otherIdx]];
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
      const buyingOpts = (item.buyingOptions || []).join(", ");
      const sellerFeedback = item.seller?.feedbackScore ?? 0;

      // 1. Send Push Notification FIRST for fastest possible alert
      await sendMobilePush(env, title, price, url, imageUrl, item.condition || "Unknown", sellerFeedback, buyingOpts, fullText);

      // 2. Save to Cloudflare D1
      await env.DB.prepare(
        `INSERT INTO live_snipes (query, region, title, price, time_left, time_listed, gender, buying_options, condition, health, scrap_value, contacts, seller, link, excel_link, image_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        b.query, b.market, title, Math.round(price), "New Listing", "Just now",
        "Unisex", buyingOpts, item.condition || "Unknown",
        "[⚪ UNKNOWN STATUS]", "N/A", "Cloudflare D1", item.seller?.username || "Unknown",
        url, `=HYPERLINK("${url}", "Open eBay")`, imageUrl
      ).run();

      // 3. Post to Instagram
      await postToInstagram(env, title, item.condition || "Unknown", imageUrl, item.shortDescription || "", extraImgs);
      newDeals++;
    }
  }
  return { status: "ok", newDeals };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      await runSniperCycle(env);
      const now = new Date();
      if (now.getUTCHours() === 0 && now.getUTCMinutes() === 0) {
        await env.DB.prepare("DELETE FROM live_snipes WHERE created_at < datetime('now', '-30 days')").run();
      }
    })());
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
        const row = where
          ? await env.DB.prepare(`SELECT COUNT(*) as total FROM live_snipes ${where}`).bind(...bindings).first()
          : await env.DB.prepare(`SELECT MAX(id) as total FROM live_snipes`).first();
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
