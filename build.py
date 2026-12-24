"""原データを取得し、data.js（画面用）と data.ttl（公開用 LOD）を作る。

    python build.py            # raw/ に保存済みのファイルを使う
    python build.py --refresh  # 気象庁・教科書LOD から取り直す（年1回の更新用）

標準ライブラリだけで動く。最後に件数と代表値を検査し、合わなければ止まる。
"""
import csv, datetime, io, json, math, pathlib, re, statistics, sys, time, urllib.parse, urllib.request

HERE = pathlib.Path(__file__).parent
RAW = HERE / "raw"
JMA = "https://www.data.jma.go.jp/sakura/data/"
AMEDAS = "https://www.jma.go.jp/bosai/amedas/const/amedastable.json"
SPARQL = "https://rdf.edudata.jp/sparql-endpoint/textbook"
TB = "https://w3id.org/jp-textbook/"
COS = "https://w3id.org/jp-cos/"
DBP = "http://ja.dbpedia.org/resource/"
NDLSH = "http://id.ndl.go.jp/auth/ndlsh/"
FIRST = 1953  # 累年値の最初の年

# 気象庁の種目名 → DBpedia Japanese の見出し（「生物季節観測指針」が定める種。特定できないものは上位の分類）
CREATURE = dict(
    あじさい="アジサイ", あんず="アンズ", いちょう="イチョウ", うめ="ウメ", かえで="イロハモミジ", かき="カキノキ",
    からまつ="カラマツ", ききょう="キキョウ", くり="クリ", くわ="クワ", さくら="ソメイヨシノ", さざんか="サザンカ",
    さるすべり="サルスベリ", しだれやなぎ="シダレヤナギ", しば="シバ", しろつめくさ="シロツメクサ", すいせん="スイセン属",
    すすき="ススキ", すみれ="スミレ", たんぽぽ="タンポポ", チューリップ="チューリップ", つばき="ツバキ", でいご="デイゴ",
    てっぽうゆり="テッポウユリ", なし="ナシ", のだふじ="フジ_(植物)", ひがんざくら="ヒガンザクラ", ひがんばな="ヒガンバナ",
    もも="モモ", やまつつじ="ヤマツツジ", やまはぎ="ヤマハギ", やまぶき="ヤマブキ", ライラック="ライラック", りんご="リンゴ",
    あきあかね="アキアカネ", あぶらぜみ="アブラゼミ", うぐいす="ウグイス", えんまこおろぎ="エンマコオロギ", かっこう="カッコウ",
    きあげは="キアゲハ", くさぜみ="イワサキクサゼミ", くまぜみ="クマゼミ", さしば="サシバ", しおからとんぼ="シオカラトンボ",
    つくつくほうし="ツクツクボウシ", つばめ="ツバメ", とかげ="ニホントカゲ", とのさまがえる="トノサマガエル",
    にいにいぜみ="ニイニイゼミ", にほんあまがえる="ニホンアマガエル", はるぜみ="ハルゼミ", ひぐらし="ヒグラシ", ひばり="ヒバリ",
    ほたる="ホタル", みんみんぜみ="ミンミンゼミ", もず="モズ", もんしろちょう="モンシロチョウ")
# 本をさがすための件名（国立国会図書館件名標目表）。種の件名がないものは「セミ」「トンボ」のような上位の件名。見つからない6種は入れない
BOOKS = dict(
    あじさい="00560442", あんず="00560286", いちょう="00564327", うめ="00573990", かえで="00564387", かき="00564718", からまつ="00565033",
    ききょう="01191564", くり="00567025", くわ="00567080", さくら="00570069", さざんか="00570242", しだれやなぎ="00574233", しば="00570873",
    すすき="00898119", すみれ="00571678", たんぽぽ="00576619", チューリップ="00573921", つばき="00573490", てっぽうゆり="00574496",
    なし="00568046", のだふじ="00563815", ひがんざくら="00570069", ひがんばな="00563146", もも="00567820", やまつつじ="00573559",
    やまはぎ="00898118", やまぶき="00574221", りんご="00569482", あきあかね="00573267", しおからとんぼ="00573267", うぐいす="00573968",
    えんまこおろぎ="00566638", かっこう="00564730", きあげは="01188603", さしば="00572602", つばめ="00573491", とかげ="00577367",
    とのさまがえる="00564390", にほんあまがえる="00564390", ほたる="00563550", もず="00577143", もんしろちょう="001111046",
    **dict.fromkeys(["あぶらぜみ", "くさぜみ", "くまぜみ", "つくつくほうし", "にいにいぜみ", "はるぜみ", "ひぐらし", "みんみんぜみ"], "00570641"))
