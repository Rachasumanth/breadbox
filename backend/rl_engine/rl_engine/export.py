"""Policy export: ONNX (browser preview) + quantized C header + policy-driven firmware bundle."""
from __future__ import annotations

import io
import json
import os
import zipfile
from pathlib import Path
from typing import Any

import numpy as np

from .firmware_template import generate_firmware


def _c_float(x: float) -> str:
    return f"{float(x):.8g}f"


def _tanh_layers(policy: Any) -> list[dict[str, Any]]:
    """Extract [Linear → Tanh]... → action_net [Linear → clamp] from an SB3 PPO policy."""
    import torch.nn as nn

    layers: list[dict[str, Any]] = []
    policy_net = policy.mlp_extractor.policy_net
    modules = list(policy_net) if isinstance(policy_net, nn.Sequential) else [policy_net]
    for mod in modules:
        if isinstance(mod, nn.Linear):
            layers.append({
                "W": mod.weight.detach().cpu().numpy().astype(np.float32).copy(),
                "b": mod.bias.detach().cpu().numpy().astype(np.float32).copy(),
                "activation": "tanh",
            })
    action_net = policy.action_net
    layers.append({
        "W": action_net.weight.detach().cpu().numpy().astype(np.float32).copy(),
        "b": action_net.bias.detach().cpu().numpy().astype(np.float32).copy(),
        "activation": "clamp",
    })
    return layers


def _actor_module(policy: Any):
    import torch
    import torch.nn as nn

    class DeterministicActor(nn.Module):
        def __init__(self, pol):
            super().__init__()
            self.policy = pol

        def forward(self, obs):
            features = self.policy.extract_features(obs, self.policy.pi_features_extractor)
            latent = self.policy.mlp_extractor.forward_actor(features)
            mean = self.policy.action_net(latent)
            return torch.clamp(mean, -1.0, 1.0)

    actor = DeterministicActor(policy)
    actor.eval()
    return actor


def _is_supported_tanh_mlp(policy: Any) -> bool:
    """True when the actor is FlattenExtractor -> (Linear, Tanh)* -> Linear -> clamp."""
    import torch.nn as nn

    extractor = getattr(policy, "pi_features_extractor", None)
    if extractor is None or type(extractor).__name__ != "FlattenExtractor":
        return False
    policy_net = getattr(getattr(policy, "mlp_extractor", None), "policy_net", None)
    if not isinstance(policy_net, nn.Sequential):
        return False
    modules = list(policy_net)
    if len(modules) % 2 != 0:
        return False
    for idx, mod in enumerate(modules):
        expected = nn.Linear if idx % 2 == 0 else nn.Tanh
        if not isinstance(mod, expected):
            return False
    return isinstance(getattr(policy, "action_net", None), nn.Linear)


def _export_tanh_mlp_onnx(layers: list[dict[str, Any]], obs_dim: int, out_path: str) -> None:
    """Build an opset-17, IR-8 ONNX graph directly for a tanh MLP actor."""
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    if not layers:
        raise ValueError("Cannot export empty policy network to ONNX")
    act_dim = int(layers[-1]["W"].shape[0])
    nodes = []
    initializers = []
    cur = "obs"
    for i, layer in enumerate(layers):
        w_name = f"w{i}"
        b_name = f"b{i}"
        initializers.append(numpy_helper.from_array(np.asarray(layer["W"], dtype=np.float32), name=w_name))
        initializers.append(numpy_helper.from_array(np.asarray(layer["b"], dtype=np.float32), name=b_name))
        lin_out = f"lin_{i}"
        nodes.append(helper.make_node("Gemm", [cur, w_name, b_name], [lin_out], name=f"gemm_{i}", transB=1))
        if layer["activation"] == "tanh":
            act_out = f"tanh_{i}"
            nodes.append(helper.make_node("Tanh", [lin_out], [act_out], name=f"tanh_{i}"))
            cur = act_out
        elif layer["activation"] == "clamp":
            initializers.append(numpy_helper.from_array(np.array(-1.0, dtype=np.float32), name="clip_min"))
            initializers.append(numpy_helper.from_array(np.array(1.0, dtype=np.float32), name="clip_max"))
            nodes.append(helper.make_node("Clip", [lin_out, "clip_min", "clip_max"], ["act"], name="clip_act"))
            cur = "act"
        else:
            raise ValueError(f"Unsupported activation in ONNX export: {layer['activation']!r}")
    if cur != "act":
        nodes.append(helper.make_node("Identity", [cur], ["act"], name="act_out"))
    obs_info = helper.make_tensor_value_info("obs", TensorProto.FLOAT, ["batch", obs_dim])
    act_info = helper.make_tensor_value_info("act", TensorProto.FLOAT, ["batch", act_dim])
    graph = helper.make_graph(nodes, "breadbox_policy", [obs_info], [act_info], initializer=initializers)
    onnx_model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=8)
    onnx.checker.check_model(onnx_model)
    onnx.save(onnx_model, out_path)


