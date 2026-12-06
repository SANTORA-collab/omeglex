# OmegleX — chat vidéo w texte m3a nas mn l3alam kaml

Site dyal random video/text chat (b7al Omegle/Umingle), b design dyalo (zra9 → movi),
b 3 lughat (Darija, Français, English), w b système dyal sécurité.

**Smiya:** `OmegleX`. Ila bghiti tbedelha, bedel ghir `SITE_NAME`
(f Render wla f `.env`) — kolchi kaytbedel automatiquement (titre, logo, Google).

⚠️ "Omegle" marque (trademark) dyal mollat Omegle l9dim. Ila chtkaw, y9dro y7aydo lik
domaine (`omeglex.com`…) wla Google/Facebook ma y9blouch publicité dyalek. Ila w93 hadchi,
bedel ghir `SITE_NAME` — l code ma kaytbedel fih walo.

---

## Chno kayn f site

| Fonctionnalité | Kifach khdama |
|---|---|
| Vidéo + texte | WebRTC: vidéo katmchi **direct** bin 2 nas (machi 3la serveur dyalek) → serveur ma kaykhles walo f bande passante |
| Matching | 3la 7sab l'intérêts (foot, musique…), mn b3d 5 secondes kayjma3 m3a ay wa7ed |
| Pays | Kol wa7ed kaykhtar bladou (ga3 dwal l3alam) w kayban l lakhor |
| 18+ | Khas t-confirmer 9bel ma tbda |
| 🚩 Report | Kat9te3 direct, w ma t3awdch tla9ah. T9dr t-reporti 7ta wa7ed li skipa (90 secondes) |
| Ban automatique | 3 points mn 3 nas mkhtalfin (IP mkhtalfa) f 24h → ban. Nudité = 1, "sghir (-18)" = 2, sab/spam = 0.5 |
| Ban kaytzad | 1er ban = 1 nhar, 2ème = 1 semaine, 3ème = **nihaii** |
| 🤖 IA anti-nudité | F navigateur dyal kol wa7ed (nsfwjs). Ila ban chi 7aja jinsiya: vidéo kat-flouta f l7in, w ila t2akdat → report automatique + skip. Ta camera dyalek: ila ban fiha chi 7aja, vidéo dyalek katw9ef 10 s |
| Liens | Ay lien f messages kayt7yed (`[link]`) → bach ma ykonch spam w arnaques |
| Admin | `/admin`: chkoun online, reports, ban 1j / 7j / nihaii, unban |
| Premium (mn b3d) | Bouton "Filtre bnat / rjal 👑" déjà kayn f l'interface. F serveur kayn `isPremium()` f `server.js` — ghir rbto m3a paiement |
| SEO | Titre + description b Darija/Français, `sitemap.xml`, `robots.txt` |
| Vie privée | Ma kansjlo la vidéo la son la messages. IP katkhzen ghir **hash** (machi IP l7a9i9iya) |

---

## Jerrbo 3la PC dyalek

