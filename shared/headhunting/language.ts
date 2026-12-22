export type Language = 'zh' | 'en'

export function languageFor(locale?: string | null): Language {
  return /^en(?:-|$)/i.test(locale ?? '')
    ? 'en'
    : 'zh'
}

const categories = new Map([
  ['标准寻访', 'Standard Headhunting'],
  ['限定寻访', 'Limited Headhunting'],
  ['中坚寻访', 'Kernel Headhunting'],
  ['联动寻访', 'Collaboration Headhunting'],
  ['跨年欢庆寻访', 'Celebration Headhunting'],
  ['定向甄选', 'Orienteering Headhunting'],
  ['新人特惠寻访', 'New Player Headhunting'],
  ['其他', 'Other'],
])

export function categoryName(name: string, language: Language) {
  return language === 'en'
    ? categories.get(name) ?? name
    : name
}

// The two clients use different pool IDs and rerun dates. Translate the title
// from the receipt and keep its CN edition, even after the banner has retired.
const banners = new Map([
  ['适合多种场合的强力干员', 'Standard Headhunting'],
  ['中坚甄选', 'Kernel Locating'],
  ['联合行动', 'Joint Operation'],
  ['银灰色的荣耀', 'The Glory of SilverAsh'],
  ['搅动潮汐之剑', 'Behold the Sword of Tide'],
  ['鞘中赤红', 'Chi Xiao, the Hidden Dragon'],
  ['龙门特别行动专员寻访', 'Lungmen Spec Ops Headhunting'],
  ['深夏的守夜人', 'Summer Guardians'],
  ['久铸尘铁', 'Forging Steel'],
  ['火舞之人', 'Fire Dancers'],
  ['冰封原野', 'Frozen Land'],
  ['锁与匙的守卫者', 'Keeper of the Lock & Keys'],
  ['凝电之钻', 'Drillelectric'],
  ['热情，膨胀，爆发 !', 'Enthusiasm, Expansion, Explosion!'],
  ['地生五金', 'Earthborn Metals'],
  ['百种兵器', 'Thousand-Headed Arsenal'],
  ['草垛上的风笛声', 'Grassy Bagpipe'],
  ['往日幻象', 'Illusions of the Past'],
  ['遗愿焰火', 'Cremation Last Wish'],
  ['雾漫荒林', 'Misty Wild'],
  ['雪落晨心', 'First Snowfall'],
  ['君影轻灵', 'Lisa of the Valley'],
  ['流沙涡旋', 'Quicksand Vortex'],
  ['不羁逆流', 'Unbound Reflux'],
  ['燃钢之心 暴躁铁皮', 'Heart of Steel: The Raging Ironhide'],
  ['无拘熔火', 'Unfettered Magma'],
  ['瑕光微明', 'Fractured Light'],
  ['勿忘我', 'Forget Me Not'],
  ['自由的囚徒', 'Jail Tiger Unchained'],
  ['麦穗与赞美诗', 'The Wheat And The Anthem'],
  ['月隐晦明', 'Hidden Moon'],
  ['进攻·防守·战术交汇', 'Attack - Defence - Tactical Collide'],
  ['沙海过客', 'Erg Passenger'],
  ['深悼', 'Deep Drown Lament'],
  ['革新交响曲', 'Revolution Symphony'],
  ['从星火中来', 'From the Spark'],
  ['盛夏新星', 'Holiday Stars'],
  ['小丘上的眠柳', 'Saileach on the Hill'],
  ['漂泊于风', 'A Wanderer in the Wind'],
  ['循光道途', 'Path of the Radiant'],
  ['雪融之诺', 'Edelweiss\' Vow'],
  ['跨年欢庆·回首', 'Celebrate & Recollect'],
  ['浊酒澄心', 'Unstrained Liquor, Pellucid Heart'],
  ['火花绽放', 'Spark Blossom'],
  ['炽焰无霾', 'Flame of Immaculacy'],
  ['奔崖怒号', 'Roaring Cliffrunner'],
  ['海蚀', 'Abyss Corrosion'],
  ['不协和音程', 'Dissonanzen'],
  ['沙洲引路人', 'Pathfinder of Sands'],
  ['巨斧与笔尖', 'Great Axe and Pen Nib'],
  ['未曾起誓', 'Never Vowed'],
  ['前路回响', 'The Front That Was'],
  ['轴承与火星', 'Bearings And Sparks'],
  ['斩荆辟路', 'Through A Path of Briars'],
  ['枯焰生花', 'To Bloom From a Dim Flame'],
  ['跨年欢庆·相逢', 'Celebration & Link-Up'],
  ['万象伶仃', 'Solitude Universal'],
  ['春江逢雪', 'Springtide Snowfall'],
  ['砺火成锋', 'Sharpened By Flame'],
  ['犹在影中', 'As In My Adumbration'],
  ['真理孑然', 'Here I Stand'],
  ['执裁者', 'Arbiter Aequissimus'],
  ['射落灾异的风暴', 'The Woe-cleansing Hurricane'],
  ['云间清醒梦', 'Cloudtop Lucid Dreams'],
  ['鸣铳', 'Clank Liberty'],
  ['烁尘烟中', 'From Gleams And Smoke I Emerge'],
  ['宿愿', 'By My Will'],
  ['游邦者', 'The Sojourner'],
  ['跨年欢庆·中坚', 'Celebration - Kernel'],
  ['跨年欢庆·展望', 'Celebration & Vista'],
  ['一线微明', 'Ray of Light'],
  ['千秋一粟', 'Reap of Millenia'],
  ['突破，援助，任务循环', 'Storm, Reinforce, Missions Cycle'],
  ['如死亦终', 'Like Ending Like Death'],
  ['何以为我', 'Our Kind'],
  ['沉向深渊的锚', 'Anchor in the Deep'],
  ['心与镜的印痕', 'Clear Like Hearts, True Like Reflections'],
  ['在流沙上刻印', 'Engraver of Quicksand'],
  ['泰拉饭，呜呼，泰拉饭', 'Terran Food, Ah, Terran Food'],
  ['未致蒙尘', 'Never Gilded'],
  ['恶人寥寥', 'We Mischievous Few'],
  ['证实，完成，指引', 'Confirmation, Completion, Conduction'],
  ['跨年欢庆·愿景', 'Celebration & Vision'],
  ['炽吾生平', 'An Eternity Aflame'],
  ['她们渡船而来', 'And The Canoe\'ll Carry Us To You'],
  ['自火中归还', 'Returned From A Pyre'],
  ['指令·重构', 'Command: Reconstruction'],
  ['布道自由', 'Freedom of Preach'],
  ['永不落幕', 'Dithyramb Unending'],
  ['青霆重明', 'The Rolling Thunder'],
  ['不归花火', 'Hanabi Exiled'],
  ['人偶的歌谣', 'Cantilena Puppae'],
  ['空白频段', 'The Silent Wavelengths'],
  ['以风雪为誓', 'A Shared Oath of Guardianship'],
  ['现实之上六百米', '600 Meters Over the Facts'],
  ['跨年欢庆·希冀', 'Celebration & Hope'],
  ['在凝固的时光中探寻', 'Quester in Frozen Moments'],
  ['劫尽古今', 'Ashes to Ashes, Ages on Ages'],
  ['以我的方式', 'By My Rules'],
  ['辟路之人', 'Rage of the Many'],
  ['承诺', 'Sealed With Time'],
  ['确定性混沌', 'Deterministic Chaos'],
  ['车辙与风的归所', 'Where Tracks and Wind Come Home'],
  ['海渊巡游', 'Voyage Through the Depths'],
  ['将雪投火', 'Cast Snow Into Fire'],
  ['惊奇幻想夜', 'Night of Wonders'],
  ['惊奇幻想夜（先行模拟）', 'Night of Wonders (Preview)'],
  ['星星不愿入睡', 'The Stars Won’t Sleep'],
])

