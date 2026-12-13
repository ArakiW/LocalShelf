#!/usr/bin/env python3
"""
Windows/backend/cli.py

Headless command-line runtime verification & bird identification tool for LocalShelf Windows.
"""

import os
import sys
import json
import argparse
from datetime import datetime, timezone

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

from models.bioclip2_onnx import BioCLIP2ONNXClassifier, ONNX_PATH, BIN_PATH, MANIFEST_PATH


def main():
    parser = argparse.ArgumentParser(description="LocalShelf Windows Headless Runtime Verification & Bird ID CLI")
    parser.add_argument("--analyze-bird-image", type=str, help="Path to bird image for species analysis")
    parser.add_argument("--mode", choices=["smart", "fast", "diagnostic"], default="smart",
                        help="Inference mode for Mode 1 (default: smart)")
    parser.add_argument("--json", action="store_true", help="Output structured JSON instead of text receipt")
    args = parser.parse_args()

    if not args.analyze_bird_image:
        print("Usage: python cli.py --analyze-bird-image <image_path> [--mode smart|fast|diagnostic] [--json]")
        sys.exit(1)

    img_path = os.path.abspath(args.analyze_bird_image)
    if not os.path.exists(img_path):
        print(f"Error: Target image file not found: {img_path}")
        sys.exit(1)

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    classifier = BioCLIP2ONNXClassifier()

    res1 = classifier.classify(img_path, presence_gate_bypassed=False, mode=args.mode)
    res2 = classifier.classify(img_path, presence_gate_bypassed=True, mode="diagnostic")

    if args.json:
        print(json.dumps({
            "timestamp": now_iso,
            "provider": classifier.active_provider,
            "targetImage": img_path,
            "automatedIngest": res1,
            "diagnosticMode": res2,
        }, ensure_ascii=False, indent=2))
        return

    print("=== LocalShelf Packaged Runtime Verification Receipt ===")
    print(f"Timestamp: {now_iso}")
    print(f"Bundle Path: {os.path.abspath(os.path.join(SCRIPT_DIR, '..'))}")
    print(f"Executable: {os.path.abspath(__file__)}")
    print(f"Resolved Model URL: {ONNX_PATH}")
    print(f"Resolved Binary URL: {BIN_PATH}")
    print(f"Resolved Manifest URL: {MANIFEST_PATH}")
    print(f"Active Provider: BioCLIP2ONNXClassifier + Native Candidate Pack ({classifier.active_provider})")
    print(f"Target Image: {img_path}")
    print("")

    print(f"--- Mode 1: Automated Ingest Pipeline (Gate Active, Mode={args.mode}) ---")
    print(f"Presence Gate Status: {res1['presenceGateStatus']}")
    print(f"Views Evaluated: {res1['viewsEvaluated']} (Adaptive Tiles: {res1['usedAdaptiveTiles']})")
    print(f"Detected Focus Crop: {res1['detectedCrop']}")
    print(f"Raw Top-1 Species: {res1['rawTop1Species']}")
    print(f"Emitted Scientific Name: {res1['emittedScientificName']}")
    print(f"Emitted Common Name (ZH): {res1['emittedCommonNameZH']}")
    print(f"Emitted Common Name (EN): {res1['emittedCommonNameEN']}")
    print(f"Family / Order: {res1['familyZH']} ({res1['family']}) / {res1['orderZH']}")
    print(f"Emitted State: {res1['emittedState']} ({res1['confidenceTier']})")
    print(f"Emitted Confidence: {res1['emittedConfidence']:.4f}")
    if res1.get("lookAlikeAlert"):
        print(f"Look-alike Alert: {res1['lookAlikeAlert']}")
    print("")

    print("--- Mode 2: Diagnostic Regression Mode (1:1 Full Canvas, Gate Bypassed) ---")
    print(f"Presence Gate Status: {res2['presenceGateStatus']}")
    print(f"Raw Top-1 Species: {res2['rawTop1Species']}")
    print(f"Raw Top-1 Confidence: {res2['rawTop1Confidence']:.4f}")
    print(f"Raw Top-1 Logit: {res2['rawTop1Logit']:.4f}")
    print(f"Emitted Scientific Name: {res2['emittedScientificName']}")
    print(f"Emitted Common Name (ZH): {res2['emittedCommonNameZH']}")
    print(f"Emitted Common Name (EN): {res2['emittedCommonNameEN']}")
    print(f"Emitted Taxon Rank: {res2['emittedTaxonRank']}")
    print(f"Emitted State: {res2['emittedState']}")
    print(f"Emitted Confidence: {res2['emittedConfidence']:.4f}")
    print(f"Candidate Vocabulary Size: {res2['candidateVocabularySize']}")
    print(f"Receipt Status: {res2['status']}")
    print("=========================================================")


if __name__ == "__main__":
    main()
