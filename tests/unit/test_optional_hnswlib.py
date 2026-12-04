"""Topic clustering must work without hnswlib (it has no prebuilt Windows wheels).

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

    def tearDown(self):
        topic_cluster._np, topic_cluster._hnswlib, topic_cluster._PERF_DEPS_READY = self._saved

    def test_without_hnswlib_no_index_is_built(self):
        # A None entry in sys.modules makes `import hnswlib` raise ImportError.
        with mock.patch.dict(sys.modules, {"hnswlib": None}):
            topic_cluster._ensure_perf_deps()
        self.assertIsNotNone(topic_cluster._np)
        self.assertIsNone(topic_cluster._hnswlib)
        centroids = np.eye(3, dtype=np.float32)
        # None tells the callers to compare against every cluster.
        self.assertIsNone(topic_cluster._build_hnsw_index(centroids))


if __name__ == "__main__":
    unittest.main()
