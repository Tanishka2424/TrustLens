"""
Step 2b: Image OCR
===================
Extracts text from uploaded news screenshots or image URLs.
Pipeline:
  1. Load image (bytes or URL)
  2. Pre-process for OCR (grayscale, denoise, threshold)
  3. Run Tesseract OCR
  4. Clean extracted text
  5. Return clean text → feed to BERT model

Dependencies:
  pip install pytesseract Pillow opencv-python-headless httpx
  apt-get install -y tesseract-ocr tesseract-ocr-eng
"""
import re
import io
import logging
from pathlib import Path

import httpx
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance

try:
    import pytesseract
    TESSERACT_AVAILABLE = True
    default_tesseract_path = Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe")
    if default_tesseract_path.exists():
        pytesseract.pytesseract.tesseract_cmd = str(default_tesseract_path)
except ImportError:
    TESSERACT_AVAILABLE = False
    logging.warning("pytesseract not installed — OCR disabled")

logger = logging.getLogger(__name__)

# Max image dimension to avoid huge processing times
MAX_DIM = 2400


# ── Image Pre-processing ───────────────────────────────────────────────────────

def preprocess_image(img: Image.Image) -> Image.Image:
    """
    Improve OCR accuracy:
      1. Convert to grayscale
      2. Resize if too small (OCR needs ~150+ DPI equivalent)
      3. Sharpen
      4. Adaptive threshold (binarise)
    """
    # Convert to grayscale
    img = img.convert("L")

    # Upscale small images (helps Tesseract)
    w, h = img.size
    if max(w, h) < 800:
        scale = 800 / max(w, h)
        img = img.resize((int(w * scale), int(h * scale)), Image.LANCZOS)

    # Cap very large images
    w, h = img.size
    if max(w, h) > MAX_DIM:
        scale = MAX_DIM / max(w, h)
        img = img.resize((int(w * scale), int(h * scale)), Image.LANCZOS)

    # Sharpen
    img = img.filter(ImageFilter.SHARPEN)

    # Increase contrast
    img = ImageEnhance.Contrast(img).enhance(2.0)

    return img


# ── OCR ───────────────────────────────────────────────────────────────────────

def extract_text_from_image(img: Image.Image) -> str:
    """Run Tesseract on a PIL Image and return cleaned text."""
    if not TESSERACT_AVAILABLE:
        raise RuntimeError("pytesseract is not installed. Run: pip install pytesseract")

    processed = preprocess_image(img)

    # Tesseract config: page segmentation mode 3 (fully automatic)
    custom_config = r"--oem 3 --psm 3 -l eng"
    raw_text = pytesseract.image_to_string(processed, config=custom_config)

    return clean_ocr_text(raw_text)


def clean_ocr_text(text: str) -> str:
    """Remove OCR artifacts and normalise whitespace."""
    if not text:
        return ""

    # Remove non-printable characters
    text = re.sub(r"[^\x20-\x7E\n]", " ", text)

    # Collapse multiple spaces/newlines
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)

    # Remove lines that are just punctuation/symbols (common OCR noise)
    lines = [ln for ln in text.splitlines() if len(re.sub(r"[^a-zA-Z0-9]", "", ln)) > 2]
    text = "\n".join(lines).strip()

    return text[:5000]  # cap for BERT


# ── Load from Bytes ────────────────────────────────────────────────────────────

def image_from_bytes(data: bytes) -> Image.Image:
    """Load PIL Image from raw bytes."""
    return Image.open(io.BytesIO(data))


async def image_from_url(url: str, timeout: int = 15) -> Image.Image:
    """Download an image from a URL and return a PIL Image."""
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
        r = await client.get(url)
        r.raise_for_status()
        return Image.open(io.BytesIO(r.content))


# ── Full Pipeline ──────────────────────────────────────────────────────────────

async def ocr_from_url(image_url: str) -> dict:
    """Download image and OCR it. Returns same shape as scraper result."""
    try:
        img = await image_from_url(image_url)
        text = extract_text_from_image(img)
        if len(text.strip()) < 20:
            return {"success": False, "text": "", "error": "OCR yielded no readable text"}
        return {"success": True, "text": text, "error": None}
    except Exception as e:
        logger.error(f"OCR error: {e}")
        return {"success": False, "text": "", "error": str(e)}


def ocr_from_bytes(data: bytes) -> dict:
    """OCR from raw uploaded file bytes."""
    try:
        img = image_from_bytes(data)
        text = extract_text_from_image(img)
        if len(text.strip()) < 20:
            return {"success": False, "text": "", "error": "OCR yielded no readable text"}
        return {"success": True, "text": text, "error": None}
    except Exception as e:
        logger.error(f"OCR error: {e}")
        return {"success": False, "text": "", "error": str(e)}
