# QA — PN532 NFC/RFID Module (V3) (`pn532-nfc`)

- **Batch:** batch-17 · **Archetype:** `rfid`
- **Artifacts:** `generate.py`, `model.glb`, `stats.json`, `shots/iso.png`, `shots/top.png`, `shots/front.png`
- **Working/simulation nodes:** LED, Sense

## Stats (from re-imported GLB)
- Size: 43 x 41 x 12.2 mm vs target [43, 41, 12] mm → within tolerance: **True**
- Triangles: 11480 · GLB: 418 KB

## Sub-agent visual QA
- **Defects:** generic RFID board was marked `RC522` with an `MFRC522` chip buried under an amber slab; header had no pin labels; antenna coil traces crossed the corner mounting holes; LED sat on the bottom-right hole ring; no PN532 features.
- **Fixes:** rebuilt as a PN532 NFC V3 module — inset 3-turn antenna coil clear of holes, labelled `PN532` IC with slim amber sense frame, red 2-position DIP switch, decoupling caps, 8-pin header with `SCK MISO MOSI SS VCC GND RST IRQ` labels, LED moved clear, `PN532` / `NFC V3` markings.
- **Verdict:** PASS (20094 tris · 747 KB · 43 × 41 × 12.4 mm, within tolerance)
