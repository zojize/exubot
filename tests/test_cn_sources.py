import copy
from hashlib import sha256
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'headhunting'))
import sync_sources


class SourceTest(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.stage = Path(temporary.name)
        self.chars = {f'char_{stars}_operator': {'rarity': f'TIER_{stars}'} for stars in range(3, 7)}
        self.pool = {'gachaPoolId': 'A', 'gachaRuleType': 'NORMAL', 'openTime': 100, 'endTime': 300}
        self.client = [self.pool]
        self.detail = {'availCharInfo': {'perAvailList': [
            {'rarityRank': star - 1, 'charIdList': [f'char_{star}_operator'], 'totalPercent': rate}
            for star, rate in ((3, .4), (4, .5), (5, .08), (6, .02))]},
            'upCharInfo': {'perCharList': [{'rarityRank': 5, 'charIdList': ['char_6_operator'],
                                            'percent': .25, 'count': 1}]},
            'limitedChar': ['char_6_operator'],
            'weightUpCharInfoList': [{'charId': 'char_6_operator', 'rarityRank': 5, 'weight': 500}]}
        self.servers = [{'gachaPoolId': 'A', 'gachaPoolDetail': {'detailInfo': self.detail}}]

    def run_stage(self, now=200):
        raw = json.dumps({'gachaPoolClient': self.servers}).encode()
        inputs = sync_sources.SourceInputs('a' * 40, sha256(raw).hexdigest(), raw)
        files = {'gacha_table.json': {'gachaPoolClient': self.client}, 'character_table.json': self.chars,
                 'charword_table.json': {'charWords': {'char_6_operator_CN_011': {'placeType': 'GACHA'}}}}
        def fetch(url, _limit):
            self.assertIn('/' + inputs.game_revision + '/cn/gamedata/excel/', url)
            return json.dumps(files[url.rsplit('/', 1)[1]]).encode()
        with patch.object(sync_sources, 'fetch_bytes', side_effect=fetch):
            return sync_sources.materialize_sources(inputs, self.stage, now=now)

    def test_join_ignores_newbie_and_unknown_rules_and_reports_the_open_banner(self):
        self.client += [dict(self.pool, gachaPoolId='FUTURE', openTime=250),
                        dict(self.pool, gachaPoolId='CHOICE', gachaRuleType='GACHAWITHSPECIFIED6'),
                        dict(self.pool, gachaPoolId='COLLAB', gachaRuleType='LINKAGE', linkageRuleId='LINKAGE_LOOP6_NEW5')]
        self.servers += [dict(self.servers[0], gachaPoolId=id) for id in ('FUTURE', 'BOOT', 'CHOICE', 'COLLAB')]
        report = self.run_stage()
        self.assertEqual(report['latestPoolId'], 'A')
        self.assertEqual(report['unsupportedRules'], {'CHOICE': 'GACHAWITHSPECIFIED6', 'COLLAB': 'LINKAGE_LOOP6_NEW5'})
        installed = json.loads((self.stage / 'gacha_table.json').read_text())['gachaPoolClient']
        self.assertEqual([p['gachaPoolId'] for p in installed], ['A', 'FUTURE'])
        self.assertEqual(installed[0]['gachaPoolDetail']['detailInfo'], self.detail)
        self.assertEqual(json.loads((self.stage / 'excel/character_table.json').read_text())['char_6_operator']['rarity'], 5)
        self.assertEqual(self.run_stage(now=251)['latestPoolId'], 'FUTURE')

    def test_late_draw_table_delays_only_that_banner_and_joins_on_retry(self):
        self.client += [dict(self.pool, gachaPoolId='NEXT', openTime=250)]
        for now in (200, 251):
            report = self.run_stage(now=now)
            self.assertEqual(report['pendingPoolIds'], ['NEXT'])
            self.assertEqual(report['latestPoolId'], 'A')
            for path in ('excel/gacha_table.json', 'gacha_table.json'):
                installed = json.loads((self.stage / path).read_text())['gachaPoolClient']
                self.assertEqual([p['gachaPoolId'] for p in installed], ['A'])
        self.servers.append(dict(self.servers[0], gachaPoolId='NEXT'))
        report = self.run_stage(now=251)
        self.assertEqual(report['pendingPoolIds'], [])
        self.assertEqual(report['latestPoolId'], 'NEXT')

    def test_bad_rate_up_missing_operator_and_unusable_asset_name(self):
        detail = copy.deepcopy(self.detail)
        for mutation, reason in [
            (lambda d: d['upCharInfo']['perCharList'][0].update(percent=1.1), 'rate-up'),
            (lambda d: d['availCharInfo']['perAvailList'][0].update(totalPercent=.8), 'probabilities'),
            (lambda d: d['weightUpCharInfoList'][0].update(charId='char_7_absent'), 'weighted'),
            (lambda d: d['limitedChar'].append('char_7_absent'), 'limited'),
            (lambda d: d['availCharInfo']['perAvailList'][0].update(charIdList=['char_6_operator']), 'rarity'),
            (lambda d: d['availCharInfo']['perAvailList'][0].update(charIdList=['../char_3_operator']), 'operator ID'),
        ]:
            with self.subTest(reason=reason):
                self.servers[0]['gachaPoolDetail']['detailInfo'] = item = copy.deepcopy(detail)
                mutation(item)
                with self.assertRaisesRegex(ValueError, reason):
                    self.run_stage()
                self.assertFalse((self.stage / 'excel').exists())


if __name__ == '__main__':
    unittest.main()
