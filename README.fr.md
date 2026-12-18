<div align="center">

[English](./README.md) · [العربية](./README.ar.md) · **Français** · [Español](./README.es.md)

# RepoAtlas

**Cerveau de portefeuille multi-dépôts et outils d’IA sans RAG, propulsé par SubQ Savant 1.4 (fenêtre de contexte de `4 194 304` jetons + Prompt Caching).**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Dependencies: Zero](https://img.shields.io/badge/dependencies-0-success.svg)](#démarrage-rapide-débutants--développeurs)
[![BuiltWithSavant](https://img.shields.io/badge/%23BuiltWithSavant-SubQ%20Savant%201.4-4f6bff.svg)](https://console.subq.ai/api-keys)
[![Live Web Demo](https://img.shields.io/badge/Live%20Web%20Demo-GitHub%20Pages-16a34a.svg)](https://bmubook.github.io/repo-atlas/)

> **Essayez-le directement dans votre navigateur (sans installation) :** **[https://bmubook.github.io/repo-atlas/](https://bmubook.github.io/repo-atlas/)** — Exploration immédiate sans clé API (benchmark 3,82 M + démo 5 dépôts + carte SVG + patchs) **et** exécution BYOK en direct (CORS vers `api.subq.ai`) pour **SubQ Savant 1.4** & **Snap 1.3**.

*Découvrez tous vos projets créés avec l’IA sur vos disques locaux et GitHub, empaquetez-les en une seule passe dans une fenêtre de 4 millions de jetons sans découpage RAG ni base vectorielle, et auditez maturité, doublons, architecture, failles de sécurité et modules réutilisables.*

</div>

---

## Aperçu visuel

| Tableau de portefeuille & télémétrie en direct | Carte d’architecture interactive inter-dépôts |
|---|---|
| ![Tableau de portefeuille](./docs/screenshots/portfolio-board.png) | ![Carte d’architecture](./docs/screenshots/architecture-map.png) |

| Audit de sécurité ligne par ligne (Deep X-Ray) | Exportateur de modèles & Prompt Cache |
|---|---|
| ![Audit approfondi](./docs/screenshots/deep-audit.png) | ![Modèles réutilisables](./docs/screenshots/reusable-templates.png) |

---

## Pourquoi RepoAtlas ?

Les développeurs utilisant **Antigravity**, **Claude Code**, **Cursor**, **VS Code**, **Windsurf** ou **OpenCode** accumulent des dizaines de dossiers locaux et dépôts GitHub : prototypes inachevés, applications prêtes pour la production, doublons obsolètes et anciens dépôts contenant pourtant du code précieux.

Les outils RAG classiques fragmentent le code et manquent la vue d’ensemble : ils ne voient pas lorsqu’un frontend appelle `/api/v2/metrics` alors que le backend sert `/api/v1/metrics`, ou qu’un vieux dépôt abandonné contient déjà un vérificateur HMAC prêt pour la production. **RepoAtlas supprime totalement le RAG** en envoyant votre portefeuille complet à **SubQ Savant 1.4** (avec découpage automatique en lots `≤ 3,5 M` si votre sélection dépasse `4M` jetons) à un coût ~30× inférieur aux modèles de classe Sonnet.

---

## Intégration de SubQ Savant 1.4 & Résultats vérifiés en direct

- **Intégration API directe sans SDK (`src/savant.js`) :** Appels SSE directs vers `https://api.subq.ai/v1/chat/completions` (`model: "subq-savant-1.4"`) avec effort de raisonnement configurable (`low` / `high`) et télémétrie en direct (`Clone / Pack / Savant`).
- **Empaquetage XML sans RAG (`src/packer.js`) :** Sérialise les projets en blocs `<portfolio>` / `<project>` / `<file>` avec estimation BPE exacte, allocation équitable, masquage local des secrets et découpage automatique `≤ 3,5 M`.
- **Prompt Caching (`0,01 $ / 1M` jetons en cache vs `0,10 $ / 1M`) :** Garde vos dépôts en cache pour exécuter les 4 lentilles et poser des questions de suivi pour moins d’un centime.

### Benchmark réel vérifié (15 dépôts GitHub)

| Indicateur | Résultat mesuré en direct |
|---|---|
| **Portefeuille analysé** | `15` dépôts GitHub · `1 990` fichiers · `0` RAG / `0` base vectorielle |
| **Jetons traités** | `5 703 045` jetons Prompt + `36 038` jetons Output |
| **Coût réel** | **`$0.5883`** (~`30×` moins cher que Sonnet ≈ `$17.65`) |
| **Protection des secrets** | **`34` secrets** masqués localement avant tout envoi |
| **Prompt Cache en direct** | **`794 496` jetons** pour **`$0.008658`** (`< 1 cent`) |
| **Total SubQ Console** | **`42 413 633` jetons (`subq-savant-1.4`) + `281 643` jetons (`subq-snap-1.3`)** en une seule journée (18 déc. 2026) — **`100M+`** au total sur les tests du 15–18 déc. |

![Consommation SubQ Console vérifiée (Savant 1.4 + Snap 1.3)](./docs/screenshots/subq-usage.jpg)

### Benchmark de précision reproductible (`3,82 M` sans RAG vs BM25 RAG vs Mono-dépôt vs Claude / GPT / Gemini)

Évalué sur **16 dépôts (`1 603` fichiers, `3 815 597` jetons réels Savant 1.4 en 1 passe, `0` fichier tronqué, `17` secrets masqués localement)** sur **12 défauts inter-dépôts** + **4 contrôles sains** ([méthodologie](./benchmarks/README.md) · [résultats bruts](./benchmarks/results/latest.json)) :

![Benchmark de précision inter-dépôts RepoAtlas](./docs/screenshots/benchmark-comparison.svg)

| Système / Modèle | Contexte max | Portefeuille `3,82 M` en 1 passe | Rappel | Faux positifs | `file:line` vérifiés | Coût (USD) |
|---|---:|---:|---:|---:|---:|---:|
| **RepoAtlas Zero-RAG (`subq-savant-1.4`)** | **`4 194 304`** | **Accepté (`3 815 597` jetons)** | **`11 / 12` (`91,7%`)** | **`1 / 4`** (`91,7%` préc.) | **`52 / 52` (`100%`)** | **`$0.3974`** (`30×` moins cher) |
| BM25 Top-12 RAG (`subq-savant-1.4`) | `4 194 304` | — (4 appels, `52 760` jetons) | `0 / 12` (`0,0%`) | `2 / 4` | `31 / 31` (`100%`) | `$0.0104` |
| Isolation mono-dépôt (`subq-savant-1.4`) | `4 194 304` | — (8 appels, `13 247` jetons) | `1 / 12` (`8,3%`) | `4 / 4` (`20,0%` préc.) | `52 / 52` (`100%`) | `$0.0199` |
| **Anthropic Claude Sonnet 5.5** *(OpenRouter)* | `1 000 000` | **Rejeté `HTTP 400`** | `0 / 12` (`0,0%` RAG) | `3 / 4` | `23 / 23` (`100%`) | `$0.2787` (RAG) |
| **OpenAI GPT-5.6 Terra** *(OpenRouter)* | `1 050 000` | **Rejeté `HTTP 400`** | `0 / 12` (`0,0%` RAG) | `0 / 4` | `9 / 9` (`100%`) | `$0.1601` (RAG) |
| **Google Gemini 4 Neon** *(OpenRouter)* | `1 048 576` | **Rejeté `HTTP 400`** | `0 / 12` (`0,0%` RAG) | `0 / 4` | `36 / 36` (`100%`) | `$0.6031` (RAG) |

- **Choc coût-efficacité (`3,82 M` complet vs RAG frontière) :** Les trois modèles réunis (**Claude Sonnet 5.5 + GPT-5.6 Terra + Gemini 4 Neon**) ont dépensé **`$1.0419`** sur de petits extraits RAG (`49K–80K` jetons) pour **`0 / 12`** défauts détectés — **Gemini 4 Neon** seul a coûté **`$0.6031`** pour `63 818` jetons. **RepoAtlas + SubQ Savant 1.4** a ingéré **`3 815 597` jetons (~`60×` plus de contexte)** en 1 passe, détecté **`11 / 12` (`91,7%`)** avec **`52 / 52` (`100%`)** citations vérifiées sur disque pour **`$0.3974`** (**`34,1%` moins cher en coût total que Gemini RAG seul et `90,7×` moins cher par 1M de jetons d'entrée**).
- **Équivalent en dollars réels sur nos jetons exacts** *(tarifs publics OpenRouter ; tous 3 ont rejeté `3,82 M` en `HTTP 400`)* :
  - **Audit complet 1 passe (`3,82 M` entrée + `31,7K` sortie) :** RepoAtlas **`$0.40`** vs Claude Sonnet 5.5 **`$7.95`** (`20,0×`), GPT-5.6 Terra **`$8.01`** (`20,2×`), Gemini 4 Neon **`$11.92`** (`30,0×`).
  - **1 patch `.patch` en cache (`PATCH-SEC-01`) :** RepoAtlas **`$0.0395`** vs Claude **`$7.67`** (`193,9×`), GPT **`$7.67`** (`194,1×`), Gemini 4 Neon **`$11.50`** (**`290,9×`**).
  - **Audit + 3 patchs (`22,93 M` entrée + `57,2K` sortie) :** RepoAtlas **`$0.60`** vs Claude **`$46.42`** (`77,1×`), GPT **`$46.54`** (`77,3×`), Gemini 4 Neon **`$69.63`** (**`115,7×`** ; encore `~$12–$18` même avec `90%` de cache hypothétique).
  - **Volume du 18 déc. (`42,41 M` jetons d'entrée) :** RepoAtlas **`$0.42–$4.24`** vs Claude/GPT **`$84.83`** vs Gemini 4 Neon **`$127.24`**.
- **Patchs en cache + `git apply --check` :** **`2 / 3`** patchs propres (`100%` cache hit arrondi, `19 101 184 / 19 109 643` jetons · `$0.0395` / `290,9×` moins cher sur `PATCH-SEC-01`).
- **Portail parallèle SubQ Snap 1.3 :** **`8 / 8`** dépôts en **`1 676 ms`** (`760 ms`/dépôt · **`$0` sortie** · `$0.0004485`).
- **Reproduire :** `npm run benchmark:offline` ou `SUBQ_API_KEY=... npm run benchmark:subq`.

> Conçu pour le concours SubQ Contextmaxxing — [`https://subq.ai/contextmax`](https://subq.ai/contextmax) (`#BuiltWithSavant` `#contest` `@subquadratic`).

---

## Démarrage rapide (Débutants & Développeurs)

Zéro dépendance externe (`0 dépendances npm`). Nécessite uniquement **[Node.js ≥ 20](https://nodejs.org/)**.

### Option 1 — Lanceur bureau en 1 clic (Recommandé pour débutants)
Téléchargez le pack prêt à l’emploi (**[`RepoAtlas-v1.1.0.zip`](https://github.com/bmubook/repo-atlas/releases/latest/download/RepoAtlas-v1.1.0.zip)** · [Versions](https://github.com/bmubook/repo-atlas/releases/latest)), extrayez-le et double-cliquez sur le lanceur adapté à votre système :
- **Windows :** [`Start-RepoAtlas.bat`](./Start-RepoAtlas.bat)
- **macOS :** [`Start-RepoAtlas.command`](./Start-RepoAtlas.command)
- **Linux :** [`./start-repoatlas.sh`](./start-repoatlas.sh)

Il vérifie Node.js ≥ 20, démarre le serveur local sur `127.0.0.1` (avec bascule automatique si le port `4173` est occupé) et ouvre RepoAtlas dans une fenêtre d’application autonome.

### Option 2 — Installer comme application bureau (PWA)
Depuis `http://localhost:4173` dans Chrome ou Edge, cliquez sur **Installer RepoAtlas** dans la barre d’adresse pour créer un raccourci natif (0 Mo supplémentaire).

### Option 3 — Ligne de commande / `npx`
```bash
npx github:bmubook/repo-atlas
```
Ou localement :
```bash
git clone https://github.com/bmubook/repo-atlas.git
cd repo-atlas
node server.js
```
Puis ouvrez :
```text
http://localhost:4173
```

---

## Configuration en 30 secondes & Mode démo

1. **Tester sans clé API :** Cliquez sur **Explorer l’espace de démo d’abord (sans clé API)** pour tester les 5 projets de `demo-workspace/`, le calcul BPE, le détail par dossier et l’export de modèles sans aucun jeton.
2. **Connecter SubQ Savant 1.4 (BYOK) :** Créez votre clé sur [`console.subq.ai/api-keys`](https://console.subq.ai/api-keys) et testez-la directement dans RepoAtlas (enregistrée localement dans `.env`, ignorée par Git).
3. **Connecter GitHub (Optionnel) :** Utilisez **Créer un jeton GitHub (pré-rempli)**, `gh auth login`, un nom d’utilisateur public ou l’URL directe d’un dépôt.

---

## Fonctionnalités & Sécurité

- **Découverte locale multi-OS & scan complet des disques (`src/discovery.js`) :** Compatible Windows, macOS et Linux (`~/Developer`, `~/Projects`, `/Volumes`, exclusions `~/Library` et caches système), plus découpage par sous-dossiers.
- **4 lentilles sur Prompt Cache + Chat à < 0,01 $ (`src/savant.js`) :** Portefeuille, Modèles & doublons, Audit sécurité/bugs (avec sélecteur de projet intégré) et Préparation au lancement.
- **v1.1.0 — SubQ Snap 1.3 System One Instant Launch Gate (`src/snap.js`, `POST /v1/systemone`, `0,04 $ / 1M` entrée, `0 $` sortie, `~136 ms`) :** Tri instantané via les questions structurées `noul`, `choice` et `score` avec pourcentages de confiance.
- **v1.1.0 — Générateur de patchs Git unifiés sur Prompt Cache & vérification en lecture seule (`POST /api/generate-patch`, `POST /api/patch/check`) :** Réutilise le cache chaud Savant 1.4 (`< 1 centime`) pour générer des correctifs `.patch` téléchargeables et des transplantations inter-dépôts, vérifiés par `git apply --check` sans jamais modifier vos fichiers, plus exports **AI Agent Handoff (`.md`)** ciblés.
- **Rapports persistants & Exports :** Sauvegarde automatique dans `reports/` (`Charger le dernier rapport`), exports `.md` et `.json`, et exportateur de modèles nettoyés (`SONNET_HANDOFF_PROMPT.md`).
- **Sécurité locale stricte :** Écoute sur `127.0.0.1`, protection DNS-rebinding & CSRF par port exact, en-têtes `X-Frame-Options: DENY`, masquage local automatique de `.env*`, `.dev.vars*`, `secrets/`, jetons et clés privées avant tout envoi API, et accessibilité **WCAG 2.2 AAA** en 4 langues (`EN`, `AR`, `FR`, `ES`).

---

## Vérification & Licence

```bash
npm test
```

Licence : [MIT](./LICENSE)
