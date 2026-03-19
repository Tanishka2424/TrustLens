"""
Step 2a: URL Scraper
=====================
Fetches and extracts clean article text from a news URL.
Used by the FastAPI service when users submit a URL instead of raw text.

Libraries:
  - httpx       : async HTTP client (faster than requests)
  - newspaper4k : article extraction (successor to newspaper3k)
  - readability : fallback DOM cleaner
  - trafilatura : secondary fallback (very robust)
"""

import re
import logging
from urllib.parse import urlparse

import httpx
import trafilatura
from trafilatura.settings import use_config

logger = logging.getLogger(__name__)

# Trafilatura config — prefer main content, skip ads/nav
_TRAF_CONFIG = use_config()
_TRAF_CONFIG.set("DEFAULT", "EXTRACTION_TIMEOUT", "0")


# ── Scrape ─────────────────────────────────────────────────────────────────────

async def fetch_article_text(url: str, timeout: int = 15) -> dict:
    """
    Fetch a URL and extract its main article text.

    Returns:
        {
          "url": str,
          "title": str | None,
          "text": str,           # main article body
          "domain": str,
          "success": bool,
          "error": str | None,
        }
    """
    domain = urlparse(url).netloc.replace("www.", "")

    try:
        async with httpx.AsyncClient(
            follow_redirects=True,
            timeout=timeout,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (compatible; CryptoTruthBot/1.0; "
                    "+https://cryptotruth.io/bot)"
                )
            },
        ) as client:
            response = await client.get(url)
            response.raise_for_status()
            html = response.text

        # Primary extraction: trafilatura (best for news sites)
        text = trafilatura.extract(
            html,
            config=_TRAF_CONFIG,
            include_comments=False,
            include_tables=False,
            favor_precision=True,
        )

        # Fallback: raw text scrub from HTML
        if not text or len(text.strip()) < 100:
            text = _fallback_extract(html)

        if not text or len(text.strip()) < 50:
            return _error_result(url, domain, "Could not extract article text — page may be paywalled or JS-rendered")

        # Extract title from <title> tag
        title_match = re.search(r"<title[^>]*>(.*?)</title>", html, re.IGNORECASE | re.DOTALL)
        title = title_match.group(1).strip() if title_match else None
        title = re.sub(r"\s+", " ", title) if title else None

        return {
            "url":     url,
            "title":   title,
            "text":    text.strip()[:5000],  # cap at 5000 chars for BERT
            "domain":  domain,
            "success": True,
            "error":   None,
        }

    except httpx.TimeoutException:
        return _error_result(url, domain, f"Request timed out after {timeout}s")
    except httpx.HTTPStatusError as e:
        return _error_result(url, domain, f"HTTP {e.response.status_code}")
    except Exception as e:
        logger.error(f"Scrape error for {url}: {e}")
        return _error_result(url, domain, str(e))


def _fallback_extract(html: str) -> str:
    """Strip HTML tags and return raw text."""
    text = re.sub(r"<script[^>]*>.*?</script>", "", html, flags=re.DOTALL)
    text = re.sub(r"<style[^>]*>.*?</style>",  "", text, flags=re.DOTALL)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()[:5000]


def _error_result(url, domain, error):
    return {"url": url, "title": None, "text": "", "domain": domain, "success": False, "error": error}


# ── Crypto Domain Allowlist (optional safety check) ───────────────────────────

KNOWN_CRYPTO_DOMAINS = {
    "coindesk.com", "cointelegraph.com", "decrypt.co", "theblock.co",
    "cryptonews.com", "bitcoinist.com", "newsbtc.com", "cryptopotato.com",
    "beincrypto.com", "ambcrypto.com", "cryptoslate.com", "u.today",
    "coinpedia.org", "cryptobriefing.com", "dailyhodl.com",
    # General finance that covers crypto
    "reuters.com", "bloomberg.com", "ft.com", "wsj.com", "cnbc.com",
    "forbes.com", "businessinsider.com",
}

def is_crypto_domain(url: str) -> bool:
    domain = urlparse(url).netloc.replace("www.", "")
    return any(domain.endswith(d) for d in KNOWN_CRYPTO_DOMAINS)
