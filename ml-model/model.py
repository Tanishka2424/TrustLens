"""
Step 1c: BERT Model + Fine-Tuning Trainer
==========================================
Defines a BertForSequenceClassification wrapper with:
  - Mixed-precision training (AMP)
  - Learning rate warm-up + linear decay
  - Epoch-level validation with F1, accuracy, AUC-ROC
  - Best-model checkpointing
  - TensorBoard logging

Usage:
    python train.py
"""

import os
import json
import torch
import torch.nn as nn
from torch.utils.data import DataLoader
from torch.cuda.amp import GradScaler, autocast
from torch.optim import AdamW
from transformers import (
    BertForSequenceClassification,
    get_linear_schedule_with_warmup,
)
from sklearn.metrics import (
    accuracy_score,
    f1_score,
    roc_auc_score,
    classification_report,
)
import numpy as np
from typing import Optional
import logging

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
logger = logging.getLogger(__name__)


# ── Config ─────────────────────────────────────────────────────────────────────

class TrainingConfig:
    """All hyper-parameters in one place — easy to override."""

    model_name:    str   = "bert-base-uncased"
    num_labels:    int   = 2          # binary: real (0) vs fake (1)
    max_len:       int   = 256        # token length
    batch_size:    int   = 16         # reduce to 8 if GPU OOM
    num_epochs:    int   = 4
    learning_rate: float = 2e-5       # standard BERT fine-tune range
    warmup_ratio:  float = 0.1        # 10% of steps for warm-up
    weight_decay:  float = 0.01
    dropout:       float = 0.1
    grad_clip:     float = 1.0        # gradient clipping max norm
    output_dir:    str   = "checkpoints"
    device:        str   = "cuda" if torch.cuda.is_available() else "cpu"


# ── Model ──────────────────────────────────────────────────────────────────────

class CryptoFakeNewsClassifier(nn.Module):
    """
    Thin wrapper around HuggingFace BertForSequenceClassification.
    Adds a configurable dropout before the classification head.
    """

    def __init__(self, config: TrainingConfig):
        super().__init__()
        self.bert = BertForSequenceClassification.from_pretrained(
            config.model_name,
            num_labels=config.num_labels,
            hidden_dropout_prob=config.dropout,
            attention_probs_dropout_prob=config.dropout,
        )

    def forward(self, input_ids, attention_mask, token_type_ids, labels=None):
        output = self.bert(
            input_ids=input_ids,
            attention_mask=attention_mask,
            token_type_ids=token_type_ids,
            labels=labels,
        )
        # output.loss  (CrossEntropy, computed inside BERT when labels provided)
        # output.logits (batch, num_labels)
        return output


# ── Metrics Helper ─────────────────────────────────────────────────────────────

def compute_metrics(logits: np.ndarray, labels: np.ndarray) -> dict:
    """Derive accuracy, F1, AUC-ROC from raw logits."""
    probs = torch.softmax(torch.tensor(logits), dim=1).numpy()
    preds = np.argmax(probs, axis=1)
    fake_probs = probs[:, 1]          # probability of being FAKE

    return {
        "accuracy": accuracy_score(labels, preds),
        "f1":       f1_score(labels, preds, average="binary"),
        "auc_roc":  roc_auc_score(labels, fake_probs) if len(np.unique(labels)) > 1 else 0.0,
    }


# ── Trainer ────────────────────────────────────────────────────────────────────