EVENT = re.compile("(南下初見|開花|満開|発芽|黄葉|紅葉|落葉|初見|初鳴)$")
# 気象庁が現在も観測している現象（2021年から）
LIVE = {"あじさい開花", "いちょう黄葉", "いちょう落葉", "うめ開花", "かえで紅葉", "かえで落葉", "さくら開花", "さくら満開", "すすき開花"}
PREF = {31: "青森県", 32: "秋田県", 33: "岩手県", 34: "宮城県", 35: "山形県", 36: "福島県", 40: "茨城県", 41: "栃木県", 42: "群馬県",
        43: "埼玉県", 44: "東京都", 45: "千葉県", 46: "神奈川県", 48: "長野県", 49: "山梨県", 50: "静岡県", 51: "愛知県", 52: "岐阜県",
        53: "三重県", 54: "新潟県", 55: "富山県", 56: "石川県", 57: "福井県", 60: "滋賀県", 61: "京都府", 62: "大阪府", 63: "兵庫県",
        64: "奈良県", 65: "和歌山県", 66: "岡山県", 67: "広島県", 68: "島根県", 69: "鳥取県", 71: "徳島県", 72: "香川県", 73: "愛媛県",
        74: "高知県", 81: "山口県", 82: "福岡県", 83: "大分県", 84: "長崎県", 85: "佐賀県", 86: "熊本県", 87: "宮崎県", 88: "鹿児島県"}
PREFS = ["北海道", *PREF.values(), "沖縄県"]
OKINAWA = {"名瀬", "那覇", "南大東島", "宮古島", "石垣島"}


def pref(code):
    n = int(code[:2])
    return "北海道" if n < 30 else "沖縄県" if n > 90 else PREF[n]


def substitute(name, st):
    """代替種目の名前。指針から一つに決まるものだけ返し、決まらなければ空文字。"""
    creature = EVENT.sub("", name)
    return {"さくら": "ひかんざくら" if st in OKINAWA else "えぞやまざくら", "たんぽぽ": "せいようたんぽぽ",
            "かえで": "いたやかえで・おおもみじ・やまもみじのどれか", "すみれ": "りゅうきゅうこすみれ",
            "あぶらぜみ": "りゅうきゅうあぶらぜみ", "くまぜみ": "りゅうきゅうくまぜみ", "ひがんばな": "しょうきずいせん",
            "やまぶき": "やえざきやまぶき", "すいせん": "やえざきすいせん",
            "にいにいぜみ": "みやこにいにい" if st == "宮古島" else "くろいわにいにい",
            "ほたる": "みやこまどぼたる" if st == "宮古島" else "くろいわぼたる",
            "やまつつじ": "えぞむらさきつつじ" if st == "釧路" else ""}.get(creature, "")


# ---- 取得 -------------------------------------------------------------
def get(url, accept="*/*"):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (build.py)", "Accept": accept})
    for wait in (2, 6, None):
        try:
            return urllib.request.urlopen(req, timeout=60).read()
        except OSError:
            if wait is None:
                raise
            time.sleep(wait)


def cached(name, fetch):
    f = RAW / name
    if not f.exists() or "--refresh" in sys.argv:
        data = fetch()
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)
    return f.read_bytes()


