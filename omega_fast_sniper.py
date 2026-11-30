"""Ultra-fast 12-second Omega-only eBay sniper for PC/VPS."""
import os
import re
import time
import requests
from dotenv import load_dotenv
from ebay_mcp.browse import EbayBrowseClient
from ebay_mcp.config import load_config
import sniper

load_dotenv("c:/Users/Oves/Desktop/Ebay/ebay-mcp/.env")

OMEGA_QUERY = "(Omega Speedmaster, Omega Seamaster, Omega Constellation, Omega De Ville, Omega Geneve, Omega Dynamic, Omega Railmaster)"
EXCLUDE_WORDS = ["fake", "replica", "homage", "box only", "empty box", "aftermarket", "parts only", "dial only", "case only", "movement only"]

def run_omega_fast_lane():
    client = EbayBrowseClient(load_config())
    seen = set()
    print("🚀 Ultra-Fast Omega Sniper started (scanning every 12s)...")

    while True:
        try:
            data = client.search(OMEGA_QUERY, limit=50, sort="newlyListed", filter="itemLocationCountry:US", category_ids="31387", marketplace="EBAY_US")
            for item in data.get("itemSummaries", []):
                url = (item.get("itemWebUrl") or "").split("?")[0]
                if not url or url in seen:
                    continue
                try:
                    price = float(item.get("price", {}).get("value", 999999))
                except (ValueError, TypeError):
                    continue
                if price < 50.0 or price > 700.0:
                    continue

                title = item.get("title", "Unknown")
                full_text = f"{title} {item.get('shortDescription', '')}".lower()
                if any(w in full_text for w in EXCLUDE_WORDS):
                    continue

                seen.add(url)
                fb = item.get("seller", {}).get("feedbackScore", 0)
                health = sniper.check_health(full_text)
                opts = sniper.format_buying_options(item.get("buyingOptions", []))
                img = item.get("image", {}).get("imageUrl", "")
                print(f"🚨 OMEGA ${int(price)} | {title[:50]} | Feedback: {fb}")

                sniper.send_mobile_push(
                    title=f"🚨 OMEGA | {title}",
                    price_usd=price,
                    url=url,
                    image_url=img,
                    time_listed="Just now",
                    condition=item.get("condition", "Unknown"),
                    health_str=f"{health} | Feedback: {fb}",
                    options_str=opts,
                )
        except Exception as e:
            print(f"⚠️ Omega fast-lane error: {e}")

        time.sleep(12)

if __name__ == "__main__":
    run_omega_fast_lane()
