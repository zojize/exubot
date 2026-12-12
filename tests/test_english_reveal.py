import sys
from pathlib import Path
import unittest
from unittest.mock import patch

from PIL import ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "headhunting"))
from prepare_english import extract
from renderer import english


class EnglishRevealTest(unittest.TestCase):
    def test_game_lines_replace_early_translations_and_strip_client_markup(self):
        key = "char_4152_morphs"
        values = {"placeType": "GACHA", "charId": key}
        rows = {"charWords": {
            "base": dict(values, wordKey=key, voiceText="Hi, <i>Dr.{@nickname}</i>!"),
            "skin": dict(values, wordKey="skin", voiceText="Wrong skin"),
            "combat": dict(values, wordKey=key, placeType="BATTLE", voiceText="Wrong line"),
        }}
        catalog = extract({key: {"name": "Morpheus"}}, rows)
        self.assertEqual(catalog[key], {"name": "Morpheus", "line": "Hi, Doctor!"})
        self.assertTrue(catalog["char_4240_roland"]["line"])

    def test_missing_translation_keeps_english_card_and_operator_name(self):
        operator = {"class": "PIONEER", "rarity": 5, "line": "中文台词"}
        with patch.object(english, "operators", return_value={}):
            copy = english.recruitment_text("new", operator, "Test")
        self.assertEqual(copy, english.EnglishText("Test", "5-star Vanguard recruited."))

    def test_english_words_and_long_name_fit(self):
        self.assertEqual(english.wrap("A long line of text", 7, len), ["A long", "line of", "text"])
        plate = english.title("Skadi the Corrupting Heart", lambda px, weight: ImageFont.load_default(px))
        self.assertTrue(plate.crop((0, 0, 167, 36)).getbbox())
        self.assertTrue(plate.crop((0, 37, 167, 57)).getbbox())
