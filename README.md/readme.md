# Crypto Fake News Detector

A full-stack AI-powered fake news detection system for crypto/Web3 news.

## Project Structure

```
crypto-fakenews-detector/
├── ml-model/               # BERT fine-tuning + FastAPI ML service
│   ├── data/               # Raw and processed datasets
│   ├── src/
│   │   ├── dataset.py      # Dataset loading & preprocessing
│   │   ├── model.py        # BERT model definition
│   │   ├── train.py        # Training pipeline
│   │   ├── evaluate.py     # Evaluation metrics
│   │   └── predict.py      # Inference utility
│   ├── api/
│   │   └── main.py         # FastAPI prediction service
│   ├── saved_model/        # Fine-tuned model weights (gitignored)
│   └── requirements.txt
│
├── backend/                # Node.js Express API
│   ├── src/
│   │   ├── config/         # DB and environment config
│   │   ├── models/         # Mongoose schemas
│   │   ├── routes/         # Express route handlers
│   │   ├── controllers/    # Business logic
│   │   ├── services/       # ML API calls, scoring logic
│   │   └── middleware/     # Auth, validation
│   ├── app.js
│   └── package.json
│
└── frontend/               # React UI
    ├── src/
    │   ├── components/
    │   ├── pages/
    │   └── services/       # API calls
    └── package.json
```

## Setup Instructions

### Step 1 — ML Model Training
```bash
cd ml-model
pip install -r requirements.txt
python src/train.py
```

### Step 2 — Start ML API
```bash
cd ml-model
uvicorn api.main:app --reload --port 8000
```

### Step 3 — Start Backend
```bash
cd backend
npm install
npm run dev
```

### Step 4 — Start Frontend
```bash
cd frontend
npm install
npm start
```