# Générateur de carte

Application web qui transforme le fichier `.gpx` d'une course en carte imprimable.
On importe le tracé, on choisit le cadrage et l'épaisseur du trait, puis on télécharge
un ZIP contenant la carte dans les 4 styles (Vintage, Azuré, Minimaliste, Solitaire)
au format A3 300 dpi (3508×4961 px), en SVG, PNG ou JPEG, avec les profils altimétriques.

## Installation

Le projet utilise **pnpm** (c'est aussi ce qu'utilise Vercel via `pnpm-lock.yaml`).

```bash
pnpm install
```

Créer un fichier `.env.local` à la racine avec le token Mapbox public (`pk.…`) du compte
qui possède les styles `pyr25` :

```
NEXT_PUBLIC_MAPBOX_TOKEN=pk.xxxxx
```

## Commandes

```bash
pnpm dev     # serveur de développement sur http://localhost:3000
pnpm build   # build de production (à lancer avant de publier)
pnpm lint    # vérification du code
```

## Organisation du code

- `src/app/components/CardMapGenerator.tsx` : page principale (état de la carte, panneaux)
- `src/app/components/map/` : aperçu Mapbox, tracé, grille, profil altimétrique
- `src/app/services/mapExport.ts` : génération des images haute résolution et du ZIP
- `src/app/components/inputs/ColorSelector.tsx` : liste des styles (`MAP_STYLES`)
- `src/app/utils/gpx.ts` : lecture du fichier GPX

## Déploiement

Le site est déployé par Vercel à chaque fusion dans `main`. Chaque pull request
génère une prévisualisation Vercel pour tester avant de publier.