def export_onnx(model: Any, obs_dim: int, out_path: str) -> dict[str, Any]:
    import onnxruntime as ort
    import torch

    policy = model.policy
    policy.eval()
    actor = _actor_module(policy)
    if _is_supported_tanh_mlp(policy):
        _export_tanh_mlp_onnx(_tanh_layers(policy), obs_dim, out_path)
    else:
        dummy = torch.zeros(1, obs_dim, dtype=torch.float32)
        batch_dim = torch.export.Dim("batch")
        onnx_program = torch.onnx.export(
            actor,
            (dummy,),
            input_names=["obs"],
            output_names=["act"],
            opset_version=18,
            dynamo=True,
            external_data=False,
            dynamic_shapes={"obs": {0: batch_dim}},
        )
        if onnx_program is None:
            raise RuntimeError("torch.onnx.export(dynamo=True) returned no ONNXProgram")
        onnx_program.save(out_path)
    sess = ort.InferenceSession(out_path, providers=["CPUExecutionProvider"])
    test_obs = np.linspace(-1.0, 1.0, obs_dim, dtype=np.float32).reshape(1, -1)
    onnx_out = sess.run(None, {"obs": test_obs})[0][0]
    with torch.no_grad():
        torch_out = actor(torch.from_numpy(test_obs)).numpy()[0]
    max_diff = float(np.max(np.abs(onnx_out - torch_out)))
    return {"size_bytes": os.path.getsize(out_path), "max_diff": max_diff, "test_output": [float(v) for v in onnx_out]}


def write_weights_header(layers: list[dict[str, Any]], obs_dim: int, out_path: str) -> dict[str, Any]:
    dims = [obs_dim] + [int(l["W"].shape[0]) for l in layers]
    lines: list[str] = []
    lines.append("// Auto-generated by Breadbox RL engine — quantized int8 MLP policy weights.")
    lines.append("#ifndef BREADBOX_POLICY_WEIGHTS_H")
    lines.append("#define BREADBOX_POLICY_WEIGHTS_H")
    lines.append("#include <stdint.h>")
    lines.append("")
    lines.append("#if defined(__AVR__)")
    lines.append("#include <avr/pgmspace.h>")
    lines.append("#define BB_PROGMEM PROGMEM")
    lines.append("#define BB_READ_I8(addr, idx) ((int8_t)pgm_read_byte((const uint8_t *)(addr) + (idx)))")
    lines.append("#define BB_READ_I16(addr, idx) ((int16_t)pgm_read_word((const uint16_t *)(addr) + (idx)))")
    lines.append("#define BB_READ_F32(addr, idx) (pgm_read_float((const float *)(addr) + (idx)))")
    lines.append("#else")
    lines.append("#define BB_PROGMEM")
    lines.append("#define BB_READ_I8(addr, idx) ((addr)[idx])")
    lines.append("#define BB_READ_I16(addr, idx) ((addr)[idx])")
    lines.append("#define BB_READ_F32(addr, idx) ((addr)[idx])")
    lines.append("#endif")
    lines.append("")
    lines.append(f"#define BB_POLICY_OBS_DIM {obs_dim}")
    lines.append(f"#define BB_POLICY_LAYERS {len(layers)}")
    lines.append(f"#define BB_POLICY_MAX_DIM {max(dims)}")
    lines.append(f"static const int16_t bb_layer_dims[{len(dims)}] BB_PROGMEM = {{ {', '.join(str(d) for d in dims)} }};")
    lines.append("")
    total_params = 0
    total_bytes = 0
    for i, layer in enumerate(layers):
        W = layer["W"]
        b = layer["b"]
        out_dim, in_dim = W.shape
        max_abs = float(np.max(np.abs(W))) if W.size else 1.0
        scale = (max_abs / 127.0) if max_abs > 1e-12 else 1.0
        Wq = np.clip(np.round(W / scale), -127, 127).astype(np.int8)
        total_params += Wq.size + b.size
        total_bytes += Wq.size + 4 * b.size + 4
        lines.append(f"// Layer {i}: {in_dim} -> {out_dim} ({layer['activation']})")
        lines.append(f"static const float bb_layer_scale_{i} BB_PROGMEM = {_c_float(scale)};")
        flat = ",".join(str(int(v)) for v in Wq.reshape(-1))
        lines.append(f"static const int8_t bb_w{i}[{Wq.size}] BB_PROGMEM = {{ {flat} }};")
        bflat = ",".join(_c_float(float(v)) for v in b.reshape(-1))
        lines.append(f"static const float bb_b{i}[{b.size}] BB_PROGMEM = {{ {bflat} }};")
        lines.append("")
    lines.append("static const float * const bb_layer_scales[] = { " + ", ".join(f"&bb_layer_scale_{i}" for i in range(len(layers))) + " };")
    lines.append("static const int8_t * const bb_layer_weights[] = { " + ", ".join(f"bb_w{i}" for i in range(len(layers))) + " };")
    lines.append("static const float * const bb_layer_bias[] = { " + ", ".join(f"bb_b{i}" for i in range(len(layers))) + " };")
    lines.append("")
    lines.append("#endif // BREADBOX_POLICY_WEIGHTS_H")
    text = "\n".join(lines) + "\n"
    Path(out_path).write_text(text, encoding="utf-8")
    return {"total_params": total_params, "approx_bytes": total_bytes, "dims": dims, "weights_bytes": os.path.getsize(out_path)}


