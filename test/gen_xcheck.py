"""Génère test/xcheck-data.json : résultats d'une implémentation indépendante (py_ballisticcalc 3.1.1)
sur plusieurs cas, pour recouper le moteur JS. Usage : pip install py-ballisticcalc ; python gen_xcheck.py"""
import json, warnings
warnings.filterwarnings("ignore")
from py_ballisticcalc import *
from py_ballisticcalc.unit import *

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
