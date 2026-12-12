"""Génère test/xcheck-data.json (étapes 1 et 2) et test/xcheck-step3.json (Coriolis, multi-BC) : résultats d'une implémentation
indépendante (py_ballisticcalc 3.1.1) sur plusieurs cas, pour recouper le moteur JS.
Usage : pip install py-ballisticcalc==3.1.1 ; cd test ; python gen_xcheck.py   (la version est épinglée : les fichiers sont reproductibles)"""
import json, warnings
warnings.filterwarnings("ignore")
from py_ballisticcalc import *
from py_ballisticcalc.unit import *
from py_ballisticcalc.drag_model import BCPoint, DragModelMultiBC

def run(name, table, bc, v0, mass_g, d_mm, l_mm, twist_in, h_cm, zero_m, T, P, RH, dists, wind=None, look_deg=0):
    atmo = Atmo(altitude=Distance.Meter(0), pressure=Pressure.hPa(P), temperature=Temperature.Celsius(T), humidity=RH,
                powder_t=Temperature.Celsius(T))
    dm = DragModel(bc, table, weight=Weight.Gram(mass_g), diameter=Distance.Millimeter(d_mm), length=Distance.Millimeter(l_mm))
    ammo = Ammo(dm, Velocity.MPS(v0))
    weapon = Weapon(Distance.Centimeter(h_cm), Distance.Inch(twist_in))
    calc = Calculator()
    calc.set_weapon_zero(Shot(weapon=weapon, ammo=ammo, atmo=atmo), Distance.Meter(zero_m))
    kw = dict(weapon=weapon, ammo=ammo, atmo=atmo)
    if wind: kw['winds'] = [Wind(Velocity.MPS(wind[0]), Angular.Degree(wind[1]))]
    if look_deg: kw['look_angle'] = Angular.Degree(look_deg)
    hit = calc.fire(Shot(**kw), trajectory_range=Distance.Meter(max(dists) + 5), trajectory_step=Distance.Meter(5), extra_data=False)
    rows = []
    for t in hit.trajectory:
        d = round(t.distance >> Distance.Meter)      # distance horizontale demandée
        if d in dists and d > 0:
            D = (t.slant_distance >> Distance.Meter) if look_deg else d   # distance de visée
            rows.append(dict(D=D, v=t.velocity >> Velocity.MPS, t=t.time, moa=-(t.drop_angle >> Angular.MOA),
                             wind_moa=-(t.windage_angle >> Angular.MOA), energy=t.energy >> Energy.Joule))
    return dict(name=name, drag=('G1' if table is TableG1 else 'G7'), bc=bc, v0=v0, mass_g=mass_g, d_mm=d_mm, l_mm=l_mm,
                twist_in=twist_in, h_cm=h_cm, zero_m=zero_m, T=T, P=P, RH=RH, wind=wind, look_deg=look_deg, rows=rows)

D22 = [50, 75, 100, 125, 150]
D308 = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]
cases = [
  run('22LR G1 sec', TableG1, 0.132, 330, 2.592, 5.59, 12.19, 12, 5.0, 50, 15, 1000, 0, D22),
  run('308 G7 standard', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, D308),
  run('308 G7 froid/altitude', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, -5, 900, 0, D308),
  run('308 G7 vent 5 m/s de droite', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, D308, wind=(5, 90)),
  run('308 G7 vent 5 m/s a 45 deg', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, D308, wind=(5, 45)),
  run('308 G7 site +15 deg', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, [100, 200, 300, 400, 500], look_deg=15),
  run('6.5 G1 BC .5 transsonique', TableG1, 0.50, 850, 9.07, 6.72, 33.0, 8, 4.5, 100, 15, 1013.25, 0, D308),
]
json.dump(cases, open('xcheck-data.json', 'w'), indent=1)
for c in cases:
    print(c['name'], [(r['D'], round(r['v'],1), round(r['moa'],2), round(r['wind_moa'],2)) for r in c['rows']][:4])


