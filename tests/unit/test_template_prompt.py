"""Tests for sending the Dynamic Prompts template instead of the expanded prompt.

Run from the repository root::

    python -m unittest tests/unit/test_template_prompt.py
"""
import unittest

from scripts.iib.tool import replace_prompt_with_template, set_random_seed

PARAMS = "Steps: 20, Sampler: Euler a, CFG scale: 7, Seed: 1, Size: 512x768"


class ReplacePromptWithTemplateTest(unittest.TestCase):
    def test_both_templates_replace_both_prompts(self):
        info = (
            "1girl, red hair, smile\n"
            "Negative prompt: lowres, blurry\n"
            f'{PARAMS}, Template: "1girl, {{red|blue}} hair, __expr__", '
            'Negative Template: "lowres, {blurry|jpeg artifacts}"'
        )
        out = replace_prompt_with_template(info)
        self.assertEqual(
            out.split("\n")[:2],
            ["1girl, {red|blue} hair, __expr__", "Negative prompt: lowres, {blurry|jpeg artifacts}"],
        )
        # The parameters line is kept as it is.
        self.assertEqual(out.split("\n")[-1], info.split("\n")[-1])

    def test_missing_negative_template_keeps_negative_prompt(self):
        info = (
            "a cat\n"
            "Negative prompt: ugly,\n"
            "bad hands\n"
            f'{PARAMS}, Template: "a {{cat|dog}}"'
        )
        out = replace_prompt_with_template(info)
        self.assertEqual(out.split("\n")[:3], ["a {cat|dog}", "Negative prompt: ugly,", "bad hands"])

    def test_multiline_template(self):
        info = f'a cat\n{PARAMS}, Template: "a {{cat|dog}}\\nBREAK\\nsitting"'
        out = replace_prompt_with_template(info)
        self.assertEqual(out.split("\n")[:3], ["a {cat|dog}", "BREAK", "sitting"])
        self.assertNotIn("Negative prompt:", out)

    def test_no_template_returns_none(self):
        self.assertIsNone(replace_prompt_with_template(f"a cat\nNegative prompt: ugly\n{PARAMS}"))
        self.assertIsNone(replace_prompt_with_template("just a prompt"))
        self.assertIsNone(replace_prompt_with_template(""))


class SetRandomSeedTest(unittest.TestCase):
    def test_seed_becomes_minus_one(self):
        info = f"a cat\nNegative prompt: ugly\n{PARAMS}"
        out = set_random_seed(info)
        self.assertEqual(out.split("\n")[:2], ["a cat", "Negative prompt: ugly"])
        self.assertEqual(out.split("\n")[-1], PARAMS.replace("Seed: 1", "Seed: -1"))

    def test_only_the_seed_key_changes(self):
        params = "Steps: 20, Seed: 123456, Variation seed: 42, Variation seed strength: 0.3, Seed resize from: 512x512, Size: 512x768"
        out = set_random_seed(f"a cat\n{params}")
        self.assertEqual(
            out.split("\n")[-1],
            "Steps: 20, Seed: -1, Variation seed: 42, Variation seed strength: 0.3, Seed resize from: 512x512, Size: 512x768",
        )

    def test_seed_in_the_prompt_is_kept(self):
        out = set_random_seed(f"Seed: 5, a cat\n{PARAMS}")
        self.assertEqual(out.split("\n")[0], "Seed: 5, a cat")

    def test_seed_first_param_and_template(self):
        info = f'a cat\nSeed: 99, Steps: 20, Sampler: Euler a, Template: "a {{cat|dog}}"'
        out = set_random_seed(replace_prompt_with_template(info))
        self.assertEqual(out.split("\n"), ["a {cat|dog}", 'Seed: -1, Steps: 20, Sampler: Euler a, Template: "a {cat|dog}"'])

    def test_no_params_line_is_unchanged(self):
        self.assertEqual(set_random_seed("just a prompt"), "just a prompt")
        self.assertEqual(set_random_seed(""), "")


if __name__ == "__main__":
    unittest.main()
