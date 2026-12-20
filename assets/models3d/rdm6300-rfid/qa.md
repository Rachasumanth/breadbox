# QA — RDM6300 125 kHz RFID Reader (`rdm6300-rfid`)

- **Batch:** batch-17 · **Archetype:** `rfid`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 40 x 32 x 8.3 mm vs target [40, 32, 8] mm → within tolerance: **True**
- Triangles: 11480 · GLB: 418 KB

## Sub-agent visual QA
- **Defects:** generic RFID board was marked `RC522` with an `MFRC522` chip hidden under an amber slab; header had no pin labels; antenna coil traces crossed the corner mounting holes; LED sat on the bottom-right hole ring.
- **Fixes:** rebuilt as an RDM6300 125 kHz reader — inset 3-turn antenna coil clear of holes, labelled `RDM6300` IC with slim amber sense frame, crystal + cap, 4-pin UART header with `VCC GND TX RX` labels, LED moved clear, `RDM6300` / `125kHz` markings.
- **Verdict:** PASS (13014 tris · 495 KB · 40 × 32 × 8.5 mm, within tolerance)
