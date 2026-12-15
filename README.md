# Balistique — calculateur balistique personnel (PWA)

Application web installable, en français, pour Chrome sur Android. Aucune dépendance, aucune étape de
build : ce sont des fichiers statiques (HTML, CSS, JavaScript). Elle fonctionne hors-ligne une fois installée.

## État : étapes 1 à 4 faites (y compris la courbe de traînée perso), sauf le Bluetooth

| Étape | Contenu | État |
|---|---|---|
| 1 | Moteur G1/G7 validé sur les références Strelok ; écrans Tir, Cibles, Tableau ; profils ; vent ; angle de site ; thèmes sombre / rouge / e-ink | **faite** |
| 2 | Météo par position, export (PNG, CSV, sauvegarde), réticule générique | **faite** |
| 3 | Coriolis, dérive gyroscopique, multi-BC (BC par vitesse) | **faite** (voir « Étape 3 ») |
| 3 bis | Courbe de traînée personnalisée (table Mach / Cd) | **faite** (voir « Courbe de traînée personnalisée ») |
| 3 ter | Bluetooth (Kestrel) | à faire (testable seulement sur le téléphone) |
| 4 | Terrain : croquis du champ de tir depuis une photo | **faite** (voir « Étape 4 »), à vérifier sur le téléphone (caméra et boussole réelles) |

Déjà dans le moteur : sensibilité de la poudre à la température (champ du profil, 0 = désactivée),
conditions du zéro distinctes des conditions de tir, facteur de stabilité de Miller.

Thèmes (écran Plus → Thème) : Sombre, Rouge (vision nocturne), E-ink (plein soleil, monochrome), Kaki & orange, Ambre (noir et ambre),
Sable (fond clair coloré, plein soleil) et Marine & jaune. Les 7 respectent un contraste d'au moins 4.5:1 (vérifié par `test/modules.mjs`).
Pour en ajouter un : un bloc `[data-theme=nom]` dans `css/app.css`, sa couleur de barre dans `THEME_META` (`js/store.js`) et une entrée dans
la liste `themes` de `js/app.js` ; les tests signalent un oubli.

## Étape 2 — ce qui a été fait

**Météo par position** (écran Météo → « Ma position »).
* Demande la position de l'appareil, puis interroge [Open-Meteo](https://open-meteo.com) (gratuit, sans clé ni compte) :
  température, humidité, **pression de station** (pas ramenée au niveau de la mer) et vent à 10 m.
