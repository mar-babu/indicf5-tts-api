FROM python:3.11-slim AS base
WORKDIR /app

# System deps for audio libs and f5-tts (which installs from git)
RUN apt-get update && apt-get install -y \
    libsndfile1 \
    ffmpeg \
    git \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --default-timeout=1000 torch==2.2.2 torchaudio==2.2.2 --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir --default-timeout=1000 -r requirements.txt \
    && pip install --no-cache-dir transformers==4.40.0

COPY . .

# Pre-download model at build time (optional — or download at startup via lifespan)
# RUN python -c "from huggingface_hub import snapshot_download; snapshot_download('ai4bharat/IndicF5', local_dir='model_cache')"

EXPOSE 8001

# workers=1 is intentional — single GPU process prevents OOM.
# IndicF5 loads the entire model into VRAM; multiple workers would each
# claim their own copy and exhaust GPU memory on any consumer-grade card.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]
