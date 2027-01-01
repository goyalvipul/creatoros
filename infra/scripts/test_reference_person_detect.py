"""Decoder tests using fixture logits; no network, weights or GPU required."""
import importlib.util
import pathlib
import unittest

import numpy as np

script = pathlib.Path(__file__).with_name('reference-person-detect.py')
spec = importlib.util.spec_from_file_location('person_detect', script)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class PersonDetectionTests(unittest.TestCase):
    def test_zero_person(self):
        logits = np.zeros((1, 84, 4), dtype=np.float32)
        self.assertEqual(mod.decode_persons(logits, 640, 480), [])

    def test_one_person(self):
        logits = np.zeros((1, 84, 4), dtype=np.float32)
        logits[0, :4, 0] = (320, 320, 160, 320)
        logits[0, 4, 0] = .91
        detections = mod.decode_persons(logits, 640, 480)
        self.assertEqual(len(detections), 1)
        self.assertAlmostEqual(detections[0][1], .91, places=4)

    def test_two_people_and_nms(self):
        logits = np.zeros((1, 4, 84), dtype=np.float32)
        logits[0, 0, :5] = (160, 320, 130, 350, .94)
        logits[0, 1, :5] = (470, 320, 130, 350, .89)
        logits[0, 2, :5] = (160, 320, 130, 350, .80)  # duplicate suppressed
        detections = mod.decode_persons(logits, 640, 480)
        self.assertEqual(len(detections), 2)


if __name__ == '__main__':
    unittest.main()