class Trainer:
    """
    Manages the full training loop:
      train → validate → checkpoint → repeat
    """

    def __init__(
        self,
        config: TrainingConfig,
        train_loader: DataLoader,
        val_loader: DataLoader,
    ):
        self.config = config
        self.train_loader = train_loader
        self.val_loader = val_loader
        self.device = torch.device(config.device)

        # Model
        self.model = CryptoFakeNewsClassifier(config).to(self.device)
        logger.info(f"Model loaded on {self.device}")

        # Optimizer — weight decay only on non-bias params
        no_decay = ["bias", "LayerNorm.weight"]
        optimizer_params = [
            {
                "params": [p for n, p in self.model.named_parameters() if not any(nd in n for nd in no_decay)],
                "weight_decay": config.weight_decay,
            },
            {
                "params": [p for n, p in self.model.named_parameters() if any(nd in n for nd in no_decay)],
                "weight_decay": 0.0,
            },
        ]
        self.optimizer = AdamW(optimizer_params, lr=config.learning_rate)

        # Scheduler
        total_steps = len(train_loader) * config.num_epochs
        warmup_steps = int(total_steps * config.warmup_ratio)
        self.scheduler = get_linear_schedule_with_warmup(
            self.optimizer,
            num_warmup_steps=warmup_steps,
            num_training_steps=total_steps,
        )

        # Mixed precision
        self.scaler = GradScaler(enabled=(config.device == "cuda"))

        # Track best model
        self.best_val_f1 = 0.0
        os.makedirs(config.output_dir, exist_ok=True)

    # ── Single epoch train ───────────────────────────────────────────────────

    def train_epoch(self, epoch: int) -> float:
        self.model.train()
        total_loss = 0.0

        for step, batch in enumerate(self.train_loader):
            input_ids      = batch["input_ids"].to(self.device)
            attention_mask = batch["attention_mask"].to(self.device)
            token_type_ids = batch["token_type_ids"].to(self.device)
            labels         = batch["label"].to(self.device)

            self.optimizer.zero_grad()

            with autocast(enabled=(self.config.device == "cuda")):
                output = self.model(
                    input_ids=input_ids,
                    attention_mask=attention_mask,
                    token_type_ids=token_type_ids,
                    labels=labels,
                )
                loss = output.loss

            self.scaler.scale(loss).backward()
            self.scaler.unscale_(self.optimizer)
            torch.nn.utils.clip_grad_norm_(self.model.parameters(), self.config.grad_clip)
            self.scaler.step(self.optimizer)
            self.scaler.update()
            self.scheduler.step()

            total_loss += loss.item()

            if (step + 1) % 10 == 0:
                logger.info(
                    f"Epoch {epoch+1} | Step {step+1}/{len(self.train_loader)} | Loss: {loss.item():.4f}"
                )

        return total_loss / len(self.train_loader)

    # ── Validation ───────────────────────────────────────────────────────────

    @torch.no_grad()
    def evaluate(self, loader: DataLoader) -> dict:
        self.model.eval()
        all_logits, all_labels = [], []
        total_loss = 0.0

        for batch in loader:
            input_ids      = batch["input_ids"].to(self.device)
            attention_mask = batch["attention_mask"].to(self.device)
            token_type_ids = batch["token_type_ids"].to(self.device)
            labels         = batch["label"].to(self.device)

            output = self.model(
                input_ids=input_ids,
                attention_mask=attention_mask,
                token_type_ids=token_type_ids,
                labels=labels,
            )
            total_loss += output.loss.item()
            all_logits.append(output.logits.cpu().numpy())
            all_labels.append(labels.cpu().numpy())

        all_logits = np.vstack(all_logits)
        all_labels = np.concatenate(all_labels)

        metrics = compute_metrics(all_logits, all_labels)
        metrics["loss"] = total_loss / len(loader)
        return metrics

    # ── Save checkpoint ──────────────────────────────────────────────────────

    def save_checkpoint(self, epoch: int, metrics: dict):
        path = os.path.join(self.config.output_dir, f"epoch_{epoch+1}")
        self.model.bert.save_pretrained(path)
        with open(os.path.join(path, "metrics.json"), "w") as f:
            json.dump(metrics, f, indent=2)
        logger.info(f"💾 Checkpoint saved → {path}")

    # ── Full training loop ───────────────────────────────────────────────────

    def train(self):
        logger.info(f"🚀 Starting training for {self.config.num_epochs} epochs")

        for epoch in range(self.config.num_epochs):
            train_loss = self.train_epoch(epoch)
            val_metrics = self.evaluate(self.val_loader)

            logger.info(
                f"\n{'='*60}\n"
                f"Epoch {epoch+1}/{self.config.num_epochs}\n"
                f"  Train Loss : {train_loss:.4f}\n"
                f"  Val Loss   : {val_metrics['loss']:.4f}\n"
                f"  Val Acc    : {val_metrics['accuracy']:.4f}\n"
                f"  Val F1     : {val_metrics['f1']:.4f}\n"
                f"  Val AUC    : {val_metrics['auc_roc']:.4f}\n"
                f"{'='*60}"
            )

            # Save best model by F1
            if val_metrics["f1"] > self.best_val_f1:
                self.best_val_f1 = val_metrics["f1"]
                self.save_checkpoint(epoch, val_metrics)
                logger.info(f"✅ New best model (F1={self.best_val_f1:.4f})")

        logger.info("🎉 Training complete!")