* Confidentialité : seules les coordonnées, **arrondies à 0.01° (≈ 1 km)**, partent vers `api.open-meteo.com`, et seulement quand tu
  choisis « Ma position » ou que tu appuies sur « Actualiser » (ou à l'ouverture, voir plus bas). Rien d'autre ne sort de l'appareil.
* Un échec (hors-ligne, position refusée, service en panne) ne change **ni la source ni les valeurs** : on garde les dernières valeurs
  avec leur âge (point orange au-delà de 60 min sur l'écran Tir) et un message explique quoi faire.
* Actualisation automatique à l'ouverture (ou au retour dans l'application) seulement si « Ma position » est la source, si les données ont
  plus de 30 min **et** si la position est déjà autorisée : jamais de demande d'autorisation par surprise.
* Le **vent du modèle n'est jamais appliqué tout seul** (maille de plusieurs km, vent à 10 m). Si tu saisis le cap de tir (° depuis le nord),
  « Appliquer au vent » le convertit dans le repère du calculateur (0° = de face, 90° = de la droite).
* « Saisie manuelle » reprend les valeurs du modèle pour les corriger. Le Kestrel reste l'étape 3.

**Export** (écran Tableau → Exporter ; écran Plus → Sauvegarde et restauration).
* **Image PNG** du tableau : fond blanc, texte noir (à imprimer ou coller sur la crosse), mêmes colonnes et même unité que l'écran,
  conditions et avertissement « hauteur de lunette non confirmée » inclus.
* **CSV** : toutes les colonnes et toutes les unités ; séparateur « ; », virgule décimale, BOM UTF-8 (s'ouvre tel quel dans Excel ou
  Sheets en français) ; deux lignes de conditions avant l'en-tête.
* **Sauvegarde JSON** de tous les profils, cibles et réglages, et **restauration** (le fichier est validé ; rien n'est remplacé s'il est
  invalide ; la restauration demande un appui sur « Remplacer mes données »). La position GPS n'est pas dans le fichier.
* Mécanisme commun (`deliver()` dans `js/export.js`) : « Partager » (feuille de partage d'Android) quand le navigateur sait partager des
  fichiers, « Télécharger » toujours. L'étape 4 l'utilisera pour l'export de ses images.

**Réticule générique** (écran Tir → « Réticule »).
* Pas de réticule du commerce (aucune copie) : trois dessins génériques (traits, points type mil-dot, grille), gradués en mrad ou en MOA.
* Il montre **où poser la cible dans le réticule** pour tenir la correction : sous le centre pour monter, à gauche du centre pour
  une correction à droite (vent de droite). Le texte donne les mêmes valeurs en toutes lettres.
* FFP : valable à tous les grossissements. SFP : le réticule n'est juste qu'à son grossissement d'étalonnage ; on saisit le grossissement
  actuel et celui d'étalonnage, la lecture est mise à l'échelle, et **sans ces deux valeurs aucun repère n'est affiché**.
* Réglages enregistrés par profil. Aucun onglet ajouté à ce stade (la barre passe à 6 onglets avec l'étape 4).

## Étape 3 — ce qui a été fait (sans le Bluetooth)

Les trois fonctions sont **désactivées par défaut** : sans réglage, les chiffres sont exactement ceux de l'étape 2 (testé).
La colonne et la carte DÉRIVE contiennent alors tout : vent + (si activés) Coriolis + dérive gyroscopique.

**Coriolis** (écran Plus → Corrections avancées → Coriolis).
* Modèle complet en 3D : la rotation de la Terre (a = −2 Ω × v) agit pendant tout le vol, donc la déviation horizontale
  (à droite dans l'hémisphère nord, à gauche dans le sud) **et** l'effet vertical selon le cap (Eötvös : tir vers l'est → la balle monte).
* Il faut **la latitude et le cap de tir** (° depuis le nord ; même réglage que « Cap de tir » dans Météo). Tant que l'un des deux manque,
  Coriolis **n'est pas appliqué** et l'application le dit (écran Tir, écran Plus) : jamais de valeur inventée.
* Latitude : saisie à la main, ou bouton GPS (position demandée à l'appui, traitée sur l'appareil ; seule la latitude arrondie à 0.1° est gardée,
  rien n'est envoyé). **Elle n'est pas écrite dans la sauvegarde** (comme la position GPS) : seul « activé » l'est, la latitude est à redonner après une restauration.
* La feuille calcule en direct l'effet à la distance affichée, dans l'unité choisie. Ordres de grandeur : .308 à 1000 m, 45° de latitude, tir vers l'est :
  ≈ 0.10 mrad de dérive et 0.09 mrad en hauteur ; .22 LR à 100 m : ≈ 0.02 mrad, négligeable.

**Dérive gyroscopique** (fiche du profil → Canon → « Dérive gyroscopique » : désactivée / rayures à droite / rayures à gauche).
* Approximation de Litz, la même qu'Applied Ballistics : déport = 1.25 · (Sg + 1.2) · t^1.83 pouces, avec t le temps de vol et Sg le facteur de stabilité
  de Miller dans l'atmosphère du tir. Rayures à droite : la balle dérive à droite, donc la correction va à gauche.
* **C'est une formule empirique, établie pour des balles de fusil supersoniques bien stabilisées : une estimation, pas une mesure.**
  Pour la CZ457 (.22 LR, ≈ Mach 1 au départ) elle donne 1.4 clic à 100 m : à prendre comme un ordre de grandeur et à confronter au tir réel avant de l'activer.

**BC par vitesse / multi-BC** (fiche du profil → « BC par vitesse (facultatif) », 2 à 4 paliers).
* Chaque palier = un BC et la vitesse **à partir de laquelle** il vaut (m/s) : il s'applique à cette vitesse et au-dessus, jusqu'au seuil du palier suivant ;
  sous le plus bas seuil, le dernier BC continue de s'appliquer. Exemple (valeurs inventées) : 0.50 dès 760 m/s, 0.48 dès 610 m/s, 0.45 dès 1 m/s.
  Les paliers peuvent être saisis dans le désordre ; un seul palier est refusé (c'est le BC du profil).
* La vitesse comparée aux seuils est celle de la balle **par rapport à l'air**. Le modèle (G1 ou G7) reste commun ; le BC unique du profil est ignoré dès que
  deux paliers sont saisis. Le zéro utilise lui aussi les paliers.
* La courbe de traînée personnalisée (table Mach / Cd, type radar Doppler) est décrite dans la rubrique suivante.

**Où ça se voit.** Écran Tir : une carte « Inclus dans les corrections » (absente tant que rien n'est actif) donne la part de chaque effet à la distance affichée.
Écran Tableau : les effets compris sont listés sous le titre, sur l'image PNG et dans le CSV (jamais la latitude).

**Validation** (`node test/validate.mjs`, partie D).
* Recoupement avec `py_ballisticcalc` 3.1.1 (`test/xcheck-step3.json`, régénérable avec `test/gen_xcheck.py`) :
  * Coriolis 3D (nord, est, ouest, hémisphère sud, équateur, vent oblique) : dérive ≤ 0.005 MOA, vitesse ≤ 0.06 %, hauteur au même niveau que sans Coriolis (≤ 0.014 MOA ; 0.13 MOA avec vent oblique, voir plus haut) ;
  * dérive gyroscopique : 35 points (.22 LR, .308, 6.5, froid / altitude) et rayures à gauche, écart < 0.01 MOA ;
  * multi-BC : contre une table de traînée à échelon exact intégrée par la bibliothèque, vitesse ≤ 0.07 %, hauteur ≤ 0.08 MOA, dérive ≤ 0.002 MOA. Le multi-BC natif de la
    bibliothèque ne sert que de corroboration (≤ 0.15 MOA à 1000 m) : il n'évalue le BC qu'aux nœuds de la table (pas de 0.05 Mach) et lisse donc l'échelon.
* Formules exactes sans traînée (BC 10⁶) : déviation ω·sin(lat)·D·T et Eötvös ω·cos(lat)·D·T à 1.5 % près ; signes, symétries, nullité à l'équateur et au pôle.
* Multi-BC : le palier bas n'a aucun effet tant que la vitesse reste au-dessus du seuil (identique à l'octet près), résultat entre les deux BC uniques, ordre de saisie sans effet.
* Contrôle de la validation elle-même : dix modifications volontaires du moteur (signes des termes de Coriolis, sin/cos, exposant de Litz, seuil de palier, palier inversé, Coriolis dans le zéro, Coriolis ignoré) font toutes échouer au moins un test ; seul le terme de Coriolis le long de la trajectoire (< 0.003 m/s, sans effet mesurable) n'est détectable par aucun test.

## Courbe de traînée personnalisée — ce qui a été fait

Fiche du profil → « Courbe de traînée personnalisée (facultatif) ». Pour une balle dont tu as la courbe **réelle** (mesures radar Doppler du fabricant).
* **Saisie** : une ligne par point, « Mach  Cd », de 5 à 200 points, collés dans la zone de saisie ou lus depuis un fichier (.csv, .txt, 100 ko au plus). Séparateurs : espaces,
  tabulation, « ; » ou CSV avec virgule ; décimale « . » ou « , » ; lignes vides, commentaires (`#`, `//`) et ligne d'en-tête ignorés. Rien n'est deviné : une ligne douteuse
  est refusée avec son numéro, et rien n'est enregistré tant que la saisie n'est pas valide. Les points peuvent être dans le désordre (triés par Mach).
* **Convention du Cd** : le vrai coefficient de traînée de la balle, rapporté à sa section π·d²/4. Ce n'est ni un BC ni un facteur relatif au G1/G7. Le moteur n'utilise alors
  que la masse et le diamètre du profil (densité sectionnelle m/d²) ; le BC et le modèle G1/G7 du profil ne servent plus. Ordre de grandeur d'une balle de match : 0.12–0.16 sous
  Mach 0.8, 0.35–0.45 à Mach 1, 0.28–0.38 à Mach 2.
* **Interpolation linéaire** entre les points ; hors de la table, le Cd du point d'extrémité est repris tel quel. Une note sous la zone de saisie dit combien de points, quelle
  plage de Mach et où se situe V0 : elle prévient si V0 dépasse la table ou si la table ne descend pas jusqu'au subsonique.
* **Priorité** : courbe > paliers de BC > BC unique. Le zéro utilise lui aussi la courbe. Écran Tir (carte « Inclus dans les corrections »), tableau, PNG et CSV l'indiquent.
* Désactivée par défaut (zone vide) ; un profil ou une sauvegarde d'avant cette version se lit sans changement.

**Validation.**
* Recoupement avec `py_ballisticcalc` 3.1.1 (`test/xcheck-step3.json`, régénérable avec `test/gen_xcheck.py` ; les anciens cas restent identiques à l'octet près) : courbe de 55 points
  à forme variable (.308), courbe grossière de 23 points (6.5), courbe + Coriolis + vent oblique. Vitesse ≤ 0.06 %, hauteur ≤ 0.05 MOA, dérive ≤ 0.001 MOA : l'interpolation linéaire suffit.
* Identités exactes : la table G7 × (m/d²) / BC redonne exactement « G7 + BC » (100, 500, 1000 m) ; Cd ÷ 2 = BC × 2 ; la courbe prime sur modèle, BC et paliers ; table tronquée = table
  prolongée à plat ; Cd + 10 % = plus de chute et moins de vitesse ; le zéro à 900 m suit la courbe.
* Interface (Chromium) : la table G7 convertie, collée dans la feuille, donne exactement les chiffres du profil « G7 + BC » ; l'écran Tir affiche exactement le résultat du moteur ;
  lecture d'un CSV (en-tête, « ; », décimale « , »), fichier trop gros, refus avec numéro de ligne, 320 px sans débordement.

## Étape 4 — ce qui a été fait : onglet « Terrain », croquis du champ de tir depuis une photo

Sixième onglet (Tir, Cibles, **Terrain**, Tableau, Météo, Plus). Principe retenu : **semi-manuel, aidé par les capteurs du téléphone** (aucune analyse d'image).

**Faire un relevé** (Terrain → « Nouveau relevé »).
* Viseur plein écran (`getUserMedia`, caméra arrière, croix centrale). En direct : cap, inclinaison et roulis (`deviceorientationabsolute`, indiqués « instable » s'ils bougent de plus de 2°)
  et précision du GPS. Au bouton « Déclencher » on garde la **moyenne des dernières lectures** des capteurs (8 au plus, moyenne circulaire pour le cap) ; si elles s'écartaient de plus de 3°
  (appareil qui bougeait), le relevé s'ouvre avec un avertissement.
* **Repli** sans caméra (refusée ou absente) ou pour une photo déjà prise : « Photo du téléphone » (`<input type=file capture>`) ou « Galerie », puis le **cap est saisi à la main**
  (avec l'inclinaison, 0° par défaut ; roulis supposé nul). Même chose si les capteurs d'orientation ne répondent pas. Le relevé le dit (« Cap saisi à la main : croquis approximatif »).
* Le relevé est rattaché à l'**emplacement** (donc au dossier) choisi dans Cibles. Photo réduite à 1600 px (JPEG), rangée dans **IndexedDB** (pas dans localStorage) ; le relevé lui-même
  (cap, cibles placées…) est dans l'état de l'application. Cap, inclinaison, roulis et champ de vision se corrigent après coup (« Réglages du relevé »).

**Placer les cibles.** On choisit une cible dans la liste (celles de l'écran Cibles ; la suivante à placer se choisit toute seule) puis on **touche son centre sur la photo**. Zoom ×1 / ×2 / ×4 pour viser
plus finement. Chaque cible placée affiche sa distance (celle du télémètre, jamais déduite de la photo), son **cap**, son **angle de site** et son **dénivelé** D·sin(site) ;
la distance horizontale est D·cos(site). On déplace une cible en la replaçant, on la retire avec « Retirer ».

**Géométrie** (`js/terrain.js`, sans DOM, testé).
* Pixel → direction par rotation 3D : caméra sans distorsion, point principal au centre, focale f = (grand côté / 2) / tan(champ / 2). La matrice des capteurs est celle de la spécification W3C
  (R = Rz(α)·Rx(β)·Ry(γ)) ; **la rotation de l'écran** (`screen.orientation.angle`) est prise en compte, sinon un téléphone tenu en paysage donnerait 90° de roulis. Le relevé garde cap / inclinaison / roulis
  (le calcul en dérive la direction de chaque pixel), pas les angles bruts des capteurs.
* **Champ de vision** : par défaut **66° sur le grand côté de la photo** (valable en portrait comme en paysage : c'est la définition retenue à la place de « champ horizontal »). Il est propre à chaque relevé,
  avec une valeur par défaut réglable (Terrain → « Champ de vision »). **Étalonnage** (à faire une fois, avec le flux de l'application elle-même, qui peut être rogné par rapport à l'appareil photo du téléphone) :
  « Étalonner le champ de vision » dans un relevé → on touche deux points d'un objet dont on connaît la largeur et la distance (un mur de 10 m vu de face à 15 m, par exemple) → le champ de vision est déduit de l'angle entre les deux rayons.
  Deux points distants de moins de 15 % du grand côté sont refusés (trop imprécis), un angle impossible aussi (champ hors de 20°–120°) : rien n'est deviné.

**Sorties** (bouton « Exporter » du relevé : PNG par `deliver()`, Partager ou Télécharger, comme le tableau).
* **Vue de dessus** : tireur en bas, cap de la photo vers le haut, arcs de distance « ronds » (1, 2 ou 5 × 10^k m), champ de la photo en pointillés, **flèche du nord** : magnétique (le cap vient de la boussole du téléphone) ou géographique si la boussole a été étalonnée sur une carte (voir « Boussole »).
* **Profil** : distance horizontale en abscisse, hauteur relative à l'appareil photo en ordonnée ; **échelle verticale exagérée** (×1 à ×100 selon le relief) toujours indiquée en toutes lettres.
* **Photo annotée** : la photo avec un repère et une étiquette (nom, distance, site, dénivelé) par cible, et un bandeau blanc.
* Vue de dessus et profil exportés sont sur **fond blanc** (imprimables) ; à l'écran ils suivent le thème. Ils sont dessinés en SVG puis rendus en PNG avec les polices génériques du téléphone.

**Lien avec le calculateur.** Sur chaque cible placée, case **« Utiliser cet angle de site dans l'écran Cibles »** (désactivée par défaut). Cochée, la correction de cette cible utilise l'angle du croquis (celui du relevé
le plus récent qui la place) au lieu du réglage « Angle de site » de l'écran Tir ; la carte de la cible le dit (« Site +3.2° d'après le croquis »). Seul l'écran Cibles l'utilise : Tir et Tableau gardent le réglage Tir.
Comme la mesure faite pour tirer, le croquis donne l'angle à ± 1° environ : pas mieux.

**Données et vie privée.**
* Rien n'est envoyé : caméra, capteurs et GPS sont traités sur l'appareil. La position du poste de tir (arrondie à ≈ 1 m, avec sa précision) est conservée dans le relevé mais **jamais exportée** (ni PNG, ni sauvegarde).
  Une photo prise dans la galerie n'a pas de position.
* **Sauvegarde JSON** : elle contient les relevés (cap, champ de vision, cibles placées, case « utiliser l'angle ») mais **ni la position GPS ni les photos**. Vue de dessus et profil se redessinent sans la photo ;
  un relevé restauré sans sa photo s'affiche « Photo absente » (on ne peut plus y placer de cible ni exporter la photo annotée). Une restauration **refuse le fichier** si un relevé est invalide (valeur hors plage, champ inconnu, marque hors de la photo) et écarte les relevés d'un emplacement ou d'un dossier inconnu,
  les doublons et les marques sur des cibles qui n'existent plus ; les photos qui n'appartiennent plus à aucun relevé sont effacées d'IndexedDB (au démarrage et après une restauration).
* Garde-fous : supprimer une cible retire sa position de tous les relevés ; un emplacement ou un dossier qui contient des relevés **refuse d'être supprimé** (supprime d'abord les relevés) ; supprimer un relevé demande
  deux appuis et efface sa photo.

**Précision** (annoncée aussi dans l'application). Les angles entre cibles d'une même photo sont bons : avec des cibles à positions connues, les positions sont retrouvées à ± 0.1 % de la distance à partir des pixels enregistrés,
et à ± 2 % avec la précision d'un toucher du doigt (1 px sur un écran de 390 px). Un champ de vision faux de 3 % change l'écart angulaire entre cibles de moins de 4 %. Le **cap absolu** est moins bon : ± 5 à 10°
(l'acier, l'arme, un véhicule perturbent la boussole) ; un cap faux fait tourner tout le croquis sans changer les distances entre cibles. L'**angle de site** est à ± 1° (une inclinaison fausse de 1° décale tous les sites de ≈ 1°).
Suffisant pour un croquis, pas pour remplacer la mesure d'angle de site faite pour tirer.

**Limites.**
* Pas de détection automatique des cibles ni de distance déduite de la photo ; pas de fond de carte hors-ligne ni de modèle d'altitude (30 à 90 m de résolution : trop grossier pour 50 à 300 m). « Topographie » = hauteurs des cibles (point visé).
  Une aide par IA (API Claude) pourrait proposer les cibles, mais elle exige internet et une clé payante : option ultérieure.
* **Non testé sur un vrai téléphone** : la caméra, la boussole et le GPS réels. Les tests utilisent la caméra factice de Chromium et des capteurs simulés ; la convention des capteurs (sens du cap, du roulis, rotation d'écran) est validée par des
  cas calculés à la main, mais **à vérifier au premier relevé** : viser un repère dont le cap est connu (boussole), lever l'appareil (le site doit être positif) et l'incliner vers la droite (le roulis est positif si le côté droit de l'image monte).
* Le champ de vision réel dépend de l'objectif choisi par Chrome : d'où l'étalonnage, à refaire si l'on change de téléphone.
* La barre de 6 onglets a été vérifiée jusqu'à 320 px de large (libellés resserrés sous 380 px) ; à confirmer sur le téléphone.

## Boussole (Plus → Boussole) — ce qui a été fait

Le cap du Terrain vient du capteur d'orientation du téléphone, qui peut être faux de quelques degrés. Une **correction unique** (ajoutée au cap du capteur) le recale sur une référence.

* **Cadran en direct** : rose des vents (lettres toujours droites), cap, cap brut du capteur et correction appliquée, « instable » si les lectures varient de plus de 2°. Le cap est celui de l'axe de la caméra quand l'appareil est à peu près à l'horizontale (comme dans le Terrain),
  et celui du haut de l'écran quand il est à plat (comme une appli boussole) ; ces deux caps ne diffèrent que par le biais du capteur, une même correction vaut donc pour les deux postures.
* **Étalonner sur un cap connu** (la boussole d'une autre appli du téléphone, une direction dont on connaît le cap) : on pose le téléphone à plat et immobile, on « fixe » le cap du capteur, on saisit le cap de référence. Correction = référence − capteur, par le plus court chemin (358° → 2° = +4°).
  Refusé si le capteur bouge de plus de 3° ; une correction de plus de 20° demande une seconde pression pour être confirmée (c'est bien plus que la déclinaison habituelle : souvent une erreur de saisie ou un téléphone près d'une masse métallique).
* **Étalonner sur un repère de la carte** : on choisit sur une carte (Plans, Google Maps, OsmAnd…) un repère net à plus de 300 m, on appuie longuement dessus, on copie ses coordonnées et on les colle (degrés décimaux : `48.8584, 2.2945`, virgule ou point décimal, `N/S/E/O`, adresse `geo:` ; on ne devine pas
  les minutes-secondes). On le vise avec la croix de la caméra (« Viser avec la caméra » : même viseur que le Terrain, sans photo) ou, sans caméra, dos du téléphone face au repère (« Sans caméra » : cap fixé après 3 secondes, précision moindre). Le cap vers le repère est calculé depuis la position GPS (grand cercle).
  L'erreur attendue, atan(√(précision GPS² + 10 m²) / distance), est affichée ; au-delà de 5° (repère trop proche pour la précision du GPS) c'est refusé avec la distance minimale à choisir, au-delà de 2° on prévient. Rien n'est envoyé : la carte n'est pas intégrée (pas de fond de carte hors-ligne, pas de serveur tiers), on prend les coordonnées dans l'appli de cartes déjà installée.
* **Nord géographique** : le cap vers un repère de la carte est donné par rapport au nord géographique, donc la correction absorbe aussi la **déclinaison magnétique** du lieu (quelques degrés en Europe, jusqu'à 15–20° dans certaines régions du monde) : à refaire si l'on change de région. Les relevés du Terrain pris avec une boussole étalonnée sur une carte sont marqués
  « nord géographique » (vue de dessus, export, réglages du relevé) ; sinon c'est le nord magnétique. Un étalonnage sur un cap connu ne change pas cette mention (c'est celle de la référence que tu as choisie).
* **Données** : l'étalonnage est **propre à l'appareil** : il n'est pas dans la sauvegarde JSON, et une restauration ne remplace pas celui du téléphone (il serait faux sur un autre). Un relevé garde son cap corrigé et sa mention « géographique ». « Remettre à zéro » revient au cap brut.
* **Limites** : le cap de référence est aussi précis que ta visée et que ta référence ; l'étalonnage corrige un biais, pas les perturbations locales (acier, véhicule), qui changent d'un endroit à l'autre. **Non testé sur un vrai téléphone** : seuls les capteurs simulés ont servi (voir la rubrique de test ci-dessous).

## Mettre en ligne et installer sur le téléphone

L'installation d'une PWA exige HTTPS. Le plus simple : GitHub Pages (gratuit).

1. Crée un dépôt GitHub et envoie-y **le contenu de ce dossier** (le fichier `index.html` doit être à la racine).
2. Dépôt → *Settings* → *Pages* → *Deploy from a branch* → branche `main`, dossier `/ (root)`.
3. Ouvre `https://<ton-compte>.github.io/<dépôt>/` dans Chrome sur Android, puis menu ⋮ → *Installer l'application*.

Tous les chemins sont relatifs : l'application marche aussi bien à la racine d'un domaine que dans un sous-dossier.
Netlify, Cloudflare Pages ou n'importe quel hébergement statique conviennent de la même façon.

**Mise à jour.** Les fichiers sont mis en cache pour le hors-ligne. Après toute modification, change
`VERSION` en tête de `sw.js` (par exemple `ballistique-v1.0.1`), sinon le téléphone garde l'ancienne version.
Les profils, cibles et réglages sont enregistrés dans le navigateur du téléphone (pas de compte). Hors météo « Ma position »
(coordonnées arrondies envoyées à Open-Meteo, voir l'étape 2), rien n'est envoyé. Pense à la sauvegarde JSON avant de changer de téléphone.

## Essayer en local

```
python3 -m http.server 8080        # puis ouvrir http://localhost:8080
npm test                           # moteur + modules (étapes 2 à 4, sans réseau, sans dépendance)
npm run test:e2e                   # parcours complet dans Chromium (nécessite Playwright, sinon ignoré)
```

## Validation du moteur

`node test/validate.mjs` (73 contrôles) :

* **A. Tes références Strelok** (CZ457, G1 0.132, V0 330 m/s, zéro 50 m, 15 °C / 1000 hPa / 78 %) :
  vitesses à ≤ 0.15 m/s, hauteurs à ≤ 0.06 MOA (Strelok arrondit à 0.1), 100 m = 22 clics,
  150 m = 50.5 clics (→ 51), énergies 141 → 101 J, temps de vol 0.332 s (Strelok : 0.333), stabilité 2.23 exacte.
* **B. Recoupement avec une implémentation indépendante** (`py_ballisticcalc`, données dans `test/xcheck-data.json`,
  régénérables avec `test/gen_xcheck.py`) : G1 et G7, calibre .22 LR / .308 / 6.5 transsonique, air froid et altitude,
  vent à 90° et 45°, angle de site. Écarts maximaux : vitesse ≤ 0.06 % (0.4 % en tir incliné, voir plus bas), hauteur ≤ 0.014 MOA (0.18 MOA à 1000 m
  avec vent oblique, soit 0.3 % de la correction), effet du vent ≤ 0.02 MOA.
* **C. Bon sens physique** : signes du vent, symétrie du site, effet de la température, du vent de face/arrière.
* **D. Étape 3** (38 contrôles) : Coriolis, dérive gyroscopique, multi-BC, détail dans la rubrique **Validation** de l'étape 3.
* **E. Courbe de traînée personnalisée** (9 contrôles) : recoupement `py_ballisticcalc` (3 cas, dans la partie D) et identités exactes, voir la rubrique suivante.
* **G. Terrain** et **H. Boussole** : voir `test/modules.mjs` ci-dessous (modules purs `js/terrain.js` et `js/compass.js`, testés comme le moteur).

`node test/modules.mjs` (212 contrôles) : météo (requête et coordonnées arrondies, réponses valides, incomplètes ou hors plage, réseau coupé,
délai dépassé, conversion du vent), réticule (signes, MOA, SFP, dessins), CSV (décimales, formules neutralisées), sauvegarde
(aller-retour, fichiers invalides ou hostiles), réglages de l'étape 3 (profils d'avant l'étape 3, paliers invalides, Coriolis actif seulement si tout est connu,
sauvegarde sans la latitude), courbe de traînée (lecture du texte collé ou du fichier, refus avec numéro de ligne, priorité courbe > paliers > BC, sauvegarde), thèmes (variables, contrastes, sélecteur) et cohérence du cache hors-ligne.

**Terrain** (partie G de `modules.mjs`, 64 contrôles) : convention des capteurs sur des cas calculés à la main (debout vers un point cardinal, penché, paysage, roulis) et accord avec la matrice W3C (300 orientations × 4 rotations d'écran) ;
pixel → direction → pixel (500 relevés au hasard) ; **cibles à positions connues retrouvées à ± 0.1 %** (pixels enregistrés) et **± 2 %** avec la précision d'un toucher ; effet d'un cap, d'un champ de vision ou d'une inclinaison faux ;
étalonnage (retrouve 70° ; refuse les angles impossibles) ; lissage des capteurs ; vue de dessus et profil (géométrie, échelle, flèche du nord, échappement du HTML, palette d'impression) ;
validation des relevés (champs hors plage, doublons, champs inconnus), sauvegarde sans position GPS, restauration (emplacement inconnu, doublons, plafonds), lien avec les cibles (relevé le plus récent).

**Boussole** (partie H de `modules.mjs`, 27 contrôles) : cap de la boussole à plat, debout et penché (même cap quelle que soit la posture), lecture des coordonnées (formats acceptés, texte refusé), **cap et distance vers un repère recoupés par un calcul vectoriel indépendant** (300 couples, écart 10⁻¹⁰°),
correction par le plus court chemin, erreur attendue et distance minimale, **capteur faussé de ± 20° retrouvé et annulé** (300 tirages), cadran, état local abîmé, étalonnage absent de la sauvegarde, mention « nord géographique » des relevés.

`node test/e2e.mjs` (243 contrôles, Chromium via Playwright, géolocalisation, API météo, caméra factice et capteurs d'orientation simulés) : parcours des trois fonctions,
échecs, hors-ligne avec le service worker, partage simulé, thèmes, petits écrans (320 px), et l'étape 3 (feuille Coriolis avec GPS simulé,
paliers et dérive gyroscopique dans le profil, l'écran affiche exactement ce que calcule le moteur, exports sans latitude), la courbe de traînée (saisie, note en direct, import de fichier, mêmes chiffres que G7 + BC), et le **Terrain** (viseur, relevé avec capteurs et GPS simulés, photo en IndexedDB, placement des cibles par toucher avec zoom, étalonnage, lien avec Cibles, exports PNG décodés, sauvegarde / restauration, repli sans caméra, hors-ligne, 320 px, thèmes) et la **Boussole** (cadran qui suit les capteurs simulés, étalonnage sur un cap connu avec refus et confirmation, sur un repère avec GPS simulé et viseur de visée, effet sur un relevé, sauvegarde / restauration, repli sans caméra, 320 px, thème sable). `SHOTS=dossier` enregistre des captures.

À savoir :
* Le G7 n'a **pas** de référence Strelok (tu n'en as fourni que pour le G1) : il est validé contre la bibliothèque indépendante.
* Pour le tir incliné, la bibliothèque s'écarte de 0.13 % de la vitesse ; une intégration brute indépendante
  donne la même valeur que ce moteur (598.8 m/s), qui est donc retenu.
* Vitesse du son : 341.15 m/s calculés contre 341.5 affichés par Strelok. Effet sur les clics : < 0.02 MOA.

## Ce qui pèse le plus sur les corrections (profil CZ457, 100 m)

| Erreur sur… | Effet à 100 m | à 150 m |
|---|---|---|
| hauteur de lunette +1 cm | −1.0 clic | −1.3 clic |
| BC +0.006 (+4.5 %) | −0.19 clic | −0.50 clic |
| V0 +1 m/s | −0.12 clic | −0.24 clic |

La hauteur de lunette (5.00 cm, **à confirmer**) domine tout : mesure l'axe du canon → centre du tube de la lunette,
puis coche « J'ai mesuré la hauteur de lunette » dans le profil pour retirer l'avertissement.

## Limites connues

* Pas de copie de la base de balles ni des réticules de Strelok : les profils se saisissent à la main.
* Coriolis, dérive gyroscopique et BC par vitesse sont désactivés par défaut (voir « Étape 3 »). La dérive de Litz est une estimation, faite pour des balles
  de fusil supersoniques : pour un .22 LR, ordre de grandeur seulement.
* Le zéro est purement vertical (comme JBM, Strelok, Applied Ballistics) et la dérive affichée est celle de la balle par rapport à l'axe du canon. Si tu règles aussi la
  dérive en zérotant, Coriolis et la dérive gyroscopique sont déjà absorbés à la distance du zéro et comptés en trop d'autant : négligeable pour un .308 à 100 m
  (≤ 0.03 mrad), 0.075 mrad (0.8 clic) pour un .22 LR zéroté à 50 m avec la dérive gyroscopique activée.
* La courbe de traînée personnalisée n'a pas de lien avec une base de données de balles : le Cd se saisit ou se lit depuis un fichier fourni par toi.
* Le Bluetooth (Kestrel) reste à faire et n'est pas testable sans l'appareil ; la mesure d'angle de site par capteur n'a pas pu être
  testée hors du téléphone (saisie manuelle possible ; bouton « ± signe » si le sens est inversé).
* La réponse réelle d'Open-Meteo n'a pas pu être testée depuis l'environnement de développement (réseau restreint) : la requête et le
  format suivent la documentation du service et sont testés avec des réponses simulées. À vérifier une fois sur le téléphone.
* Feuille de partage, GPS, choix de fichier, **caméra et capteurs d'orientation** : seul le comportement du navigateur de bureau a pu être vérifié (partage, caméra et capteurs simulés).
* Le vent du modèle est indicatif ; la pression du modèle correspond à l'altitude du modèle (affichée), pas forcément à la tienne.
* Vérifier les corrections au tir réel avant tout usage sérieux.

## Structure

```
index.html  manifest.webmanifest  sw.js
css/app.css            thèmes et mise en page
js/ballistics.js       moteur (atmosphère, traînée G1/G7, multi-BC et courbe Mach / Cd, RK4 3D avec Coriolis, zéro, tir, dérive gyroscopique, stabilité) — sans DOM
js/drag-tables.js      tables G1 et G7
js/store.js            profils (dont dérive gyroscopique et paliers de BC), état (dont réglage Coriolis et relevés du Terrain), sauvegarde locale, import validé d'une sauvegarde
js/weather.js          météo par position (Open-Meteo, vent → repère du tireur) — sans DOM
js/reticle.js          réticule générique (point de visée, SVG) — sans DOM
js/export.js           CSV, image PNG, images du Terrain (SVG → PNG, photo annotée), livraison du fichier (partage ou téléchargement)
js/terrain.js          Terrain : capteurs → cap / inclinaison / roulis, pixel ↔ direction, étalonnage, vue de dessus et profil (SVG) — sans DOM
js/photos.js           photos des relevés (IndexedDB, réduction à 1600 px)
js/compass.js          Boussole : cap, lecture de coordonnées, cap et distance vers un repère, étalonnage, cadran (SVG) — sans DOM
js/app.js              interface (6 écrans, feuilles de saisie dont Coriolis, profil, viseur et relevé du Terrain)
fonts/  icons/         IBM Plex en local (hors-ligne), icônes
test/                  validate.mjs (moteur), modules.mjs (modules sans DOM), e2e.mjs (navigateur)
                       xcheck-data.json, xcheck-step3.json (références py_ballisticcalc 3.1.1), gen_xcheck.py (les régénère : pip install py-ballisticcalc==3.1.1)
```
