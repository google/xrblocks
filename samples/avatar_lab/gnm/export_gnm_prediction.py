"""Export one GNM Mesh Regressor prediction for Avatar Lab's Head Explorer."""

from datetime import datetime, timezone
import json
from pathlib import Path

import numpy as np


def export_gnm_prediction(prediction, path: str | Path, *, frame: int = 0) -> None:
    """Write one batch entry from GMRModel.predict_from_rois as a face preset."""
    variant = getattr(prediction, "gnm_shape_variant", None)
    if variant is not None and variant != "head":
        raise ValueError(f"Expected GNM shape variant 'head', got '{variant}'")

    batch_size = len(prediction.identity)
    if not 0 <= frame < batch_size:
        raise ValueError(f"Frame {frame} is outside the batch of {batch_size}")

    def select(name, values, shape):
        expected = (batch_size, *shape)
        if values.shape != expected:
            raise ValueError(f"Expected {name} shape {expected}, got {values.shape}")
        row = values[frame]
        if not np.isfinite(row).all():
            raise ValueError(f"Non-finite {name} in frame {frame}")
        return row

    identity = select("identity", prediction.identity, (253,))
    expression = select("expression", prediction.expression, (383,))
    rotations = select("rotations", prediction.rotations, (4, 3)).copy()
    # Joint 0 and translation place the head in the source camera's frame.
    rotations[0] = 0

    path = Path(path)
    preset = {
        "kind": "gnm-face",
        "version": 1,
        "name": path.name.removesuffix(".gnmhead.json"),
        "savedAt": datetime.now(timezone.utc).isoformat(),
        "model": {
            "gnmVersion": getattr(prediction, "gnm_shape_version", "4.0"),
            "identityDim": len(identity),
            "expressionDim": len(expression),
        },
        "params": {
            "identity": identity.tolist(),
            "expression": expression.tolist(),
            "rotations": rotations.flatten().tolist(),
            "translation": [0, 0, 0],
        },
    }
    path.write_text(json.dumps(preset, allow_nan=False), encoding="utf-8")
