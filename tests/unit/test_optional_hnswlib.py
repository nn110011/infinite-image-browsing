"""Topic clustering must work without hnswlib (it has no prebuilt Windows wheels).

Without hnswlib, _build_hnsw_index() returns an exact numpy index with the same
knn_query() as hnswlib.Index.

Run from the repository root::

    python -m unittest tests/unit/test_optional_hnswlib.py
"""
import sys
import unittest
from unittest import mock

import numpy as np

from scripts.iib import topic_cluster


class OptionalHnswlibTest(unittest.TestCase):
    def setUp(self):
        self._saved = (topic_cluster._np, topic_cluster._hnswlib, topic_cluster._PERF_DEPS_READY)
        topic_cluster._PERF_DEPS_READY = False
        # A None entry in sys.modules makes `import hnswlib` raise ImportError.
        with mock.patch.dict(sys.modules, {"hnswlib": None}):
            topic_cluster._ensure_perf_deps()

    def tearDown(self):
        topic_cluster._np, topic_cluster._hnswlib, topic_cluster._PERF_DEPS_READY = self._saved

    def test_numpy_is_enough(self):
        self.assertIsNotNone(topic_cluster._np)
        self.assertIsNone(topic_cluster._hnswlib)

    def test_empty_input_builds_no_index(self):
        self.assertIsNone(topic_cluster._build_hnsw_index(None))
        self.assertIsNone(topic_cluster._build_hnsw_index(np.zeros((0, 4), dtype=np.float32)))

    def test_knn_matches_brute_force_cosine(self):
        rng = np.random.default_rng(0)
        centroids = rng.standard_normal((300, 64)).astype(np.float32)
        queries = rng.standard_normal((5, 64)).astype(np.float32)
        idx = topic_cluster._build_hnsw_index(centroids)

        labels, dists = idx.knn_query(queries, k=8)
        self.assertEqual(labels.shape, (5, 8))
        self.assertEqual(dists.shape, (5, 8))

        unit = centroids / np.linalg.norm(centroids, axis=1, keepdims=True)
        for qi, q in enumerate(queries):
            sims = unit @ (q / np.linalg.norm(q))
            expected = np.argsort(-sims, kind="stable")[:8]
            self.assertEqual(labels[qi].tolist(), expected.tolist())
            np.testing.assert_allclose(dists[qi], 1.0 - sims[expected], rtol=1e-5, atol=1e-5)

    def test_k_larger_than_count_and_zero_rows(self):
        centroids = np.array([[1, 0], [0, 0], [0, 1]], dtype=np.float32)
        idx = topic_cluster._build_hnsw_index(centroids)
        labels, _ = idx.knn_query(np.array([[0.9, 0.1]], dtype=np.float32), k=10)
        # All three come back, nearest first; the all-zero row is never ahead of a real match.
        self.assertEqual(labels[0].tolist(), [0, 2, 1])


if __name__ == "__main__":
    unittest.main()
