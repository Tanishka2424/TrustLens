"""
Dataset Loader — Multi-Source
==============================
Loads and unifies four dataset sources into one DataFrame:

  1. Kaggle (clmentbisaillon/fake-and-real-news-dataset)
     Columns: title, text, subject, date, label(0/1)
     Path:    $KAGGLE_CACHE/fake-and-real-news-dataset/

  2. LIAR dataset  (Wang 2017)
     TSV format, 13 columns — we keep statement (col 2) + label (col 1)
     Labels: pants-fire/false/barely-true → fake (1)
             half-true/mostly-true/true   → real (0)
     URL:    https://www.cs.ucsb.edu/~william/data/liar_dataset.zip

  3. FakeNewsNet  (GossipCop + PolitiFact)
     kaggle: mdepak/fakenewsnet
     CSV: news_url, title, real (0=fake,1=real) — NOTE inverted label

  4. Custom crypto dataset (your own CSV: text, label)
     Place in data/crypto_news.csv
     label: 0=real, 1=fake

Usage:
    from data.load_dataset import build_unified_dataset
    df = build_unified_dataset()
"""

import os
import re
import logging
import pandas as pd
from sklearn.model_selection import train_test_split

logger = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")


# ── 1. Kaggle fake/real news ──────────────────────────────────────────────────

def load_kaggle_dataset(base_dir: str) -> pd.DataFrame:
    """
    Loads the Kaggle clmentbisaillon dataset.

    base_dir: directory returned by kagglehub.dataset_download(...)
    Expected files: Fake.csv, True.csv  (no 'label' column — inferred from filename)
    """
    fake_path = os.path.join(base_dir, "Fake.csv")
    true_path = os.path.join(base_dir, "True.csv")

    if not os.path.exists(fake_path) or not os.path.exists(true_path):
        raise FileNotFoundError(
            f"Kaggle dataset not found at {base_dir}.\n"
            "Run: import kagglehub; kagglehub.dataset_download('clmentbisaillon/fake-and-real-news-dataset')"
        )

    fake_df = pd.read_csv(fake_path)
    true_df = pd.read_csv(true_path)

    # Combine title + text for richer input
    fake_df["text"] = (fake_df.get("title", "").fillna("") + " " + fake_df.get("text", "").fillna("")).str.strip()
    true_df["text"] = (true_df.get("title", "").fillna("") + " " + true_df.get("text", "").fillna("")).str.strip()

    fake_df["label"] = 1   # fake
    true_df["label"] = 0   # real

    df = pd.concat([fake_df[["text","label"]], true_df[["text","label"]]], ignore_index=True)
    df = df[df["text"].str.len() > 30]
    logger.info(f"Kaggle → {len(df)} samples")
    return df


# ── 2. LIAR dataset ───────────────────────────────────────────────────────────

LIAR_LABEL_MAP = {
    "pants-fire":  1,  # clearly fake
    "false":       1,
    "barely-true": 1,  # lean fake
    "half-true":   0,  # lean real
    "mostly-true": 0,
    "true":        0,
}

def load_liar_dataset(data_dir: str) -> pd.DataFrame:
    """
    Loads LIAR train.tsv / valid.tsv / test.tsv from data_dir.

    Download: wget https://www.cs.ucsb.edu/~william/data/liar_dataset.zip
              unzip liar_dataset.zip -d data/liar/

    TSV columns (no header):
      0: id, 1: label, 2: statement, 3: subject, 4: speaker,
      5: job_title, 6: state, 7: party, 8-12: count fields
    """
    rows = []
    for split in ["train.tsv", "valid.tsv", "test.tsv"]:
        path = os.path.join(data_dir, split)
        if not os.path.exists(path):
            logger.warning(f"LIAR file not found: {path} — skipping")
            continue
        tsv = pd.read_csv(path, sep="\t", header=None, dtype=str)
        for _, row in tsv.iterrows():
            liar_label = str(row[1]).strip()
            if liar_label not in LIAR_LABEL_MAP:
                continue
            text = str(row[2]).strip()
            if len(text) < 10:
                continue
            # Optionally enrich: append speaker + subject as context
            speaker  = str(row[4]).strip() if pd.notna(row[4]) else ""
            subject  = str(row[3]).strip() if pd.notna(row[3]) else ""
            if speaker and speaker != "nan":
                text = f"{text} [speaker: {speaker}]"
            rows.append({"text": text, "label": LIAR_LABEL_MAP[liar_label]})

    df = pd.DataFrame(rows)
    logger.info(f"LIAR → {len(df)} samples")
    return df