POLICY_RUNNER_H = """// Zero-dependency quantized MLP inference runner (Arduino AVR / ESP32 / host gcc).
#ifndef BREADBOX_POLICY_H
#define BREADBOX_POLICY_H

#include <math.h>
#include "policy_weights.h"

// Pade [7/6] approximation of tanh — accurate to ~1e-4 for |x| < 3.5, no libm calls.
static float bb_tanh(float x) {
  if (x > 3.6f) return 1.0f;
  if (x < -3.6f) return -1.0f;
  float x2 = x * x;
  float num = x * (135135.0f + x2 * (17325.0f + x2 * (378.0f + x2)));
  float den = 135135.0f + x2 * (62370.0f + x2 * (3150.0f + x2 * 28.0f));
  return num / den;
}

// Forward pass: obs[BB_POLICY_OBS_DIM] -> act[2] (clamped to [-1, 1]).
static void bb_policy_forward(const float *obs, float *act) {
  static float buf_a[BB_POLICY_MAX_DIM];
  static float buf_b[BB_POLICY_MAX_DIM];
  float *in = buf_a;
  float *out = buf_b;
  int in_dim = BB_POLICY_OBS_DIM;
  for (int i = 0; i < in_dim; i++) in[i] = obs[i];
  for (int l = 0; l < BB_POLICY_LAYERS; l++) {
    int out_dim = (int)BB_READ_I16(bb_layer_dims, l + 1);
    const int8_t *w = bb_layer_weights[l];
    const float *b = bb_layer_bias[l];
    float sc = BB_READ_F32(bb_layer_scales[l], 0);
    for (int j = 0; j < out_dim; j++) {
      float acc = BB_READ_F32(b, j);
      int row = j * in_dim;
      for (int i = 0; i < in_dim; i++) {
        acc += sc * (float)BB_READ_I8(w, row + i) * in[i];
      }
      if (l == BB_POLICY_LAYERS - 1) {
        if (acc > 1.0f) acc = 1.0f;
        if (acc < -1.0f) acc = -1.0f;
      } else {
        acc = bb_tanh(acc);
      }
      out[j] = acc;
    }
    float *tmp = in;
    in = out;
    out = tmp;
    in_dim = out_dim;
  }
  act[0] = in[0];
  act[1] = in_dim > 1 ? in[1] : 0.0f;
}

#endif // BREADBOX_POLICY_H
"""


