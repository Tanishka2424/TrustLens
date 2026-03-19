"""
Step 1b: Preprocessing & Tokenization
======================================
Cleans raw news text and converts it into BERT-compatible token tensors.
Uses HuggingFace tokenizers — no manual vocab needed.
"""

import re
import torch
from torch.utils.data import Dataset
from transformers import BertTokenizer
import pandas as pd


# ── Text Cleaning ──────────────────────────────────────────────────────────────

def clean_text(text: str) -> str:
    """
    Basic text normalisation for crypto news:
      - Remove URLs
      - Remove excessive punctuation / emojis clusters
      - Collapse whitespace
      - Lowercase
    """
    if not isinstance(text, str):
        return ""

    # Remove URLs
    text = re.sub(r"http\S+|www\S+", "", text)

    # Remove ticker symbols like $BTC $ETH (keep word, drop $)
    text = re.sub(r"\$([A-Z]{2,10})", r"\1", text)

    # Remove special characters but keep sentence punctuation
    text = re.sub(r"[^\w\s.,!?'-]", " ", text)

    # Collapse whitespace
    text = re.sub(r"\s+", " ", text).strip()

    return text.lower()


def preprocess_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    """Apply cleaning to the entire dataframe."""
    df = df.copy()
    df["text"] = df["text"].apply(clean_text)
    # Drop rows that became empty after cleaning
    df = df[df["text"].str.len() > 10].reset_index(drop=True)
    return df


# ── PyTorch Dataset ────────────────────────────────────────────────────────────

class CryptoNewsDataset(Dataset):
    """
    Wraps a DataFrame into a PyTorch Dataset.
    Each item is a dict of BERT input tensors + the label.
    """

    def __init__(
        self,
        dataframe: pd.DataFrame,
        tokenizer: BertTokenizer,
        max_len: int = 256,
    ):
        self.data = dataframe.reset_index(drop=True)
        self.tokenizer = tokenizer
        self.max_len = max_len

    def __len__(self):
        return len(self.data)

    def __getitem__(self, idx):
        row = self.data.iloc[idx]
        text = str(row["text"])
        label = int(row["label"])

        encoding = self.tokenizer(
            text,
            add_special_tokens=True,       # [CLS] ... [SEP]
            max_length=self.max_len,
            padding="max_length",
            truncation=True,
            return_attention_mask=True,
            return_tensors="pt",           # Return PyTorch tensors
        )

        return {
            "input_ids":      encoding["input_ids"].squeeze(0),       # (max_len,)
            "attention_mask": encoding["attention_mask"].squeeze(0),  # (max_len,)
            "token_type_ids": encoding["token_type_ids"].squeeze(0),  # (max_len,)
            "label":          torch.tensor(label, dtype=torch.long),
        }


# ── Factory Helper ─────────────────────────────────────────────────────────────

def build_datasets(train_df, val_df, test_df, model_name: str = "bert-base-uncased", max_len: int = 256):
    """
    Loads tokenizer and creates Dataset objects for train/val/test.

    Args:
        train_df, val_df, test_df : pre-split DataFrames
        model_name : HuggingFace model identifier
        max_len    : token sequence length (256 is a good trade-off for news)

    Returns:
        (tokenizer, train_dataset, val_dataset, test_dataset)
    """
    print(f"⏳ Loading tokenizer: {model_name}")
    tokenizer = BertTokenizer.from_pretrained(model_name)

    # Clean text in all splits
    train_df = preprocess_dataframe(train_df)
    val_df   = preprocess_dataframe(val_df)
    test_df  = preprocess_dataframe(test_df)

    train_dataset = CryptoNewsDataset(train_df, tokenizer, max_len)
    val_dataset   = CryptoNewsDataset(val_df,   tokenizer, max_len)
    test_dataset  = CryptoNewsDataset(test_df,  tokenizer, max_len)

    print(f"✅ Datasets ready → Train: {len(train_dataset)} | Val: {len(val_dataset)} | Test: {len(test_dataset)}")
    return tokenizer, train_dataset, val_dataset, test_dataset


# ── Quick Sanity Check ─────────────────────────────────────────────────────────

if __name__ == "__main__":
    sample_texts = [
        "Bitcoin price surges 20% after ETF approval!",
        "SHOCKING: Elon Musk secretly controls all crypto markets!!!",
    ]
    sample_labels = [0, 1]

    df = pd.DataFrame({"text": sample_texts, "label": sample_labels})
    cleaned = preprocess_dataframe(df)
    print("Cleaned texts:")
    print(cleaned)

    tokenizer = BertTokenizer.from_pretrained("bert-base-uncased")
    ds = CryptoNewsDataset(cleaned, tokenizer, max_len=64)
    item = ds[0]
    print(f"\nSample item keys: {list(item.keys())}")
    print(f"input_ids shape: {item['input_ids'].shape}")
    print(f"label: {item['label']}")