def fetch_units(plans):
    uris = " ".join(f"<{TB}{u}>" for u in sorted({u["uri"] for p in plans for u in p["units"]}))
    q = f"""PREFIX s:<http://schema.org/> PREFIX cos:<{COS}>
SELECT ?u ?n ?g ?c WHERE {{ VALUES ?u {{ {uris} }} ?u s:name ?n ; cos:cosItem ?c .
  OPTIONAL {{ ?u s:workExample/s:pagination ?g }} }}"""
    return get(SPARQL + "?" + urllib.parse.urlencode({"query": q}), "application/sparql-results+json")


def fetch_headings():
    q = "PREFIX rdfs:<http://www.w3.org/2000/01/rdf-schema#> SELECT ?u ?l WHERE { VALUES ?u { %s } ?u rdfs:label ?l }" % " ".join(f"<{NDLSH}{i}>" for i in sorted(set(BOOKS.values())))
    return get("https://id.ndl.go.jp/auth/ndla/sparql?" + urllib.parse.urlencode({"query": q}), "application/sparql-results+json")


# ---- 日付 -------------------------------------------------------------
def doy(v):
    return (datetime.date(2001, v // 100, min(v % 100, 28) if v // 100 == 2 else v % 100) - datetime.date(2001, 1, 1)).days


def diff(a, b):
    """b から a までの日数。年をまたいでも -182〜182 に収める。"""
    return (doy(a) - doy(b) + 182) % 365 - 182


def pack(by_year):
    """{年: 平年差} を、1年2文字（平年差+182 の36進数、記録なしは「..」）の文字列にする。"""
    b36 = lambda n: "0123456789abcdefghijklmnopqrstuvwxyz"[n // 36] + "0123456789abcdefghijklmnopqrstuvwxyz"[n % 36]
    return "".join(b36(by_year[y] + 182) if y in by_year else ".." for y in range(FIRST, max(by_year) + 1))


def km(a, b):
    r = math.radians
    h = math.sin(r(b[0] - a[0]) / 2) ** 2 + math.cos(r(a[0])) * math.cos(r(b[0])) * math.sin(r(b[1] - a[1]) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


# ---- 組み立て ----------------------------------------------------------
def build():
    plans = json.loads((HERE / "plans.json").read_text("utf-8"))
    words = json.loads((HERE / "kotoba.json").read_text("utf-8"))

    # 観測地点（アメダス）。同じ県に同名の地点があれば気象台・特別地域観測所（A・B）を優先
    places, station_at, kana = {}, {}, {}
    hira = lambda t: "".join(chr(ord(c) - 96) if "ァ" <= c <= "ヶ" else c for c in t)
    table = json.loads(cached("amedastable.json", lambda: get(AMEDAS)))
    for code, a in sorted(table.items(), key=lambda kv: (kv[1]["type"] not in "AB", kv[0])):
        lat, lon = (round(a[k][0] + a[k][1] / 60, 3) for k in ("lat", "lon"))
        key = pref(code), a["kjName"]
        places.setdefault(key, (lat, lon, a["alt"]))
        kana.setdefault(key, hira(a["knName"]))
        if a["type"] in "AB":
            station_at.setdefault({"南大東": "南大東島"}.get(a["kjName"], a["kjName"]), (*key, lat, lon, a["alt"]))

    # 平年値と、同じ30年間（1991〜2020年）の標準偏差
    codes = re.findall(r"ruinenchi/(\d{3})\.csv", cached("index.txt", lambda: get(JMA + "download_ruinenchi.html")).decode("utf-8", "replace"))
    phen, values, yearly, station_no, mean_off = [], {}, {}, {}, []
    heading = {b["u"]["value"].removeprefix(NDLSH): b["l"]["value"] for b in json.loads(cached("ndlsh.json", fetch_headings))["results"]["bindings"]}
    for code in sorted(set(codes)):
        time.sleep(.2 if "--refresh" in sys.argv else 0)
        rows = list(csv.reader(io.StringIO(cached(f"jma/{code}.csv", lambda: get(f"{JMA}ruinenchi/{code}.csv")).decode("cp932"))))
        name = re.sub(r"の(?=(南下)?(開花|満開|発芽|黄葉|紅葉|落葉|初見|初鳴)$)", "", rows[0][1].strip())  # 「さくらの開花」→「さくら開花」
        head = [h.strip() for h in rows[1]]
        col = head.index("平年値")
        found = []
        for r in rows[2:]:
            if len(r) <= col + 1 or not r[col].strip().isdigit() or int(r[col]) == 0:
                continue
            st, normal, sub = r[1].strip(), int(r[col]), r[col + 1].strip() == "6"
            station_no[st] = r[0].strip().zfill(3)
            kinds = {"6", "7"} if sub else {"8", "9"}
            by_year = {int(h): diff(int(r[j]), normal) for j, h in enumerate(head)
                       if h.isdigit() and r[j].strip().isdigit() and int(r[j]) and r[j + 1].strip() in kinds}
            obs = [v for y, v in by_year.items() if 1991 <= y <= 2020]
            if len(obs) >= 8:
                mean_off.append((abs(statistics.mean(obs)), name, st, normal, len(obs)))
            yearly.setdefault(st, {})[len(phen)] = pack(by_year)
            found.append((st, normal, round(statistics.pstdev(obs)) if len(obs) >= 8 else None, sub))
        if found:
            i = len(phen)
            creature = EVENT.sub("", name)
            plant = EVENT.search(name)[0] in {"開花", "満開", "発芽", "黄葉", "紅葉", "落葉"}
            phen.append({"id": code, "c": creature, "e": EVENT.search(name)[0], "plant": plant, "live": name in LIVE, "dbp": CREATURE[creature],
                         "hint": words["hint"].get(name) or words["hint"][creature], **({"kou": words["kouOf"][name]} if name in words["kouOf"] else {}),
                         **({"book": [BOOKS[creature], heading[BOOKS[creature]]]} if creature in BOOKS else {})})
            for st, normal, sd, sub in found:
                values.setdefault(st, []).append([i, normal, sd, *([substitute(name, st)] if sub else [])])

    stations = []
    for st in sorted(values, key=lambda s: -station_at[s][2]):
        p, _, lat, lon, alt = station_at[st]
        stations.append({"id": station_no[st], "n": st, "k": kana[p, _], "p": p, "lat": lat, "lon": lon, "alt": alt, "v": values[st], "y": yearly[st]})

    # 教科書の単元
    info = {}
    for b in json.loads(cached("units.json", lambda: fetch_units(plans)))["results"]["bindings"]:
        u = info.setdefault(b["u"]["value"].removeprefix(TB), {"cos": set()})
        u["name"] = re.sub(r"^[◎○●②\s　]*(\d+|[０-９]+)?[．.\s　]*", "", b["n"]["value"])
        u["pages"] = re.sub(r"[p.\s]|ページ|表", "", b.get("g", {}).get("value", "")).replace("～", "〜")
        u["cos"].add(b["c"]["value"].removeprefix(COS))
    for p in plans:
        for u in p["units"]:
            i = info[u["uri"]]
            u.setdefault("name", i["name"])
            u.setdefault("pages", i["pages"])
            u["cos"] = sorted(i["cos"])

    by_pref = {p: [] for p in PREFS}
    for (p, n), (lat, lon, alt) in sorted(places.items(), key=lambda kv: -kv[1][0]):
        if min(km((lat, lon), (t["lat"], t["lon"])) for t in stations) <= 200:  # 八丈島・小笠原などは、近くに観測所がないので出さない
            by_pref[p].append([n, lat, lon, alt, kana[p, n]])
    return {"built": datetime.date.today().isoformat(), "phen": phen, "stations": stations, "places": by_pref, "plans": plans, "sekki": words["sekki"], "kou": words["kou"]}, mean_off


# ---- Turtle -----------------------------------------------------------
def turtle(d):
    s = lambda t: json.dumps(t, ensure_ascii=False)
    md = lambda v: f'"--{v // 100:02d}-{v % 100:02d}"^^xsd:gMonthDay'
    out = [f"""# わたしの町の季節ごよみ — 連携データ
# 生物季節の平年値：気象庁「生物季節観測累年値」（{JMA}download_ruinenchi.html）を加工して作成
# 単元：教科書LOD（CC BY 4.0）／ 授業の時期：各出版社が公開する年間指導計画から時期だけを記録
@prefix : <#> .
@prefix schema: <http://schema.org/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix geo: <http://www.w3.org/2003/01/geo/wgs84_pos#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix textbook: <{TB}> .
@prefix cos: <{COS}> .

<> a schema:Dataset ;
  schema:name "わたしの町の季節ごよみ 連携データ"@ja ;
  schema:description "小学校4年理科「季節と生物」の単元、出版社が示す授業の時期、気象庁の生物季節観測の平年値をつなぐデータ"@ja ;
  schema:dateModified "{d['built']}"^^xsd:date ;
  schema:license <https://creativecommons.org/licenses/by/4.0/> ;
  dct:source <{JMA}download_ruinenchi.html>, <https://w3id.org/jp-textbook/>, <https://w3id.org/jp-cos/>, <https://id.ndl.go.jp/auth/ndla/> .

:TeachingPeriod a rdfs:Class ; rdfs:label "授業の時期"@ja ; rdfs:comment "出版社の年間指導計画が示す、ある単元を学ぶ時期"@ja .
:Phenomenon a rdfs:Class ; rdfs:label "生物季節現象"@ja .
:Normal a rdfs:Class ; rdfs:subClassOf schema:Observation ; rdfs:label "平年の起日"@ja ; rdfs:comment "ある観測所で、ある現象が起こった日の1991〜2020年の平均"@ja .
:OldSeason a rdfs:Class ; rdfs:label "七十二候"@ja ; rdfs:seeAlso <{DBP}七十二候> ; dct:source <https://eco.mtk.nao.ac.jp/koyomi/wiki/B5A8C0E12FBCB7BDBDC6F3B8F5.html> ;
  dct:subject cos:82102C3131000000 ; rdfs:comment "太陽の黄経で1年を72に分けた、むかしの季節の名前。黄経315度（立春）から5度ごと"@ja .
:reading a rdf:Property ; rdfs:label "よみ"@ja ; rdfs:domain :OldSeason .
:solarLongitude a rdf:Property ; rdfs:label "始まりの太陽黄経（度）"@ja ; rdfs:domain :OldSeason ; rdfs:range xsd:integer .
:oldSeason a rdf:Property ; rdfs:label "同じできごとをあらわす七十二候"@ja ; rdfs:domain :Phenomenon ; rdfs:range :OldSeason .
:unit a rdf:Property ; rdfs:label "単元"@ja ; rdfs:domain :TeachingPeriod .
:begins a rdf:Property ; rdfs:label "始まりの日"@ja ; rdfs:range xsd:gMonthDay .
:ends a rdf:Property ; rdfs:label "終わりの日"@ja ; rdfs:range xsd:gMonthDay .
:event a rdf:Property ; rdfs:label "現象の種類"@ja ; rdfs:domain :Phenomenon .
:standardDeviationDays a rdf:Property ; rdfs:label "1991〜2020年の標準偏差（日）"@ja ; rdfs:range xsd:integer .
:substitute a rdf:Property ; rdfs:label "代替種目"@ja ; rdfs:comment "標準の種ではなく、気象庁が定めた代わりの種で観測している"@ja .
""".replace("@prefix schema:", "@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .\n@prefix schema:", 1)]
    for p in d["plans"]:
        for k, u in enumerate(p["units"], 1):
            label = f"{p['publisher']}{'（' + p['variant'] + '）' if 'variant' in p else ''}「{u['name']}」{u['when']}"
            out.append(f":{p['id']}-{k} a :TeachingPeriod ; rdfs:label {s(label)}@ja ;\n  :unit textbook:{u['uri']} ; "
                       f"schema:about {', '.join('cos:' + c for c in u['cos'])} ;\n  :begins {md(u['from'])} ; :ends {md(u['to'])} ; dct:source <{p['source']}> .")
    for k, (name, yomi, mean) in enumerate(d["kou"]):
        out.append(f":kou{k + 1} a :OldSeason ; rdfs:label {s(name)}@ja ; :reading {s(yomi)}@ja-Hira ; rdfs:comment {s(mean)}@ja ; :solarLongitude {(315 + 5 * k) % 360} .")
    for p in d["phen"]:
        out.append(f":p{p['id']} a :Phenomenon ; rdfs:label {s(p['c'] + 'の' + p['e'])}@ja ; :event {s(p['e'])}@ja ;\n  "
                   f"schema:about <{DBP}{p['dbp']}> ; dct:subject cos:{'8260243221200000' if p['plant'] else '8260243221100000'}"
                   + (f" ; rdfs:seeAlso <{NDLSH}{p['book'][0]}>" if "book" in p else "")
                   + (f" ; :oldSeason :kou{p['kou'] + 1}" if "kou" in p else "") + " .")
    for t in d["stations"]:
        out.append(f":s{t['id']} a schema:Place ; rdfs:label {s(t['n'])}@ja ; schema:containedInPlace <{DBP}{t['p']}> ;\n  "
                   f"schema:identifier \"47{t['id']}\" ; geo:lat {t['lat']} ; geo:long {t['lon']} ; geo:alt {t['alt']} .")
        for i, v, sd, *sub in t["v"]:
            code = d["phen"][i]["id"]
            out.append(f":n{code}-{t['id']} a :Normal ; schema:observationAbout :s{t['id']} ; schema:measuredProperty :p{code} ; schema:value {md(v)}"
                       + (f" ; :standardDeviationDays {sd}" if sd is not None else "")
                       + (f" ; :substitute {s(sub[0] or '代替種目')}@ja" if sub else "") + " .")
    return "\n".join(out) + "\n"


# ---- 検査 -------------------------------------------------------------
def at_kana(d):
    return next(t["k"] for t in d["stations"] if t["n"] == "京都")


def check(d, mean_off):
    at = lambda st, c, e: next((v for t in d["stations"] if t["n"] == st for i, v, *_ in t["v"] if (d["phen"][i]["c"], d["phen"][i]["e"]) == (c, e)), None)
    n = sum(len(t["v"]) for t in d["stations"])
    assert (len(d["stations"]), n) == (58, 1616), (len(d["stations"]), n)
    assert at("青森", "つばめ", "初見") == 425 and at("東京", "かえで", "紅葉") == 1128 and at("那覇", "さくら", "開花") == 116
    assert sum(len(v) == 4 for t in d["stations"] for v in t["v"]) == 61  # 代替種目
    # 年ごとの記録
    tokyo = next(t for t in d["stations"] if t["n"] == "東京")
    sakura = tokyo["y"][next(i for i, p in enumerate(d["phen"]) if (p["c"], p["e"]) == ("さくら", "開花"))]
    assert int(sakura[:2], 36) - 182 == diff(326, at("東京", "さくら", "開花"))  # 1953年3月26日
    count = sum(len(re.findall(r"[^.]{2}", y)) for t in d["stations"] for y in t["y"].values())
    assert count >= 92117, count
    print(f"年ごとの記録 {count} 件")
    # 自分で計算した30年平均が、公式の平年値と1日以内で一致するか
    bad = sorted(m for m in mean_off if m[0] > 1)
    print(f"平年値 {n} 件、うち {len(mean_off)} 件を30年平均と照合。1日を超える差 {len(bad)} 件", bad[-5:])
    assert len(bad) <= 0.02 * n
    assert all(d["places"].values()) and len(d["places"]) == 47
    assert len(d["kou"]) == 72 and sum("kou" in p for p in d["phen"]) == 11 and at_kana(d) == "きょうと"
    assert len(d["plans"]) == 6 and all(u["name"] and "8260243220000000" in u["cos"] for p in d["plans"] for u in p["units"])


if __name__ == "__main__":
    data, off = build()
    check(data, off)
    (HERE / "data.js").write_text("const DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", "utf-8")
    (HERE / "data.ttl").write_text(turtle(data), "utf-8")
    print("data.js", (HERE / "data.js").stat().st_size, "data.ttl", (HERE / "data.ttl").stat().st_size)
