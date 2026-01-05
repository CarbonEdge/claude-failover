# Claude Failover Gateway

Route Claude Code requests to alternative LLM providers (OpenAI, Gemini, Ollama, OpenRouter) to reduce costs.

## Quick Start

### 1. Install Dependencies

```bash
cd D:\dev\claude-failover
npm install
```

### 2. Configure API Keys

Copy the example environment file and add your API keys:

```bash
copy .env.example .env
```

Edit `.env` with your keys:

```env
# Add at least one of these:
OPENAI_API_KEY=sk-your-openai-key
GEMINI_API_KEY=your-gemini-key
OPENROUTER_API_KEY=sk-or-your-openrouter-key
```

For **Ollama** (local models), no API key needed - just have Ollama running:
```bash
# Install Ollama from https://ollama.ai
ollama pull llama3.2
ollama serve
```

### 3. Select Your Provider

Edit `config.yaml` to choose your provider:

```yaml
provider: openai    # Options: openai, gemini, ollama, openrouter
```

### 4. Start the Gateway

```bash
npm start
```

You should see:
```
╔══════════════════════════════════════════════════════════╗
║          Claude Failover Gateway                         ║
╚══════════════════════════════════════════════════════════╝

[Server] Running at http://localhost:8080
[Server] Active provider: openai
```

### 5. Use with Claude Code

**Option A: Set environment variables (current session)**

Windows CMD:
```cmd
set ANTHROPIC_BASE_URL=http://localhost:8080
set ANTHROPIC_API_KEY=gateway
claude
```

Windows PowerShell:
```powershell
$env:ANTHROPIC_BASE_URL = "http://localhost:8080"
$env:ANTHROPIC_API_KEY = "gateway"
claude
```

Linux/macOS:
```bash
export ANTHROPIC_BASE_URL=http://localhost:8080
export ANTHROPIC_API_KEY=gateway
claude
```

**Option B: Create a wrapper script**

Windows (`claude-local.bat`):
```batch
@echo off
set ANTHROPIC_BASE_URL=http://localhost:8080
set ANTHROPIC_API_KEY=gateway
claude %*
```

Linux/macOS (`claude-local.sh`):
```bash
#!/bin/bash
export ANTHROPIC_BASE_URL=http://localhost:8080
export ANTHROPIC_API_KEY=gateway
claude "$@"
```

## Switching Providers

### Via config.yaml

Edit `config.yaml` and restart:
```yaml
provider: ollama
```

### At Runtime (no restart needed)

```bash
# Switch to Ollama
curl -X POST http://localhost:8080/provider/ollama

# Switch to OpenAI
curl -X POST http://localhost:8080/provider/openai

# Switch to Gemini
curl -X POST http://localhost:8080/provider/gemini

# Switch to OpenRouter
curl -X POST http://localhost:8080/provider/openrouter
```

### Check Current Status

```bash
curl http://localhost:8080/health
```

## Model Mapping

The gateway maps Claude model names to equivalent models. Edit `config.yaml` to customize:

```yaml
models:
  claude-sonnet-4-20250514: gpt-4o
  claude-opus-4-5-20251101: gpt-4-turbo
  claude-3-5-haiku-20241022: gpt-4o-mini
  default: gpt-4o
```

For Ollama, set the model in provider config:
```yaml
providers:
  ollama:
    baseUrl: http://localhost:11434
    model: llama3.2    # or codellama, mistral, etc.
```

## Provider-Specific Setup

### OpenAI
- Get API key from: https://platform.openai.com/api-keys
- Models: gpt-4o, gpt-4-turbo, gpt-4o-mini

### Google Gemini
- Get API key from: https://aistudio.google.com/apikey
- Models: gemini-1.5-pro, gemini-1.5-flash

### Ollama (Free, Local)
- Install from: https://ollama.ai
- Run: `ollama pull llama3.2 && ollama serve`
- Models: llama3.2, codellama, mistral, phi3, etc.

### OpenRouter
- Get API key from: https://openrouter.ai/keys
- Access to 100+ models including Claude, GPT-4, Llama, etc.

## Troubleshooting

**"Provider not configured"**
- Check that you've added the API key to `.env`
- Restart the gateway after adding keys

**"Connection refused"**
- Make sure the gateway is running (`npm start`)
- Check the port isn't in use

**Ollama not working**
- Ensure Ollama is running: `ollama serve`
- Pull a model first: `ollama pull llama3.2`

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/v1/messages` | POST | Anthropic Messages API |
| `/health` | GET | Health check & status |
| `/config` | GET | View current config |
| `/config` | POST | Update config |
| `/provider/:name` | POST | Switch provider |
| `/model/:name` | GET | Check model mapping |