Khask [Node.js](https://nodejs.org) (version 20 wla kter).

```powershell
cd dossier-dyal-projet
npm install
copy .env.example .env
npm start
```

7el `http://localhost:3000`.

**Test b 2 nas f nafs PC:** 7el 2 onglets 3la `http://localhost:3000/video?fakecam` —
`?fakecam` kaykhdem camera "fausse" (ghir f localhost) w kol onglet kayweli chakhs mkhtalef.

---

## Tla3 site 3la internet **b 0 DH**

### 1. GitHub (fin ghadi t7et l code)
1. Dir compte f <https://github.com> → **New repository** → smih `omeglex` → **Private**.
2. **Add file → Upload files** → jerr kolchi li f dossier dyal projet **ghir** `node_modules`, `data` w `.env` (ma t-uploadihomch).

### 2. Upstash (bach l bans ma ytmse7och) — fabor
Render l fabor kaymse7 les fichiers f kol redémarrage, donc l bans khashom blasa okhra.
1. <https://upstash.com> → Create Database (Redis) → région Europe.
2. F page dyal database, 9leb 3la **REST API** → copier `UPSTASH_REDIS_REST_URL` w `UPSTASH_REDIS_REST_TOKEN`.

### 3. Serveur TURN (bach vidéo tkhdem f 4G) — fabor
Bla TURN, chi nas f 4G (Inwi, Orange, IAM) ma ghadich ytconnectaw b vidéo. Khtar wa7ed:
- **Cloudflare** (mzyan bzaf): dashboard Cloudflare → **Realtime** → **TURN** → créer une clé →
  copier l'ID dyal la clé → `CF_TURN_KEY_ID` w l'API token dyalha → `CF_TURN_API_TOKEN`.
- **Metered Open Relay** (20 GB/chhar fabor): <https://www.metered.ca/tools/openrelay/> →
  7et `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`.

### 4. Render (serveur) — fabor
1. <https://render.com> → dkhol b GitHub.
2. **New → Blueprint** → khtar repo `omeglex` (Render kay9ra `render.yaml` bo7do).
3. 3mer les variables: `UPSTASH_…`, `CF_TURN_…`, `CONTACT_EMAIL`. `SECRET` w `ADMIN_TOKEN` kaytsaybo bo7dhom.
4. **Deploy**. Ghadi t3tik lien b7al `https://omeglex.onrender.com`.
5. Rje3 l **Environment** → 7et `PUBLIC_URL=https://omeglex.onrender.com` → Save.

**Admin:** 7el `https://omeglex.onrender.com/admin` w dkhel `ADMIN_TOKEN`
(tl9ah f Render → Environment). **Ma t3tih l 7ta wa7ed.**

### 5. Google (bach yban f recherche)
1. <https://search.google.com/search-console> → Add property → lien dyal site.
2. **Sitemaps** → zid `sitemap.xml`.
3. Partagi site f Facebook/Instagram/TikTok — hadchi li kay3ti l site position f Google.

---

## Limites dyal l fabor (khask t3rfhom)
- **Render free** kay n3es mn b3d 15 min bla visiteurs → awel wa7ed kaytsenna ~1 min. Mli ykbar site: plan **Starter** (~7$/chhar).
- **Domaine** (`omeglex.com`): ~100–150 DH l3am. `onrender.com` fabor walakin 9el pro.
- Serveur wa7ed kaykfi l bzaf dyal nas (vidéo ma katdouzch mno), ghir TURN li kayakol bande passante.

## Sécurité — chno khask dir nta
- **Choof `/admin` kol nhar** f lbdya, w bani nas li kaybano f reports bzaf.
- L'IA mzyana walakin **machi parfaite**: chi mrat t9dr tfout chi 7aja, w chi mrat t-floutti chi 7aja 3adiya.
- Ila tla3 lik chi contenu fih **drari sghar**: bani nihaii, w bellegh l bolis (Maroc: <https://www.e-blagh.ma>).
- Mli ykbar site: dir déclaration l **CNDP** (loi 09-08, données personnelles).

## Premium "bnat / rjal" (mn b3d)
1. Interface (bouton 👑) w filtre f matchmaking **déjà wajdin**.
2. Khassek ghir système dyal paiement + `isPremium()` f `server.js` yrje3 `true` l li khlsso.
   Stripe ma kaykhdemch l les comptes marocains → chof **PayPal**, **Lemon Squeezy** wla **Paddle**.
3. Bach tjerreb filtre daba: `PREMIUM_FOR_ALL=true`.
4. Rdd lbal: genre **kaykhtaro l user bo7do**, ma kaynch kifach t-verifih.

## Fichiers
```
server.js            serveur: pages, API, matchmaking, signaling WebRTC, reports
lib/moderation.js    reports, ban automatique, escalade
lib/matchmaker.js    salle d'attente (intérêts, filtre genre, blocage)
lib/store.js         stockage: Upstash Redis wla fichier JSON
lib/config.js        réglages (variables d'environnement)
views/               pages HTML (accueil+chat, conditions, admin)
public/css/style.css design (couleurs f :root, lfou9)
public/js/app.js     logique dyal chat f navigateur
public/js/i18n.js    les textes b Darija / Français / English
public/js/guard.js   IA anti-nudité
```
Bghiti tbedel lalwan? `public/css/style.css` → `--grad`, `--blue`, `--violet` f lfou9.
