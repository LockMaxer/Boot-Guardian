# 🤖 Projects by LockMaxer

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-green.svg)](https://nodejs.org/)
[![WhatsApp Web.js](https://img.shields.io/badge/whatsapp--web.js-1.26.0-brightgreen.svg)](https://github.com/pedroslopez/whatsapp-web.js)
[![Gemini AI](https://img.shields.io/badge/Gemini%20AI-1.5%20Flash-blue.svg)](https://ai.google.dev/)

> **Learning by building** — Welcome to my coding journey! I'm Khaos, exploring programming through real projects.

---

## 📂 Repository Structure

```
Projects/
├── whatsapp-bot/          # WhatsApp Bot with Gemini AI
│   ├── index.js           # Main bot logic
│   └── package.json       # Dependencies & scripts
├── lua-tools/             # Lua utilities (coming soon)
│   └── LockSpeedUI.lua    # Lua obfuscator / UI tool
├── .env.example           # Environment variables template
├── .gitignore             # Git ignore rules
├── LICENSE                # MIT License
├── package.json           # Root package.json (workspace)
└── README.md              # This file
```

---

## 🤖 WhatsApp Bot + Gemini AI

A WhatsApp bot that responds to messages using Google's Gemini AI model.

### ✨ Features
- 🤖 **AI-powered responses** via Google Gemini 1.5 Flash
- 🔐 **Local authentication** — session persists across restarts
- 📱 **QR code login** in terminal
- ⚡ **Lightweight** — minimal dependencies
- 🛡️ **Secure** — API keys in environment variables

### 📋 Prerequisites
- **Node.js 18+** — [Download](https://nodejs.org/) or `winget install OpenJS.NodeJS.LTS`
- **Google AI Studio API Key** — [Get one free](https://aistudio.google.com/app/apikey)
- **WhatsApp account** — For scanning QR code

### 🚀 Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/LockMaxer/Projects.git
cd Projects

# 2. Install dependencies
npm install

# 3. Configure environment
cp .env.example .env
# Edit .env and add your GEMINI_API_KEY

# 4. Run the bot
npm start
```

### 📱 Usage
1. Run `npm start`
2. Scan the QR code with WhatsApp (Settings → Linked Devices → Link a Device)
3. Send `.ia <your question>` in any private chat
4. Bot replies with Gemini's answer!

**Example:**
```
You: .ia Explain quantum computing in simple terms
Bot: Quantum computing uses quantum bits (qubits) that can be 0 and 1 simultaneously...
```

### ⚙️ Configuration (`.env`)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GEMINI_API_KEY` | ✅ Yes | — | Your Google AI Studio API key |
| `BOT_PREFIX` | No | `.ia` | Command prefix |
| `GEMINI_MODEL` | No | `gemini-1.5-flash` | Gemini model to use |

### 📦 Scripts
```bash
npm start      # Run bot
npm run dev    # Run with auto-reload on changes
```

---

## 🛠️ Lua Tools

> **Work in progress** — `LockSpeedUI.lua` is a Lua obfuscator/UI library. Documentation coming soon.

---

## 🤝 Contributing

Contributions are welcome! Whether it's bug fixes, improvements, or new projects.

1. **Fork** the repository
2. **Create** a feature branch: `git checkout -b feature/amazing-feature`
3. **Commit** your changes: `git commit -m 'Add amazing feature'`
4. **Push** to the branch: `git push origin feature/amazing-feature`
5. **Open** a Pull Request

### Code Style
- Use **ESLint** / **Prettier** for JavaScript
- Follow **standard Lua** conventions
- Write clear commit messages

---

## 📄 License

This project is licensed under the **MIT License** — see [LICENSE](LICENSE) for details.

---

## 🙋‍♂️ About Me

- **GitHub**: [@LockMaxer](https://github.com/LockMaxer)
- **Learning**: JavaScript, Node.js, Lua, AI integration
- **Motto**: *"Code, break, fix, learn, repeat."*

---

## ⭐ Support

If you find this useful, please **star the repo** — it motivates me to keep learning and building!

---

*Made with ☕ and lots of `console.log()` debugging*