# ---------------------------------------------------------------------------------------------------------------
# Étape 3 : Coriolis (3D, latitude + cap de tir) et multi-BC. La dérive gyroscopique (Litz) est déjà dans « wind_moa »
# des cas ci-dessus (la bibliothèque l'ajoute dès que la rayure est connue). Écrit xcheck-step3.json.
# Multi-BC en escalier (le BC d'un palier vaut au-dessus de son seuil, jusqu'au seuil suivant), seuils donnés en Mach ici ;
# le test JS les convertit en m/s avec la vitesse du son standard (340.294 m/s). Deux références :
#   « escalier exact » : table de traînée personnalisée dont le Cd est multiplié par BC_réf / BC(Mach), avec un vrai échelon
#                        (deux nœuds à 1e-4 Mach) → le même modèle physique que le moteur JS, intégré par la bibliothèque ;
#   « natif »          : DragModelMultiBC de la bibliothèque, qui n'évalue le BC qu'aux nœuds de la table (pas de 0.05 Mach) :
#                        l'échelon est donc lissé sur ≈ 17 m/s, d'où un écart un peu plus grand (corroboration, pas référence).
def run3(name, table, bc, v0, mass_g, d_mm, l_mm, twist_in, h_cm, zero_m, T, P, RH, dists, lat=None, az=None, wind=None, bands=None, mode='step', curve=None):
    atmo = Atmo(altitude=Distance.Meter(0), pressure=Pressure.hPa(P), temperature=Temperature.Celsius(T), humidity=RH,
                powder_t=Temperature.Celsius(T))
    geo = dict(weight=Weight.Gram(mass_g), diameter=Distance.Millimeter(d_mm), length=Distance.Millimeter(l_mm))
    steps = sorted(bands, key=lambda b: b[1]) if bands else None     # [(BC, seuil_mach)] ; le BC vaut au-dessus de son seuil
    bc_at = lambda m: next(b for b, t in reversed(steps) if m >= t) if m >= steps[1][1] or len(steps) < 2 else steps[0][0]
    if curve:                                                      # Cd réel : BC = densité sectionnelle (facteur de forme 1)
        from py_ballisticcalc.drag_model import sectional_density
        sd = sectional_density(Weight.Gram(mass_g) >> Weight.Grain, Distance.Millimeter(d_mm) >> Distance.Inch)
        dm = DragModel(sd, [dict(Mach=m, CD=cd) for m, cd in curve], **geo)
    elif bands and mode == 'native':
        eps = 1e-6
        pts = [BCPoint(steps[0][0], Mach=steps[1][1] - eps)]       # le palier le plus bas vaut jusqu'au seuil du suivant
        for i in range(1, len(steps)):
            pts.append(BCPoint(steps[i][0], Mach=steps[i][1]))
            if i + 1 < len(steps):
                pts.append(BCPoint(steps[i][0], Mach=steps[i + 1][1] - eps))
        dm = DragModelMultiBC(pts, table, **geo)
    elif bands:
        ref = steps[0][0]
        nodes = {round(r['Mach'], 6): r['CD'] for r in table}
        def cd_lin(m):                                             # Cd standard, interpolation linéaire entre nœuds
            ks = sorted(nodes)
            lo = max(k for k in ks if k <= m); hi = min(k for k in ks if k >= m)
            return nodes[lo] if hi == lo else nodes[lo] + (nodes[hi] - nodes[lo]) * (m - lo) / (hi - lo)
        mach = set(nodes)
        for _, t in steps[1:]:
            mach.update({round(t - 1e-4, 6), round(t, 6)})
        pts = [dict(Mach=m, CD=cd_lin(m) * ref / bc_at(m)) for m in sorted(mach)]
        dm = DragModel(ref, pts, **geo)
    else:
        dm = DragModel(bc, table, **geo)
    ammo = Ammo(dm, Velocity.MPS(v0))
    weapon = Weapon(Distance.Centimeter(h_cm), Distance.Inch(twist_in))
    calc = Calculator()
    calc.set_weapon_zero(Shot(weapon=weapon, ammo=ammo, atmo=atmo), Distance.Meter(zero_m))
    kw = dict(weapon=weapon, ammo=ammo, atmo=atmo)
    if wind: kw['winds'] = [Wind(Velocity.MPS(wind[0]), Angular.Degree(wind[1]))]
    if lat is not None: kw.update(latitude=lat, azimuth=az)
    hit = calc.fire(Shot(**kw), trajectory_range=Distance.Meter(max(dists) + 5), trajectory_step=Distance.Meter(5), extra_data=False)
    rows = []
    for t in hit.trajectory:
        d = round(t.distance >> Distance.Meter)
        if d in dists and d > 0:
            rows.append(dict(D=d, v=t.velocity >> Velocity.MPS, t=t.time, moa=-(t.drop_angle >> Angular.MOA),
                             wind_moa=-(t.windage_angle >> Angular.MOA)))
    out = dict(name=name, drag=('G1' if table is TableG1 else 'G7'), bc=bc, v0=v0, mass_g=mass_g, d_mm=d_mm, l_mm=l_mm,
               twist_in=twist_in, h_cm=h_cm, zero_m=zero_m, T=T, P=P, RH=RH, wind=wind, lat=lat, az=az, bands=bands, native=(mode == 'native'), rows=rows)
    if curve: out['curve'] = curve                                 # (absent des anciens cas : leur fichier reste identique)
    return out

