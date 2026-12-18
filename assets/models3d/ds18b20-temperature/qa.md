# QA — DS18B20 Waterproof Temperature Probe (`ds18b20-temperature`)

- **Batch:** batch-05 · **Archetype:** `sensor_probe`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **46.0 × 8.62 × 7.95 mm** vs target [46, 9, 8] mm → diff [0.0, -0.38, -0.05] mm · within tolerance: **True**
- Triangles: **3756** · GLB: **114 KB** · objects: 21
- Materials: ANIM_Sense_Mat, Dupont_#1A1B1F, Metal_Silver, Probe_Collar, Probe_Steel, Wire_#1B1B1F, Wire_#D22B2B, Wire_#F2C230
- Cameras/lights/textures: none

## Sub-agent visual QA

### Iteration 1 — defects found
1. **Bbox failed:** overall length was 43.14 mm vs 46 mm target (diff −2.86 mm, outside ±2.5 mm tolerance).
2. **Blue slab on probe:** `ANIM_Sense` was a flat blue plate lying on top of the stainless tube, looking like tape rather than part of the sensor.
3. **Wires misaligned / clipping:** the three wires ended at Y = ±0.8 mm instead of the Dupont pin pitch (±2.54 mm), at slightly different X endpoints, with one wire stopping short of the connector and others entering at mismatched depths.
4. **Flat stepped probe tip** and no cable strain relief; probe sat slightly above the ground plane while the connector sat at Z=0.

### Iteration 2 — fixes applied (`batch-05/tweaks.py`)
1. Rebuilt the probe centred to 46 mm length: stainless tube with a rounded spherical closed tip, collar and short black strain-relief sleeve, with the 3-pin Dupont connector at the +X end (overall X −23 … +23 mm).
2. Replaced the sense slab with a slim pulsing `ANIM_Sense` band ring around the probe near the collar.
3. Routed red/black/yellow wires from the sleeve to the exact Dupont pin positions (Y = +2.54 / 0 / −2.54 mm) at Z = 2.6 mm, ending inside the connector body with no gaps or clipping.
4. Set the probe/collar axis at Z = 3.2 mm so the collar touches Z=0 and the Dupont pins define the top at 7.95 mm.

### Re-inspection
Iso/top/front renders confirm rounded stainless probe, blue sense band, collar + sleeve, three neatly fanned wires entering the 3-pin connector aligned with its pins, no clipping, no floating parts; bbox centred X/Y, base at Z=0, all diffs within tolerance.

### Honest limitations
- Connector body width is 8.62 mm vs 9 mm target (diff −0.38 mm); pin tips at 7.95 mm vs 8 mm (−0.05 mm).
- Probe tube bottom sits 0.2 mm above the ground plane while the collar touches Z=0; cable is modelled as three discrete coloured wires rather than a single jacketed cable.

### Verdict: **PASS**