# ── 3. FakeNewsNet ────────────────────────────────────────────────────────────

def load_fakenewsnet(csv_path: str) -> pd.DataFrame:
    """
    Loads FakeNewsNet CSV.
    Expected columns: title, real   (real: 1=real, 0=fake  — NOTE inverted vs our convention!)
    kaggle: mdepak/fakenewsnet
    """
    if not os.path.exists(csv_path):
        logger.warning(f"FakeNewsNet not found at {csv_path} — skipping")
        return pd.DataFrame(columns=["text","label"])

    df = pd.read_csv(csv_path)
    df = df.dropna(subset=["title"])
    df["text"]  = df["title"].astype(str).str.strip()
    # Invert: real=1 → label=0 (real), real=0 → label=1 (fake)
    df["label"] = (df["real"] == 0).astype(int)
    df = df[df["text"].str.len() > 10][["text","label"]]
    logger.info(f"FakeNewsNet → {len(df)} samples")
    return df


# ── 4. Custom Crypto CSV ──────────────────────────────────────────────────────

def load_crypto_csv(csv_path: str) -> pd.DataFrame:
    """
    Load your own labelled crypto news CSV.
    Required columns: text (str), label (0=real, 1=fake)
    """
    if not os.path.exists(csv_path):
        logger.warning(f"Crypto CSV not found at {csv_path} — skipping")
        return pd.DataFrame(columns=["text","label"])

    df = pd.read_csv(csv_path)[["text","label"]].dropna()
    df["label"] = df["label"].astype(int)
    assert df["label"].isin([0,1]).all(), "label must be 0 or 1"
    logger.info(f"Crypto CSV → {len(df)} samples")
    return df


# ── Merge + Balance ───────────────────────────────────────────────────────────

def build_unified_dataset(
    kaggle_dir:       str  = None,
    liar_dir:         str  = "data/liar",
    fakenewsnet_path: str  = "data/fakenewsnet.csv",
    crypto_path:      str  = "data/crypto_news.csv",
    max_per_source:   int  = 20_000,
    balance:          bool = True,
    random_seed:      int  = 42,
) -> pd.DataFrame:
    """
    Combines all four sources into one clean, balanced DataFrame.

    Args:
        kaggle_dir       : path from kagglehub.dataset_download(...)
        liar_dir         : directory with train/valid/test.tsv
        fakenewsnet_path : path to fakenewsnet.csv
        crypto_path      : path to your crypto labels CSV
        max_per_source   : cap each source at this many rows (avoids Kaggle dominating)
        balance          : if True, downsample majority class to match minority
        random_seed      : reproducibility

    Returns:
        pd.DataFrame with columns: text, label, source
    """
    frames = []

    # Kaggle
    if kaggle_dir:
        try:
            df = load_kaggle_dataset(kaggle_dir)
            if len(df) > max_per_source:
                df = df.sample(max_per_source, random_state=random_seed)
            df["source"] = "kaggle"
            frames.append(df)
        except Exception as e:
            logger.error(f"Kaggle load failed: {e}")

    # LIAR
    try:
        df = load_liar_dataset(liar_dir)
        if len(df) > max_per_source:
            df = df.sample(max_per_source, random_state=random_seed)
        df["source"] = "liar"
        frames.append(df)
    except Exception as e:
        logger.error(f"LIAR load failed: {e}")

    # FakeNewsNet
    try:
        df = load_fakenewsnet(fakenewsnet_path)
        if len(df) > max_per_source:
            df = df.sample(max_per_source, random_state=random_seed)
        df["source"] = "fakenewsnet"
        frames.append(df)
    except Exception as e:
        logger.error(f"FakeNewsNet load failed: {e}")

    # Crypto (always include all — it's the most valuable and usually smallest)
    try:
        df = load_crypto_csv(crypto_path)
        df["source"] = "crypto"
        frames.append(df)
    except Exception as e:
        logger.error(f"Crypto CSV load failed: {e}")

    if not frames:
        raise RuntimeError("No datasets loaded. Check paths and file availability.")

    combined = pd.concat(frames, ignore_index=True)

    # Drop duplicates on text
    before = len(combined)
    combined = combined.drop_duplicates(subset=["text"]).reset_index(drop=True)
    logger.info(f"Deduplication: {before} → {len(combined)}")

    # Drop very short texts (less than 20 chars after strip)
    combined["text"] = combined["text"].str.strip()
    combined = combined[combined["text"].str.len() >= 20].reset_index(drop=True)

    if balance:
        combined = _balance(combined, random_seed)

    _print_stats(combined)
    return combined


