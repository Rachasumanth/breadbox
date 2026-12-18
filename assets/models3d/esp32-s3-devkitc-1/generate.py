#!/usr/bin/env python3
"""Regenerate this single model (owned by batch-07)."""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
sys.path.insert(0, os.path.join(ROOT, 'assets/models3d/_lib'))
sys.path.insert(0, os.path.join(ROOT, 'assets/models3d/_batches/batch-07'))
import blender_kit as K
import iot_kit as I
try:
    import tweaks
except Exception:
    tweaks = None
CFG = json.loads('{"id": "esp32-s3-devkitc-1", "name": "ESP32-S3 DevKitC-1", "archetype": "board_esp32s3", "bbox": [55, 28, 13], "color": "#17191D"}')
K.reset_scene()
I.build(CFG)
if tweaks is not None and hasattr(tweaks, 'apply'):
    tweaks.apply(CFG)
K.finalize(CFG['id'], HERE, expected_bbox_mm=CFG['bbox'], tolerance_mm=2.5,
           views=[('iso', 38, 26, 1000, 750), ('top', 0, 89, 900, 650), ('front', 0, 10, 900, 650)], res_scale=0.82, samples=16)
