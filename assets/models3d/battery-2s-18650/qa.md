# QA — 2S 18650 Li-ion Pack (`battery-2s-18650`)

- **Batch:** batch-03 · **Archetype:** `battery_pack` (variant `2s`)
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** `ANIM_Sense`

## Stats (from re-imported GLB)
- Size: **74.7 × 40.23 × 22.4 mm** vs target [75, 40, 22] mm → diff [-0.3, 0.23, 0.4] mm · within tolerance: **True**
- Triangles: **16566** · GLB: **584 KB** · objects: 34
- Materials: ANIM_Sense_Mat, Cell_Band, Cell_Blue, Cell_Green, Cell_Term, Holder_Black, Ink_#C9CCD0, Ink_#F2F2EC, Ink_#F2F4F0, JST_Slot, JST_White, Pack_BusBar, Pack_Contact, Wire_#0F1013, Wire_#D22B2B
- GLB hygiene: 0 cameras, 0 lights, 0 textures/images

## Sub-agent visual QA

**Iteration 1 (baseline):** defects found
- Model was a solid closed black box: both 18650 cells, end contacts, wires and connector were completely buried inside the holder and invisible.
- Label was tiny white text on the lid; blue `ANIM_Sense` bar floated on the top rear edge.
- No red/black leads or holder structure visible.

**Fixes (via `batch-03/tweaks.py`):** rebuilt open holder tub (base, front/back side walls, end walls, centre divider), two 18650 cells (green front, blue back) with silver negative-end bands, button tops, negative end plates, `18650 3.7V` wrap print, `2S 18650 7.4V` / `Li-ion 2600mAh` front label, metal end contacts, series bus bar, white 2-pin JST connector with red and black leads, and a small cyan `ANIM_Sense` lens on the front wall.

**Iteration 2:** defects found
- Connector and leads were on the −X end wall, hidden in the iso view (camera looks from +X/−Y).
- Cell text `18650 3.7V 2600mAh` pushed the GLB to 747 KB / 21.4k tris (above the 700 KB preferred target).

**Fixes:** moved connector, red/black leads and `ANIM_Sense` visibility priority to the +X end (bus bar moved to −X), shortened cell print to `18650 3.7V`, reduced cell/band tessellation → 16.6k tris / 584 KB.

**Iteration 3–4:** defects found
- Black lead was tucked behind the connector in iso view; holder and wire used the same near-black tone, hiding the black lead in top view.

**Fixes:** routed the black lead in a visible arc over the connector into its rear face, set holder to charcoal `#24262B` and black wire to `#0F1013` for contrast.

**Final inspection:** two distinct 18650 cells, open holder, silver contacts, bus bar, white 2-pin connector and both red and black leads are visible in iso/top/front; `2S 18650 7.4V` label is crisp; `ANIM_Sense` lens is flush. **Verdict: PASS.**

## Limitations
- Leads are kept short and looped over the holder end to stay inside the 75 × 40 × 22 mm bbox (no long flying leads).
- Cell wrap print is a flat label tangent to the top of each cylinder; holder walls are simplified (no spring coils).
- Passive pack: only `ANIM_Sense` pulse node is exposed.
