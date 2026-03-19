import os
import time
import logging
from contextlib import asynccontextmanager
from typing import Optional

import torch
import torch.nn.functional as F
from fastapi import FastAPI, HTTPException, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator
from transformers import BertForSequenceClassification, BertTokenizer

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger(__name__)

MODEL_DIR = os.getenv("MODEL_DIR", "../ml-model/checkpoints/best_model")
DEVICE    = "cuda" if torch.cuda.is_available() else "cpu"
MAX_LEN   = int(os.getenv("MAX_LEN", "256"))
THRESHOLD = float(os.getenv("FAKE_THRESHOLD", "0.5"))


class ModelManager:
    tokenizer: Optional[BertTokenizer] = None
    model: Optional[BertForSequenceClassification] = None
    device: torch.device = torch.device(DEVICE)

    @classmethod
    def load(cls):
        if os.path.exists(MODEL_DIR):
            model_id = MODEL_DIR
            logger.info(f"Loading fine-tuned model from {model_id}")
        else:
            model_id = "bert-base-uncased"
            logger.warning(f"Model not found at {MODEL_DIR} — using base BERT (dev mode)")

        cls.tokenizer = BertTokenizer.from_pretrained(model_id)
        cls.model = BertForSequenceClassification.from_pretrained(
            model_id, num_labels=2, ignore_mismatched_sizes=True,
        )
        cls.model.to(cls.device)
        cls.model.eval()
        logger.info(f"✅ Model ready on {cls.device}")

    @classmethod
    def predict(cls, text: str) -> dict:
        if cls.model is None:
            raise RuntimeError("Model not loaded")

        enc = cls.tokenizer(
            text,
            add_special_tokens=True,
            max_length=MAX_LEN,
            padding="max_length",
            truncation=True,
            return_attention_mask=True,
            return_tensors="pt",
        )

        with torch.no_grad():
            out = cls.model(
                input_ids=enc["input_ids"].to(cls.device),
                attention_mask=enc["attention_mask"].to(cls.device),
                token_type_ids=enc["token_type_ids"].to(cls.device),
            )

        probs     = F.softmax(out.logits, dim=1).cpu().numpy()[0]
        fake_prob = float(probs[1])
        real_prob = float(probs[0])

        return {
            "fake_probability": round(fake_prob, 4),
            "real_probability": round(real_prob, 4),
            "prediction":       "fake" if fake_prob >= THRESHOLD else "real",
            "confidence":       round(max(fake_prob, real_prob), 4),
        }


@asynccontextmanager
async def lifespan(app: FastAPI):
    ModelManager.load()
    yield
    logger.info("ML API shutting down")


app = FastAPI(
    title="CryptoTruth ML API",
    description="BERT fake-news classifier",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class TextRequest(BaseModel):
    text: str = Field(..., min_length=10, max_length=5000)

    @field_validator("text")
    @classmethod
    def strip(cls, v):
        return v.strip()


class UrlRequest(BaseModel):
    url: str


class BatchRequest(BaseModel):
    texts: list[str] = Field(..., max_length=50)


def _resp(pred: dict, latency: float, text: str = None) -> dict:
    r = {**pred, "latency_ms": round(latency * 1000, 2)}
    if text:
        r["extracted_text"] = text[:500] + "..." if len(text) > 500 else text
    return r


@app.get("/health")
def health():
    return {
        "status":      "ok",
        "device":      DEVICE,
        "model_ready": ModelManager.model is not None,
    }


@app.post("/predict")
def predict_text(payload: TextRequest):
    t0 = time.perf_counter()
    try:
        result = ModelManager.predict(payload.text)
        return _resp(result, time.perf_counter() - t0)
    except Exception as e:
        logger.error(f"Predict error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/predict/url")
async def predict_url(payload: UrlRequest):
    try:
        from scraper import fetch_article_text
    except ImportError:
        raise HTTPException(status_code=500, detail="scraper.py not found")
    t0 = time.perf_counter()
    scraped = await fetch_article_text(payload.url)
    if not scraped["success"]:
        raise HTTPException(status_code=422, detail=f"Scrape failed: {scraped['error']}")
    try:
        result = ModelManager.predict(scraped["text"])
        return {**_resp(result, time.perf_counter() - t0, scraped["text"]), "title": scraped.get("title"), "domain": scraped.get("domain"), "url": scraped["url"]}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/predict/image")
async def predict_image(file: UploadFile = File(...)):
    try:
        from ocr import ocr_from_bytes
    except ImportError:
        raise HTTPException(status_code=500, detail="ocr.py not found or pytesseract not installed")
    allowed = {"image/jpeg", "image/png", "image/webp"}
    if file.content_type not in allowed:
        raise HTTPException(status_code=415, detail=f"Unsupported type: {file.content_type}")
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image too large (max 10MB)")
    t0 = time.perf_counter()
    ocr = ocr_from_bytes(data)
    if not ocr["success"]:
        raise HTTPException(status_code=422, detail=f"OCR failed: {ocr['error']}")
    try:
        result = ModelManager.predict(ocr["text"])
        return _resp(result, time.perf_counter() - t0, ocr["text"])
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/predict/batch")
def predict_batch(payload: BatchRequest):
    results = []
    for text in payload.texts:
        t0 = time.perf_counter()
        try:
            results.append(_resp(ModelManager.predict(text[:5000]), time.perf_counter() - t0))
        except Exception as e:
            results.append({"error": str(e)})
    return {"results": results, "count": len(results)}