def write_wiring_bom_txt(manifest: dict[str, Any], task_name: str) -> str:
    robot = manifest.get("robot", {})
    el = manifest.get("electrical", {})
    lines = [f"Breadbox policy robot — {manifest.get('meta', {}).get('name', 'robot')} ({task_name})", ""]
    lines.append("Motor driver wiring (from compiled manifest):")
    for m in robot.get("motors", []):
        p = m.get("pins", {})
        lines.append(f"  {m['id']}: IN1={p.get('in1')} IN2={p.get('in2')} EN={p.get('en')} driver={m.get('driverId')}")
    lines.append("")
    lines.append("Sensors:")
    for s in manifest.get("sensors", []):
        if s.get("type") in ("ultrasonic", "ir_line"):
            pins = {k: v for k, v in (s.get("pins") or {}).items() if v}
            lines.append(f"  {s['type']} ({s['componentId']}): {pins}")
    lines.append("")
    lines.append("Bill of materials (part counts):")
    counts: dict[str, int] = {}
    for pl in robot.get("placements", {}).values():
        pid = pl.get("partId", "?")
        counts[pid] = counts.get(pid, 0) + 1
    for pid, qty in sorted(counts.items()):
        lines.append(f"  {qty} x {pid}")
    lines.append("")
    lines.append("Notes:")
    lines.append("  - Flash the generated .ino together with policy_weights.h and breadbox_policy.h.")
    lines.append("  - Power motors from the battery via the motor driver; keep the 5V rail for logic only.")
    lines.append("  - The firmware reads the HC-SR04 and runs the quantized policy at the control rate from policy.json.")
    return "\n".join(lines) + "\n"


def export_policy_artifacts(model: Any, manifest: dict[str, Any], task_config: dict[str, Any], out_dir: str, job_name: str = "policy", trained_steps: int = 0, control_hz: int = 20, device: str = "cpu") -> dict[str, Any]:
    """Write policy.onnx, policy.json, policy_weights.h, breadbox_policy.h, firmware + bundle zip."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    obs_names = [t["name"] for t in task_config["obs"]] if isinstance(task_config["obs"][0], dict) else list(task_config["obs"])
    obs_spec = [{"name": n, "scale": 1.0, "clip": 20.0} for n in obs_names]
    obs_dim = len(obs_spec)
    task_name = task_config.get("id", "obstacle_avoidance")
    policy_spec = {
        "name": job_name,
        "task": task_name,
        "obs": obs_spec,
        "action": {"type": "differential_drive", "scale": 1.0, "defaultServoDeg": 90},
        "controlHz": control_hz,
        "inputName": "obs",
        "outputName": "act",
        "trainedSteps": int(trained_steps),
    }
    layers = _tanh_layers(model.policy)
    policy_spec["hidden"] = [int(l["W"].shape[0]) for l in layers[:-1]]
    onnx_path = out / "policy.onnx"
    onnx_info = export_onnx(model, obs_dim, str(onnx_path))
    weights_path = out / "policy_weights.h"
    weights_info = write_weights_header(layers, obs_dim, str(weights_path))
    (out / "breadbox_policy.h").write_text(POLICY_RUNNER_H, encoding="utf-8")
    (out / "policy.json").write_text(json.dumps(policy_spec, indent=1) + "\n", encoding="utf-8")

    max_duty = 0.75 if task_name == "power_safe_driving" else 1.0
    firmware_files = generate_firmware(manifest, policy_spec, task_name, max_duty=max_duty)
    for fname, content in firmware_files.items():
        (out / fname).write_text(content, encoding="utf-8")

    readme = write_wiring_bom_txt(manifest, task_name)
    bundle = out / "firmware_bundle.zip"
    with zipfile.ZipFile(bundle, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("README.txt", readme)
        zf.write(out / "policy.json", "policy.json")
        zf.write(out / "policy_weights.h", "firmware/policy_weights.h")
        zf.write(out / "breadbox_policy.h", "firmware/breadbox_policy.h")
        for fname in firmware_files:
            zf.write(out / fname, f"firmware/{fname}")
        zf.write(onnx_path, "policy/policy.onnx")

    return {
        "policy_spec": policy_spec,
        "onnx": onnx_info,
        "weights": weights_info,
        "files": {
            "policy.onnx": str(onnx_path),
            "policy.json": str(out / "policy.json"),
            "policy_weights.h": str(weights_path),
            "breadbox_policy.h": str(out / "breadbox_policy.h"),
            **{fname: str(out / fname) for fname in firmware_files},
            "firmware_bundle.zip": str(bundle),
        },
    }


def list_artifacts(artifacts_dir: str) -> list[dict[str, Any]]:
    d = Path(artifacts_dir)
    if not d.exists():
        return []
    out = []
    for p in sorted(d.iterdir()):
        if p.is_file():
            out.append({"name": p.name, "size": p.stat().st_size, "modified": p.stat().st_mtime})
    return out
