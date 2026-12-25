"""Offline checks using synthetic GMR batches, without images or model weights."""

import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

import numpy as np

from export_gnm_prediction import export_gnm_prediction


class ExportPredictionTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "frame.gnmhead.json"
        self.prediction = SimpleNamespace(
            identity=np.zeros((2, 253), dtype=np.float32),
            expression=np.zeros((2, 383), dtype=np.float32),
            rotations=np.zeros((2, 4, 3), dtype=np.float32),
            translation=np.ones((2, 3), dtype=np.float32),
        )

    def test_selected_frame_keeps_local_pose_only(self):
        prediction = self.prediction
        prediction.gnm_shape_variant = "head"
        prediction.gnm_shape_version = "4.0"
        prediction.identity[1, 15] = 0.5
        prediction.expression[1, 17] = -0.25
        prediction.rotations[1] = np.arange(1, 13).reshape(4, 3) / 100
        original = prediction.rotations.copy()

        export_gnm_prediction(prediction, self.path, frame=1)

        preset = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(preset["kind"], "gnm-face")
        self.assertEqual(preset["model"]["gnmVersion"], prediction.gnm_shape_version)
        params = preset["params"]
        self.assertEqual(params["identity"], prediction.identity[1].tolist())
        self.assertEqual(params["expression"], prediction.expression[1].tolist())
        self.assertEqual(
            params["rotations"], [0, 0, 0] + original[1, 1:].flatten().tolist()
        )
        self.assertEqual(params["translation"], [0, 0, 0])
        np.testing.assert_array_equal(prediction.rotations, original)

    def test_rejects_non_head_variant_even_with_matching_dimensions(self):
        self.prediction.gnm_shape_variant = "openxr_head"
        with self.assertRaisesRegex(ValueError, "openxr_head"):
            export_gnm_prediction(self.prediction, self.path)
        self.assertFalse(self.path.exists())

    def test_rejects_incompatible_or_nonfinite_data_before_writing(self):
        for field, values in [
            ("expression", np.zeros((2, 68))),
            ("rotations", np.zeros((2, 12))),
            ("identity", np.full((2, 253), np.nan)),
        ]:
            with self.subTest(field=field):
                prediction = SimpleNamespace(**{**vars(self.prediction), field: values})
                with self.assertRaisesRegex(ValueError, field):
                    export_gnm_prediction(prediction, self.path)
                self.assertFalse(self.path.exists())

    def test_rejects_out_of_range_frame(self):
        for frame in (-1, 2):
            with self.subTest(frame=frame), self.assertRaises(ValueError):
                export_gnm_prediction(self.prediction, self.path, frame=frame)


if __name__ == "__main__":
    unittest.main()
