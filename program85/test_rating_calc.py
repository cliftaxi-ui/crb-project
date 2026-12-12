import unittest
from rating_calc import evaluate, CRITERIA, TARGET_85


class RatingCalcTest(unittest.TestCase):
    def test_target_matrix_gives_85(self):
        r = evaluate(TARGET_85, evidence={k: "proof" for k in CRITERIA})
        self.assertEqual(r["rating"], 85.0)
        self.assertTrue(r["eligible_85"])

    def test_max_is_100(self):
        r = evaluate({k: 10 for k in CRITERIA})
        self.assertEqual(r["rating"], 100.0)

    def test_hard_minimum_blocks_85(self):
        s = dict(TARGET_85)
        s["security"] = 7  # при 7 сумма падает до 84.5, но проверим и с компенсацией
        s["design"] = 10
        r = evaluate(s)
        self.assertIn("security", r["hard_min_failures"])
        self.assertFalse(r["eligible_85"])

    def test_stop_blocker_vetoes_85(self):
        r = evaluate(TARGET_85, blockers=["lead_loss"])
        self.assertFalse(r["eligible_85"])

    def test_bounds_and_types(self):
        for bad in (-1, 11, 5.5, True):
            with self.assertRaises(ValueError):
                evaluate({**TARGET_85, "seo": bad})

    def test_missing_criterion_rejected(self):
        s = dict(TARGET_85)
        del s["faq"]
        with self.assertRaises(ValueError):
            evaluate(s)

    def test_hash_changes_with_score(self):
        a = evaluate(TARGET_85)
        b = evaluate({**TARGET_85, "seo": 10})
        self.assertNotEqual(a["sha256"], b["sha256"])


if __name__ == "__main__":
    unittest.main()
