"""
train.py — Unified Entry Point
================================
Supports two training strategies:

  Strategy A (default): Single-pass training on merged dataset
    python train.py --kaggle

  Strategy B: Two-pass domain adaptation
    Pass 1: python train.py --kaggle --pass1
    Pass 2: python train.py --crypto-only --checkpoint checkpoints/best_model --pass2

Pass 2 loads the Pass 1 checkpoint and continues training ONLY on
the crypto dataset with a lower learning rate, preserving general
fake-news knowledge while adapting to crypto language.
"""

import argparse
import os
import torch
from torch.utils.data import DataLoader

from data.load_dataset import build_unified_dataset, split_dataset, load_crypto_csv
from preprocessing import build_datasets
from model import TrainingConfig, Trainer
import logging

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger(__name__)


def parse_args():
    p = argparse.ArgumentParser()
    # Dataset sources
    p.add_argument("--kaggle",           action="store_true", help="Download & use Kaggle dataset")
    p.add_argument("--kaggle-dir",       type=str, default=None)
    p.add_argument("--liar-dir",         type=str, default="data/liar")
    p.add_argument("--fakenewsnet",      type=str, default="data/fakenewsnet.csv")
    p.add_argument("--crypto-csv",       type=str, default="data/crypto_news.csv")
    p.add_argument("--crypto-only",      action="store_true", help="Train only on crypto CSV (pass 2)")
    p.add_argument("--max-per-source",   type=int, default=20_000)
    # Training
    p.add_argument("--epochs",           type=int, default=4)
    p.add_argument("--batch-size",       type=int, default=16)
    p.add_argument("--max-len",          type=int, default=256)
    p.add_argument("--lr",               type=float, default=2e-5)
    p.add_argument("--output-dir",       type=str, default="checkpoints")
    # Two-pass
    p.add_argument("--checkpoint",       type=str, default=None, help="Load from checkpoint (pass 2)")
    p.add_argument("--pass1",            action="store_true")
    p.add_argument("--pass2",            action="store_true")
    return p.parse_args()


def main():
    args = parse_args()

    # ── 1. Load Dataset ──────────────────────────────────────────────────────
    if args.crypto_only:
        logger.info("Mode: Crypto-only (domain adaptation pass 2)")
        df = load_crypto_csv(args.crypto_csv)
        if len(df) == 0:
            raise ValueError(f"No data found at {args.crypto_csv}")
    else:
        kaggle_dir = None
        if args.kaggle:
            import kagglehub
            kaggle_dir = args.kaggle_dir or kagglehub.dataset_download(
                "clmentbisaillon/fake-and-real-news-dataset"
            )
            logger.info(f"Kaggle path: {kaggle_dir}")

        df = build_unified_dataset(
            kaggle_dir=kaggle_dir,
            liar_dir=args.liar_dir,
            fakenewsnet_path=args.fakenewsnet,
            crypto_path=args.crypto_csv,
            max_per_source=args.max_per_source,
        )

    train_df, val_df, test_df = split_dataset(df)

    # ── 2. Tokenize ──────────────────────────────────────────────────────────
    # Pass 2: load tokenizer from checkpoint directory
    model_name = args.checkpoint if (args.pass2 and args.checkpoint) else "bert-base-uncased"
    tokenizer, train_ds, val_ds, test_ds = build_datasets(
        train_df, val_df, test_df, model_name=model_name, max_len=args.max_len
    )

    train_loader = DataLoader(train_ds, batch_size=args.batch_size, shuffle=True,  num_workers=0, pin_memory=True)
    val_loader   = DataLoader(val_ds,   batch_size=args.batch_size, shuffle=False, num_workers=0, pin_memory=True)
    test_loader  = DataLoader(test_ds,  batch_size=args.batch_size, shuffle=False, num_workers=0, pin_memory=True)

    # ── 3. Configure ─────────────────────────────────────────────────────────
    config = TrainingConfig()
    config.model_name    = model_name
    config.num_epochs    = args.epochs
    config.batch_size    = args.batch_size
    config.max_len       = args.max_len
    # Pass 2: use lower LR to avoid catastrophic forgetting
    config.learning_rate = 5e-6 if args.pass2 else args.lr
    config.output_dir    = args.output_dir

    if args.pass1:
        config.output_dir = os.path.join(args.output_dir, "pass1")
    elif args.pass2:
        config.output_dir = os.path.join(args.output_dir, "pass2")

    # ── 4. Train ─────────────────────────────────────────────────────────────
    trainer = Trainer(config, train_loader, val_loader)
    trainer.train()

    # ── 5. Test Evaluation ───────────────────────────────────────────────────
    logger.info("\n📊 Test set evaluation...")
    test_metrics = trainer.evaluate(test_loader)
    logger.info(
        f"\n{'='*55}\n"
        f"TEST RESULTS\n"
        f"  Accuracy : {test_metrics['accuracy']:.4f}\n"
        f"  F1 Score : {test_metrics['f1']:.4f}\n"
        f"  AUC-ROC  : {test_metrics['auc_roc']:.4f}\n"
        f"{'='*55}"
    )

    # ── 6. Save tokenizer with best model ────────────────────────────────────
    best_dir = os.path.join(config.output_dir, f"epoch_{config.num_epochs}")
    tokenizer.save_pretrained(best_dir)
    logger.info(f"✅ Tokenizer saved to {best_dir}")

    # Symlink best_model → latest checkpoint for easy FastAPI loading
    symlink = os.path.join(args.output_dir, "best_model")
    if os.path.islink(symlink):
        os.remove(symlink)
    os.symlink(os.path.abspath(best_dir), symlink)
    logger.info(f"🔗 best_model → {best_dir}")


if __name__ == "__main__":
    main()

