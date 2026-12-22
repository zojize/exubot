"""Extract English recruitment dialogue into a private, offline renderer bundle."""
import argparse
import hashlib
import json
from pathlib import Path
import re

from sync_sources import GAME_REPO, fetch_bytes, write_json

REVISION = '16e16b9a499d887da24b0d0a3d660d199fa73d66'
TABLES = {
    'character_table': '0c384268500517a03eb09581bc5dad0c31852c35d13e22580dbd32f72dfba292',
    'charword_table': '3a543307ee3472ff14690957ce927e95501fd0b38508ccc27c46fa0e96aea2e8',
}

# English adaptations for operators only available on CN. The English client takes
# precedence once a later snapshot includes their recruitment lines.
CN_ONLY = {
    'char_1015_aglna2': ('Angelina the Mellow Wish',
        "Angelina Ajimu, reporting back for duty… Hehe, you're not used to me being so formal, are you, Doctor?"),
    'char_393_toledo': ('de Toledo',
        "Estefanía Colón de Toledo, descendant of an Iberian admiral. Where's your salute? Pfft, "
        "you're playing along even better than I am! A title wouldn't fool you that easily. Don't humor me."),
    'char_4152_morphs': ('Morpheus',
        "Lead the way. Where's my room? I'm the finest dreamweaver in the Castle of Dreams. "
        "Only the most luxurious room will do. Surely I don't have to tell you that?"),
    'char_4169_caledo': ('Caleido',
        "I'm Caleido, a mirror maker from Kazdel. This office wall is a little bare. "
        "How about a decorative mirror? I can make any kind you like, and I'll give you twenty percent off."),
    'char_4170_hdbell': ('Herdbells',
        "I'm Melita. I'm here to raise livestock. This is Cauliflower, my— "
        "(Beast, herder, together. No choice. No choice!) …my somewhat willing partner."),
    'char_4217_makoto': ('Makoto Yuki',
        "I'm Makoto Yuki. I just transferred here, so I'm still getting my bearings… Could you show me around?"),
    'char_4218_aigis': ('Aigis',
        "Pleased to meet you. I am Aigis. As of today, I will be joining you on your missions. I look forward to it."),
    'char_4219_yukari': ('Yukari Takeba',
        "I'm Yukari Takeba. I'll be studying here for a while. I'm good at archery—"
        "wait, that makes me sound a little dangerous… Anyway, nice to meet you!"),
    'char_4229_aphris': ('Aphrissa',
        "No need to look at me like that, Doctor. I'm just an ordinary Originium technology researcher. "
        "Still suspicious? Hehe, hasn't HR already reviewed my file?"),
    'char_4230_mcnist': ('Mechanist',
        "Authorization code received… Match confirmed… Good, that'll do. I'll handle the rest of the paperwork. "
        "Rhodes Island Elite Operator Mechanist, now under your command."),
    'char_4231_clemnt': ('Clementia',
        "A pleasure, Doctor of Rhodes Island. Your little helper is all coded up and ready to print. "
        "For our first task together, shall we follow local custom and give it a name?"),
    'char_4232_hbound': ('Homebound',
        "I'm Nacho… I do a bit of surveying and modeling… I'm an Ægir from Iberia… "
        "Uh, why are you still looking at me? Was there something else I should say?"),
    'char_4234_pedro': ('Pedro',
        "Codename Pedro. As of today, I'm officially a Rhodes Island operator. "
        "I'll learn the ropes as soon as possible. I look forward to working with you. Mm."),
    'char_4235_thumpy': ('Thumpy',
        "Doctor, I heard working at Rhodes Island means you get to go all sorts of places on field missions "
        "and explore all kinds of—Treatment first? O-okay… I'll remember to send in my application—"),
    'char_4236_tmslot': ('Timeslot',
        "Hi, Doctor! I'm the new communications engineer. My past projects include designing Rim Billiton's "
        "long-range network and C-Columbia's Originium electromagnetic, um, ah—"
        "I had this down perfectly at home. I'm doomed!"),
    'char_4237_jcinta': ('Jacinta',
        "Jacinta Campbell, at your service, Doctor. To mark our first meeting, I brought you some sweet carrot "
        "black tea from Rim Billiton. I hope a cup of it brightens your day."),
    'char_4240_roland': ('Roland',
        "Greetings from Roland, guide to the Castle of Dreams. Thank you for looking after the children. "
        "If you'd like, I'd be delighted to take you into a fairy tale. I promise you won't be disappointed."),
    'char_4241_renatu': ('Renature',
        "I'm honored to have this interview! I can explain the gap in my résumé—"
        "Huh? You don't mind that here? I've already got the job? Really?!"),
    'char_4244_tocka': ('Toska',
        "Doctor, you're the only one here, correct? Good. Please forget everything you think you know about me. "
        "From now on, just call me by the codename on that sheet. Yes, Toska."),
    'char_4245_alga': ('Olga',
        "A pleasure to meet you, Doctor. I am Olga Danilovna Tripoleva. "
        "Of course, in the interest of a lasting friendship, you can simply call me Olga."),
    'char_4246_dminon': ('Territoriya',
        "Names and codenames belong to people. I'm only a phenomenon… a phenomenon sealed in a vessel. "
        "If you must address me, use the term you gave it. Territoriya."),
    'char_4247_oxi': ('Talulah',
        "Hello! What an honor to finally meet you, Doctor of Rhodes Island. Allow me to reintroduce myself. "
        "Talulah Artorius, one of the Infected from Ursus. Come, let's shake hands."),
    'practice_morpheus': ('Morpheus', "Lead the way. Where's my room?"),
    'practice_roland': ('Roland', 'Greetings from Roland, guide to the Castle of Dreams.'),
}


def extract(characters, words):
    operators = {}
    for word in words['charWords'].values():
        if word['placeType'] != 'GACHA' or not word.get('voiceText'):
            continue
        key = word['charId']
        if key not in characters or (key in operators and word.get('wordKey') != key):
            continue
        line = re.sub(r'</?i>', '', word['voiceText'])
        line = re.sub(r'(?:Dr\.\s*|Chief)?\{@nickname\}', 'Doctor', line)
        operators[key] = {'name': characters[key]['name'], 'line': ' '.join(line.split())}
    for key, (name, line) in CN_ONLY.items():
        operators.setdefault(key, {'name': name, 'line': line})
    return operators


def table(name):
    url = f'https://raw.githubusercontent.com/{GAME_REPO}/{REVISION}/en/gamedata/excel/{name}.json'
    data = fetch_bytes(url, 64 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != TABLES[name]:
        raise ValueError(f'Unexpected English game table: {name}')
    return json.loads(data)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path, nargs='?', default=Path(__file__).with_name('en.json'))
    args = parser.parse_args()
    operators = extract(table('character_table'), table('charword_table'))
    write_json(args.destination, {'revision': REVISION, 'operators': operators})
