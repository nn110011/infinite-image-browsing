"""Tests for sending the Dynamic Prompts template instead of the expanded prompt.

Run from the repository root::

    python -m unittest tests/unit/test_template_prompt.py
"""
import unittest

from scripts.iib.tool import replace_prompt_with_template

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


if __name__ == "__main__":
    unittest.main()