const editionDate = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

export function bannerName(name: string, language: Language) {
  if (language === 'zh')
    return name
  const edition = / \((\d{4})年(\d{1,2})月(\d{1,2})日\)(?:（([\w-]+)）)?$/.exec(name)
  const title = edition
    ? name.slice(0, edition.index)
    : name
  const translated = banners.get(title) ?? categoryName(title, language)
  if (!edition)
    return translated
  const [, year, month, day, id] = edition
  const date = editionDate.format(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  return `${translated} (${date})${id
    ? ` [${id}]`
    : ''}`
}

// Most CN appellations are already English. Keep the global client's spelling
// where it differs, including romanizations of Cyrillic codenames.
const operatorNames = new Map([
  ['practice_morpheus', 'Morpheus'],
  ['practice_roland', 'Roland'],
  ['char_118_yuki', 'Shirayuki'],
  ['char_196_sunbr', 'Gummy'],
  ['char_115_headbr', 'Zima'],
  ['char_1036_fang2', 'Fang the Fire-Sharpened'],
  ['char_194_leto', 'Leto'],
  ['char_4185_amoris', 'Nyamu Yūtenji'],
  ['char_455_nothin', 'Mr. Nothing'],
  ['char_195_glassb', 'Istina'],
  ['char_4184_dolris', 'Uika Misumi'],
  ['char_4186_tmoris', 'Umiri Yahata'],
  ['char_4183_mortis', 'Mutsumi Wakaba'],
  ['char_4055_bgsnow', 'Pozëmka'],
  ['char_197_poca', 'Rosa'],
  ['char_1020_reed2', 'Reed the Flame Shadow'],
  ['char_4182_oblvns', 'Sakiko Togawa'],
  ['char_1052_kalts2', 'Kal\'tsit Esperanta'],
  ['char_4207_branch', 'Vetochki'],
  ['char_4208_wintim', 'Snegurochka'],
  ['char_4218_aigis', 'Aigis'],
  ['char_4223_botany', 'Botani'],
  ['char_4224_turdus', 'Ukusik'],
  ['char_4226_veen', 'Viy'],
  ['char_4244_tocka', 'Toska'],
  ['char_4245_alga', 'Olga'],
  ['char_4246_dminon', 'Territoriya'],
])

export function operatorName(id: string, fallback: string, language: Language, appellation?: string) {
  if (language === 'zh')
    return fallback
  return operatorNames.get(id) ?? (appellation || fallback)
}
