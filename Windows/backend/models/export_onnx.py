#!/usr/bin/env python3
"""
Windows/backend/models/export_onnx.py

Exports official Imageomics BioCLIP 2 (ViT-L/14) visual encoder to ONNX format
for Windows deployment with ONNX Runtime (DirectML / CUDA / CPU).
"""

import os
import sys
import torch
import open_clip

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUTPUT_ONNX = os.path.join(SCRIPT_DIR, "bioclip2_vit_l14.onnx")

class VisualWrapper(torch.nn.Module):
    def __init__(self, visual):
        super().__init__()
        self.visual = visual

    def forward(self, x):
        feat = self.visual(x)
        norm = torch.norm(feat, p=2, dim=-1, keepdim=True)
        return feat / norm

def main():
    if os.path.exists(OUTPUT_ONNX) and os.path.getsize(OUTPUT_ONNX) > 100_000_000:
        print(f"✅ ONNX model already exists at {OUTPUT_ONNX} ({os.path.getsize(OUTPUT_ONNX) // (1024*1024)} MB)")
        return

    print("=== Loading BioCLIP 2 ViT-L/14 for ONNX Export ===")
    model, _, _ = open_clip.create_model_and_transforms('hf-hub:imageomics/bioclip-2')
    model.eval()

    wrapper = VisualWrapper(model.visual)
    dummy_input = torch.randn(1, 3, 224, 224)

    print(f"Exporting to {OUTPUT_ONNX}...")
    torch.onnx.export(
        wrapper,
        dummy_input,
        OUTPUT_ONNX,
        export_params=True,
        opset_version=17,
        do_constant_folding=True,
        input_names=['image'],
        output_names=['embedding'],
        dynamic_axes={'image': {0: 'batch_size'}, 'embedding': {0: 'batch_size'}}
    )

    size_mb = os.path.getsize(OUTPUT_ONNX) // (1024 * 1024)
    print(f"✅ Exported ONNX model successfully: {OUTPUT_ONNX} ({size_mb} MB)")

if __name__ == "__main__":
    main()
