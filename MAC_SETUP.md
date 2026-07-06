# Mac (Apple Silicon M1/M2/M3) Setup Guide

This guide is specifically for setting up the IndicF5 TTS API on a Mac with Apple Silicon (M1/M2/M3). 

There are two ways to run this project on your Mac:
1. **Docker Desktop (Easiest)**: Runs everything in containers. Great for quick testing.
2. **Native MPS (Fastest)**: Runs the inference sidecar directly on your Mac to utilize Apple's Metal Performance Shaders (MPS) for GPU acceleration.

| Method | Approx. inference time (10s Bengali text) | Setup Complexity |
|--------|------------------------------------------|------------------|
| Docker Desktop (Emulation) | 60–120 seconds | Very Easy |
| Native MPS (Homebrew) | 8–20 seconds | Moderate |

---

## Option 1: Docker Desktop (The Easiest Way)

Since you are on a fresh Mac and already have Homebrew, installing Docker is just one command. This will run MongoDB, Redis, the Node API, and the Python sidecar all automatically.

### Step 1: Install Docker Desktop
Run this command in your terminal:
```bash
brew install --cask docker
```

### Step 2: Launch Docker
1. Open your **Applications** folder (or press `Cmd + Space` for Spotlight).
2. Find and open **Docker**.
3. Accept the terms and click **Finish** (it may ask for your Mac password to install networking components).
4. Look at the top right of your Mac menu bar. You will see a whale icon with boxes stacking on it. Wait until the boxes stop moving and it says "Docker Desktop is running".

### Step 3: Run the Project
Open your terminal, navigate to the project folder (`indicf5-tts-api`), and run:
```bash
docker compose up --build
```
*Note: The first time you run this, it will take several minutes to download the base images and the ~2.5GB IndicF5 model. You will see a log line saying "IndicF5 model loaded successfully" when it's ready.*

### Step 4: Test it
Open a new terminal window and run a health check:
```bash
curl http://localhost:3000/api/v1/health
```

*(To stop the server, go back to the terminal running Docker and press `Ctrl + C`)*

---

## Option 2: Native MPS Acceleration (The Fast Way)

If you find Docker too slow for TTS generation and want to use your M2's GPU, you can run the services natively.

### 1. Install Prerequisites via Homebrew

Ensure you have [Homebrew](https://brew.sh/) installed.

```bash
# Node.js
brew install node@20

# Python 3.11
brew install python@3.11

# Audio system libraries (required by soundfile and f5-tts)
brew install libsndfile ffmpeg

# Redis
brew install redis
brew services start redis

# MongoDB
brew tap mongodb/brew
brew install mongodb-community
brew services start mongodb-community
```

---

## 2. Start the Inference Sidecar (MPS Accelerated)

The Python sidecar must be run natively to access the MPS hardware.

```bash
cd inference

# Create and activate virtual environment
python3.11 -m venv .venv
source .venv/bin/activate

# Install dependencies (Downloads PyTorch for Apple Silicon)
pip install --upgrade pip
pip install -r requirements.txt

# Start the server with MPS Fallback enabled
PYTORCH_ENABLE_MPS_FALLBACK=1 uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

---

## 3. Start the Node.js API

In a new terminal window:

```bash
cd api
npm install

# Start the development server
npm run dev
```

---

## Troubleshooting on Mac

**`zsh: command not found: python3.11`**
```bash
brew install python@3.11
echo 'export PATH="/opt/homebrew/opt/python@3.11/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

**`ImportError: libsndfile not found`**
```bash
brew install libsndfile
pip uninstall soundfile && pip install soundfile
```

**`RuntimeError: MPS backend out of memory`**
If the GPU runs out of memory on very long text:
```bash
export PYTORCH_ENABLE_MPS_FALLBACK=1
# If still failing, force CPU mode:
export PYTORCH_DEVICE=cpu
```