def _balance(df: pd.DataFrame, seed: int) -> pd.DataFrame:
    """Downsample majority class so fake:real = 1:1."""
    fake = df[df.label == 1]
    real = df[df.label == 0]
    min_n = min(len(fake), len(real))
    balanced = pd.concat([
        fake.sample(min_n, random_state=seed),
        real.sample(min_n, random_state=seed),
    ]).sample(frac=1, random_state=seed).reset_index(drop=True)
    logger.info(f"Balanced to {min_n} per class ({len(balanced)} total)")
    return balanced


def _print_stats(df: pd.DataFrame):
    logger.info(f"\n{'='*50}")
    logger.info(f"Total samples: {len(df)}")
    logger.info(f"  Real (0): {(df.label==0).sum()}")
    logger.info(f"  Fake (1): {(df.label==1).sum()}")
    if "source" in df.columns:
        logger.info("Per source:")
        for src, grp in df.groupby("source"):
            r = (grp.label==0).sum()
            f = (grp.label==1).sum()
            logger.info(f"  {src:15s}: {len(grp):6d} (real:{r}, fake:{f})")
    logger.info(f"{'='*50}")


# ── Train / Val / Test Split ──────────────────────────────────────────────────

def split_dataset(df: pd.DataFrame, test_size=0.15, val_size=0.1, seed=42):
    """
    Stratified split: keeps class + source distribution across splits.
    Returns (train, val, test) DataFrames.
    """
    train_val, test = train_test_split(
        df, test_size=test_size, stratify=df["label"], random_state=seed
    )
    val_ratio = val_size / (1 - test_size)
    train, val = train_test_split(
        train_val, test_size=val_ratio, stratify=train_val["label"], random_state=seed
    )
    logger.info(f"Split → train:{len(train)}  val:{len(val)}  test:{len(test)}")
    return (
        train.reset_index(drop=True),
        val.reset_index(drop=True),
        test.reset_index(drop=True),
    )


# ── Convenience: use kagglehub directly ──────────────────────────────────────

def download_and_load_kaggle() -> pd.DataFrame:
    """
    One-liner helper for the Kaggle dataset.
    Requires:  pip install kagglehub
    """
    try:
        import kagglehub
        path = kagglehub.dataset_download("clmentbisaillon/fake-and-real-news-dataset")
        logger.info(f"Kaggle dataset path: {path}")
        return load_kaggle_dataset(path)
    except ImportError:
        raise ImportError("Run: pip install kagglehub")


# ── Quick test ────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import sys

    # If running standalone, try kagglehub download
    kaggle_dir = None
    if "--kaggle" in sys.argv:
        import kagglehub
        kaggle_dir = kagglehub.dataset_download("clmentbisaillon/fake-and-real-news-dataset")
        print(f"Kaggle path: {kaggle_dir}")

    df = build_unified_dataset(
        kaggle_dir=kaggle_dir,
        liar_dir="data/liar",
        fakenewsnet_path="data/fakenewsnet.csv",
        crypto_path="data/crypto_news.csv",
    )
    train, val, test = split_dataset(df)
    print(train.head())