# Courbes de traînée personnalisées (Cd réels) : le Cd du G7 multiplié par un facteur de forme qui dépend du Mach (pas un simple
# BC : la forme de la courbe diffère du G7), puis arrondi à 4 décimales comme dans une table réelle. Valeurs figées dans le JSON.
def g7_cd(m):
    pts = [(r['Mach'], r['CD']) for r in TableG7]
    for (m0, c0), (m1, c1) in zip(pts, pts[1:]):
        if m0 <= m <= m1: return c0 + (c1 - c0) * (m - m0) / (m1 - m0)
    return pts[-1][1]
import math
form = lambda m: 0.93 + 0.07 * math.exp(-((m - 1.05) / 0.35) ** 2)
CURVE_FINE = [(round(0.3 + 0.05 * i, 2), round(g7_cd(0.3 + 0.05 * i) * form(0.3 + 0.05 * i), 4)) for i in range(0, 55)]     # Mach 0.30 à 3.00
CURVE_COARSE = [(round(0.4 + 0.1 * i, 2), round(g7_cd(0.4 + 0.1 * i) * form(0.4 + 0.1 * i), 4)) for i in range(0, 23)]      # Mach 0.4 à 2.6
A308 = (TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0)
cases3 = [
  run3('308 G7 sans Coriolis (rayure a droite)', *A308, D308),
  run3('308 G7 rayure a gauche', TableG7, 0.218, 800, 10.89, 7.82, 31.0, -11, 4.0, 100, 15, 1013.25, 0, D308),
  run3('Coriolis lat 45 N, cap 0 (nord)', *A308, D308, lat=45, az=0),
  run3('Coriolis lat 45 N, cap 90 (est)', *A308, D308, lat=45, az=90),
  run3('Coriolis lat 45 N, cap 270 (ouest)', *A308, D308, lat=45, az=270),
  run3('Coriolis lat 35 S, cap 135', *A308, D308, lat=-35, az=135),
  run3('Coriolis lat 60 N, cap 300 + vent 5 m/s a 60 deg', *A308, D308, lat=60, az=300, wind=(5, 60)),
  run3('Coriolis equateur, cap 90', *A308, D308, lat=0, az=90),
  run3('multi-BC G7 .308, 3 paliers (escalier exact)', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, D308,
       bands=[(0.225, 2.2), (0.215, 1.8), (0.205, 0.5)]),
  run3('multi-BC G7 .308, 3 paliers (multi-BC natif)', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, D308,
       bands=[(0.225, 2.2), (0.215, 1.8), (0.205, 0.5)], mode='native'),
  run3('multi-BC G1 6.5, 3 paliers (escalier exact)', TableG1, 0.50, 850, 9.07, 6.72, 33.0, 8, 4.5, 100, 15, 1013.25, 0, D308,
       bands=[(0.52, 2.2), (0.50, 1.8), (0.46, 0.5)]),
  run3('multi-BC G1 6.5, 3 paliers (multi-BC natif)', TableG1, 0.50, 850, 9.07, 6.72, 33.0, 8, 4.5, 100, 15, 1013.25, 0, D308,
       bands=[(0.52, 2.2), (0.50, 1.8), (0.46, 0.5)], mode='native'),
  run3('multi-BC + Coriolis + vent (escalier exact)', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, D308,
       lat=48, az=70, wind=(4, 120), bands=[(0.225, 2.2), (0.215, 1.8), (0.205, 0.5)]),
  run3('courbe perso (0.05 Mach, forme variable) .308', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, D308, curve=CURVE_FINE),
  run3('courbe perso grossiere (0.1 Mach) 6.5', TableG7, 0.218, 850, 9.07, 6.72, 33.0, 8, 4.5, 100, 15, 1013.25, 0, D308, curve=CURVE_COARSE),
  run3('courbe perso + Coriolis + vent', TableG7, 0.218, 800, 10.89, 7.82, 31.0, 11, 4.0, 100, 15, 1013.25, 0, D308, lat=48, az=70, wind=(4, 120), curve=CURVE_FINE),
]
with open('xcheck-step3.json', 'w') as fh:
    json.dump(cases3, fh, indent=1)
for c in cases3:
    print(c['name'], [(r['D'], round(r['v'],1), round(r['moa'],2), round(r['wind_moa'],3)) for r in c['rows']][::3])
