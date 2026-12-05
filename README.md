<p align="center">
  <img src="assets/moka-chan.webp" alt="Mokachan" width="360">
</p>

<h1 align="center">Mokachan (^▽^)</h1>

<p align="center">
A context-aware Discord AI companion with dynamic emotional states, multimodal vision, autonomous server participation, and an anime character claiming system powered by AniList and PostgreSQL.
</p>

---

## Table of Contents

- [About](#about)
- [Features](#features)
  - [Dynamic Persona & Emotion Engine](#dynamic-persona--emotion-engine)
  - [Multimodal Vision & Avatar Inspector](#multimodal-vision--avatar-inspector)
  - [Autonomous Workers & Tools](#autonomous-workers--tools)
  - [Tongkrongan & Social Commands](#tongkrongan--social-commands)
  - [Anime Character Claiming & Lyrics](#anime-character-claiming--lyrics)
- [Folder Structure](#folder-structure)
- [Installation](#installation)
- [Configuration](#configuration)
- [Running the Bot](#running-the-bot)
- [Command List](#command-list)
- [Network Requirements](#network-requirements)
- [Troubleshooting](#troubleshooting)

## About

Mokachan is a Discord AI companion designed to behave like an expressive, perceptive member of a private server rather than a generic assistant. All persistent data—including rolling user memory, speech style profiles, relationship progression, server quote archives, reminders, token usage logs, and character collections—is persisted in PostgreSQL.

## Features

### Dynamic Persona & Emotion Engine

- **Per-User Emotional State Machine:** Adapts tone dynamically between gentle/innocent (`lugu_lembut`), witty tongkrongan clapback (`savage_jutek`), temporary sulking (`ngambek`), softening (`tsundere_soft`), and empathetic listening (`empathetic`) with automatic mood decay over time.
- **Anti-Repetition & Identity Guard:** Tracks recent sentence openings and closings per user to prevent repetitive filler habits while maintaining consistent Indonesian pronouns (`aku` / `kamu`).
- **Speech Style Mirroring:** Learns individual user and server-wide typing habits (casing, particles, formality, language preference) via background passive learning.
- **Rolling Memory & Relationship Progression:** Maintains a token-efficient rolling summary and fact list alongside an 8-stage quadratic XP progression system with hidden Trust, Comfort, and Familiarity traits.

### Multimodal Vision & Avatar Inspector

- **Image & Document Reading:** Reads attached images, embed thumbnails, and text/code files (`.js`, `.ts`, `.py`, `.json`, `.log`, `.md`, etc.) from both direct and replied messages.
- **Automatic Avatar Rating:** Automatically fetches and analyzes a user's or mentioned member's Discord profile picture when asked to rate a profile photo (`pp` / `avatar` / `foto profil`).
- **Multi-Hop Reply Context:** Traces up to 3 levels of replied message chains so the bot understands ongoing group banter.

### Autonomous Workers & Tools

- **Natural Auto-Chime (`autoChime.js`):** Periodically evaluates active server conversations and chimes in naturally when the context invites participation.
- **Web Search & URL Reader:** Performs live web searches (`webSearch.js`) and extracts webpage/documentation content (`urlReader.js`) via AI tool-calling when fresh information is needed.
- **Background Reminders (`reminderWorker.js`):** Parses natural-language reminder requests and delivers scheduled pings automatically.

### Tongkrongan & Social Commands

- **Hall of Fame Quote Cards (`mquote`):** Generates styled PNG quote cards via `@napi-rs/canvas` from replied messages or manual mentions, stores them in PostgreSQL, and recalls random server quotes (`mquote random`).
- **Memory-Powered Banter (`mroast`, `mship`, `msiapa`, `mtopik`):** Generates personalized roasts, daily duo compatibility scores, server detective answers based on member dossiers, and conversation starters.
- **Channel TL;DR (`mtldr`) & Social Cards (`cardSocial.js`):** Summarizes recent channel discussions and renders visual relationship/profile cards.

### Anime Character Claiming & Lyrics

- **AniList Gacha System:** Spawns anime characters in active channels with dynamic rarity tiers (Common, Rare, Epic, Legendary) based on AniList favorites.
- **LRCLIB Song Lyrics:** Fetches synchronized or plain lyrics without requiring an API key.

## Folder Structure

```text
index.js                        # Entry point: Discord client setup, event listeners, message router
lyrics.js                       # LRCLIB lyrics integration

src/
├── config.js                   # Environment variables, model lists, and command mappings
├── commandMatcher.js           # Case-insensitive prefix and alias matching
├── database.js                 # PostgreSQL connection pool, schema migrations, and query helpers
├── aiClient.js                 # Unified AI provider client with model fallback and tool execution
├── attachmentReader.js         # Image, avatar, embed, and code/text attachment extractor
├── companion.js                # Prompt assembly, multi-hop reply context, and rolling memory
├── persona.js                  # Dynamic mood engine, register detection, and anti-repetition guards
├── relationship.js             # Quadratic XP progression and trait capping logic
├── speechStyle.js              # User/server linguistic profiling and language detection
├── serverContext.js            # Authoritative server roster, roles, presence, and channel log builder
├── passiveLearning.js          # Background passive memory extraction from server chat
├── autoChime.js                # Autonomous contextual channel participation worker
├── reminderWorker.js           # Scheduled reminder polling and delivery worker
├── webSearch.js                # Live web search tool handler
├── urlReader.js                # Webpage content extraction tool handler
├── anilist.js                  # AniList GraphQL API integration
├── characterSpawn.js           # Automated character spawn scheduler and state manager
├── discordFormat.js            # Output sanitizer and message splitter for Discord limits
├── debugTrace.js               # Diagnostic prompt and response tracing
└── commands/
    ├── ai.js                   # Main AI companion chat handler
    ├── tongkrongan.js          # mquote, mroast, mship, msiapa, and mtopik commands
    ├── tldr.js                 # Channel conversation summarizer (mtldr)
    ├── cardSocial.js           # Visual social/profile card renderer
    ├── profil.js               # Relationship level, traits, and memory viewer
    ├── setNickname.js          # Custom nickname configuration
    ├── resetCompanion.js       # Companion memory and mood reset
    ├── history.js              # Raw chat history viewer
    ├── clearHistory.js         # User chat history deletion
    ├── claim.js                # Anime character claiming handler
    ├── koleksi.js              # User character collection viewer
    ├── stats.js                # AI model usage and latency statistics
    ├── usage.js                # Token consumption and cost breakdown
    ├── ping.js                 # Bot and database latency check
    └── help.js                 # Categorized command documentation

scripts/
├── migrate-to-neon.mjs             # SQLite to PostgreSQL data migration script
├── upgrade-relationship.mjs       # Schema update for relationship XP system
└── fix-relationship-inflation.mjs # Legacy XP balancing script