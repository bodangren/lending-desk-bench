"""Collect every number of the mockup from the local read-only sources. Writes data.json."""
import collections as C, datetime as dt, glob, json, os, sqlite3, sys, urllib.request
sys.dont_write_bytecode = True
H = os.path.expanduser('~'); Q = H + '/.local/state/ra-quota'; CFG = H + '/.config/ra-quota'
JOBS = os.environ['PICKER_JOBS']   # the folder that holds costorder.py
os.chdir(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, '../harness')
import duel_ratings as D
import routes as REG

WEEK_FROM = '2026-12-25'
TODAY = dt.date.today().isoformat()
FIRM, EARLY = 12, 4            # the limits of duel_ratings.py: MIN_DUELS, LOCAL_PROVISIONAL_MIN
JOB = {'coder': 'building', 'green': 'building', 'red': 'tests', 'strategy': 'planning',
       'review-a': 'reviewing', 'review-b': 'reviewing', 'review-c': 'reviewing',
       'adversarial': 'reviewing', 'spec-review': 'reviewing',
       'acceptance': 'approval', 'phase-acceptance': 'approval', 'final-acceptance': 'approval'}
RATING_JOB = {'build': 'building', 'tests': 'tests', 'review': 'reviewing', 'strategy': 'planning', 'acceptance': 'approval'}

def ro(p): return sqlite3.connect('file:%s?mode=ro' % p, uri=True)
def key_of(route):
    base, _, eff = route.partition('#'); prov, _, m = base.partition('/')
    m = m.split('/')[-1].lower().replace(':free', '-free')
    return m, eff or 'default'
def duel_key(route):   # the name of the duel ratings: one for the two names of one model
    m, eff = key_of(route)
    return D.canonical(m), eff
def listed(fit): return [rate(r) for r in fit if r['role_type'] in RATING_JOB and 'alias_of' not in r]

ev = json.load(open(Q + '/duels/evidence-local.json'))
out = {'made': dt.datetime.now().astimezone().isoformat(timespec='minutes'), 'today': TODAY,
       'fit': ev['published_at'], 'window': ev['ratings_window'], 'week_from': WEEK_FROM}

# --- ratings now, and the ratings at the start of the week by the same fit
def rate(r): return {'job': RATING_JOB[r['role_type']], 'key': r['model']['key'], 'effort': r['effort'], 'rating': r['rating'],
                     'low': r['low'], 'high': r['high'], 'duels': r['duels'], 'free': r['free'], 'firm': not r['provisional'], 'accepted': r['cost']['accepted']}
out['ratings'] = listed(ev['ratings'])
hist = [r for f in sorted(glob.glob(Q + '/duels/history/duel-results-*.json')) for r in json.load(open(f))['results']]
rt = D.load_role_types(CFG + '/cost-order.json')
old = D.fit_ratings(D.apply_role_types(D.merge_results([], hist), rt), '2026-12-24', D.batch_scores(ev), provisional_min=EARLY)
out['before'] = listed(old)

# --- duels since 25 December
c = ro(Q + '/duels/duels.sqlite'); c.row_factory = sqlite3.Row
sides = {(s['duel_id'], s['side']): s for s in c.execute('select * from side')}
rows = list(c.execute('select * from duel order by created_at'))
duels = []
for r in rows:
    pure = all(sides.get((r['id'], s)) is not None and sides[(r['id'], s)]['binding'] == 'bound' and sides[(r['id'], s)]['pure'] == 1 for s in 'ab')
    st = ('norun' if r['state'].startswith('void') else 'open' if r['outcome'] in (None, 'open') else
          'noverdict' if r['outcome'] == 'void' else 'counted' if pure else 'mixed')
    a, b = key_of(r['a_route']), key_of(r['b_route'])
    duels.append({'date': (r['decided_at'] or r['created_at'])[:10], 'at': r['decided_at'] or r['created_at'], 'job': JOB.get(r['role'], 'other'), 'kind': r['kind'],
                  'a': a, 'b': b, 'av': r['a_verdict'], 'bv': r['b_verdict'], 'outcome': r['outcome'], 'finding': r['finding'], 'state': st})
out['duels'] = duels
out['duel_counts'] = dict(C.Counter(d['state'] for d in duels)); out['duel_total'] = len(duels)

# --- token cost of measured runs
o = ro(Q + '/outcomes.sqlite'); o.execute("attach 'file:%s/cost/cost-order.sqlite?mode=ro' as k" % Q)
sql = """select r.role,r.route,r.result,date(r.started_at,'+7 hours'),c.calls,c.input,c.output,c.cache_read,c.cache_write
 from runs r join k.run_cost c on c.run_id=r.id and c.route=r.route join k.run_check v on v.run_id=r.id and v.ran_on=r.route
 where v.state='checked' and v.owned_calls>0 and v.other_calls=0 and v.left_pick=0 and r.result in ('pass','fail','timeout')
 and substr(coalesce(r.notes,''),1,9)<>'inferred:'"""
runs = [{'role': a, 'job': JOB.get(a), 'key': key_of(b)[0], 'effort': key_of(b)[1], 'result': x, 'date': d, 'calls': n, 'tok': [i, u, cr, cw], 'route': b}
        for a, b, x, d, n, i, u, cr, cw in o.execute(sql)]
out['runs'] = [r for r in runs if r['job']]
# Count decisions even when the meter has no cost record. Keep the provider
# and model together. Effort variants belong to the same subscription route.
out['route_work'] = {}
for route in REG.EXACT:
    passed, total, first, last = o.execute("""
        select sum(result='pass'), count(*), min(date(started_at,'+7 hours')),
               max(date(started_at,'+7 hours'))
        from runs where (route=? or substr(route,1,instr(route,'#')-1)=?)
        and result in ('pass','fail','timeout')
    """, (route, route)).fetchone()
    if total:
        out['route_work'][route] = {'pass': passed, 'n': total, 'from': first, 'to': last}
sys.path.insert(0, JOBS)
import costorder
K = ('input', 'output', 'cache_read', 'cache_write')
s = sorted((dict(zip(K, r['tok'])) for r in runs if r['role'] == 'coder'), key=costorder.weighted_tokens)
lo, hi = s[(len(s) - 1) // 2], s[len(s) // 2]
out['typical'] = [(lo[k] + hi[k]) / 2 for k in K]; out['typical_runs'] = len(s)
nores = o.execute("select count(*) from runs r where r.role in ('coder','green') and r.result='abandoned' and r.started_at>='2026-12-25T10'").fetchone()[0]
out['abandoned_build'] = nores

# --- plan budgets measured by the meter: 100 points / points per USD
out['budget'] = {}
for line in reversed(open(Q + '/cost/rates.jsonl').read().splitlines()):
    d = json.loads(line)
    if d.get('budget_rates'):
        for p, v in d['budget_rates'].items():
            h5 = v.get('5h') or {}
            out['budget'][p] = {'window': v['window'], 'pairs': v['pairs'], 'points': v['points'], 'usd': 100 / v['per_usd'] if v.get('per_usd') else None,
                                'usd5h': 100 / h5['per_usd'] if h5.get('per_usd') else None, 'spent_usd': v['points'] / v['per_usd'] if v.get('per_usd') else None}
        out['budget_at'] = d['computed_at']; break
cfg = json.load(open(CFG + '/cost-order.json'))
out['plan_rates'] = {p: {m: x['rates'] for m, x in v.get('models', {}).items()} for p, v in cfg['plans'].items()}
f = sorted(os.listdir(Q + '/cost/tariffs'))
f = [x for x in f if x.startswith('2026')][-1]
t = json.load(open(Q + '/cost/tariffs/' + f))
out['go'] = {m: {'allow': v['allowance'], 'rates': v['rates'], 'tiers': v['tiers'], 'free': v.get('free') is True} for m, v in t['models'].items()}; out['go_read'] = t['valid_from'][:10]

# --- task time and reply speed, from the session database. Only totals leave this block: no text, project or path.
import math, random, statistics as S, time
db = ro(os.environ.get('OPENCODE_DB') or H + '/.local/share/opencode/opencode.db')
def model_time(session):
    """Seconds that the model worked in the first turn, and its reply count. Command and test time is left out:
    it depends on our machine, its load and the lock that lets one heavy test run at a time."""
    total = n = 0
    for typ, data in db.execute('select type,data from session_message where session_id=? order by seq', (session,)):
        if n and typ in ('user', 'idle'): break
        if typ != 'assistant': continue
        t = json.loads(data).get('time', {})
        if not t.get('completed'): continue
        if not t.get('streamed'): return None, 0
        total += t['streamed'] - t['created']; n += 1
    return total / 1000, n
pairs = C.defaultdict(list)   # job -> (side a, side b, log of the time ratio); both sides did the same task
for r in rows:
    j = JOB.get(r['role']); s = [sides.get((r['id'], x)) for x in 'ab']
    if not j or not all(x is not None and x['pure'] == 1 and x['binding'] == 'bound' and x['child'] for x in s): continue
    if r['a_verdict'] not in ('pass', 'fail') or r['b_verdict'] not in ('pass', 'fail'): continue
    (ta, na), (tb, nb) = (model_time(x['child']) for x in s)
    a, b = duel_key(r['a_route']), duel_key(r['b_route'])
    if na >= 3 and nb >= 3 and ta > 0 and tb > 0 and a != b: pairs[j].append((a, b, math.log(ta / tb)))
def fit_time(P):
    m = {k: 0.0 for p in P for k in p[:2]}; of = {k: [p for p in P if k in p[:2]] for k in m}
    for _ in range(100):
        for k in m:
            v = [p[2] + m[p[1]] if p[0] == k else m[p[0]] - p[2] for p in of[k]]
            m[k] = sum(v) / (len(v) + .5)
    return m
out['task_time'] = {}
for j, P in pairs.items():
    n = C.Counter(k for p in P for k in p[:2]); shown = [k for k in n if n[k] >= 5]
    if len(shown) < 2: continue
    rnd = random.Random(1); m = fit_time(P); ref = S.mean(m[k] for k in shown); samples = C.defaultdict(list)
    for _ in range(150):
        b = fit_time([rnd.choice(P) for _ in P]); r0 = S.mean(b.get(k, 0) for k in shown)
        for k in shown:
            if k in b: samples[k].append(b[k] - r0)
    for k in shown:
        z = sorted(samples[k])
        out['task_time']['|'.join((j,) + k)] = {'x': math.exp(m[k] - ref), 'lo': math.exp(z[len(z) // 10]), 'hi': math.exp(z[len(z) * 9 // 10]), 'n': n[k]}
SPEED_DAYS = 30
replies = C.defaultdict(lambda: C.defaultdict(lambda: ([], [])))   # (provider, model) -> day -> first token seconds, tokens a second
for data, in db.execute("select data from session_message where type='assistant' and time_created>?", ((time.time() - SPEED_DAYS * 86400) * 1000,)):
    if '"firstToken"' not in data: continue
    x = json.loads(data); t = x.get('time', {}); k = x.get('tokens'); m = x.get('model', {})
    if not k or x.get('error') or not t.get('firstToken') or not t.get('streamed'): continue
    first, speed = replies[m.get('providerID'), m.get('id')][dt.date.fromtimestamp(t['created'] / 1000).isoformat()]
    first.append((t['firstToken'] - t['created']) / 1000)
    size, gen = k.get('output', 0) + k.get('reasoning', 0), (t['streamed'] - t['firstToken']) / 1000
    if size >= 300 and gen >= 1: speed.append(size / gen)
out['speed'] = []
for (prov, model), days in sorted(replies.items(), key=lambda z: (str(z[0][0]), str(z[0][1]))):
    full = {d: v for d, v in days.items() if len(v[0]) >= 100 and len(v[1]) >= 20}   # a day with few replies says little
    if sum(len(v[0]) for v in full.values()) < 200: continue
    ft = [S.median(v[0]) for v in full.values()]
    out['speed'].append({'via': prov, 'key': model.lower().replace(':free', '-free'), 'first': S.median(ft), 'lo': min(ft), 'hi': max(ft),
                         'tps': S.median(S.median(v[1]) for v in full.values()), 'from': min(full), 'to': max(full), 'days': len(full)})

# --- ratings from the duels of this week only, for the period filter
when = lambda t: dt.datetime.fromisoformat(t.replace('Z', '+00:00'))
live = []
for r in rows:
    if r['outcome'] not in ('a', 'b', 'tie') or when(r['decided_at'] or r['created_at']) > when(ev['published_at']): continue
    s2 = {}
    for s in 'ab':
        k = key_of(r[s + '_route']); s2[s] = {'model_key': k[0], 'effort': k[1], 'verdict': r[s + '_verdict'], 'run_id': r[s + '_run'], 'free': bool(r['b_free']) if s == 'b' else k[0].endswith('-free')}
    ok = all(sides.get((r['id'], s)) is not None and sides[(r['id'], s)]['binding'] == 'bound' and sides[(r['id'], s)]['pure'] == 1 for s in 'ab')
    live.append({'id': r['id'], 'date': r['created_at'][:10], 'role': r['role'], 'role_type': rt.get(r['role']), 'outcome': r['outcome'], 'counted': ok, **s2})
wk = D.fit_ratings(live, TODAY, D.batch_scores(ev), provisional_min=EARLY)
out['weekfit'] = listed(wk)
both = D.fit_ratings(D.apply_role_types(D.merge_results(live, hist), rt), ev['ratings_window']['to'], D.batch_scores(ev), provisional_min=EARLY)
now = {(r['job'], r['key'], r['effort']): (r['rating'], r['duels']) for r in out['ratings']}
mine = {(RATING_JOB[r['role_type']], r['model']['key'], r['effort']): (r['rating'], r['duels']) for r in both if r['role_type'] in RATING_JOB and 'alias_of' not in r}
out['refit_equal'] = now == mine
print('refit from sqlite + history equals the stored ratings:', out['refit_equal'], [(k, now.get(k), mine.get(k)) for k in now if now[k] != mine.get(k)][:5])

# --- the record of each rated entry (model, setting, job), from the same counted duels as the stored fit
every = D.apply_role_types(D.merge_results(live, hist), rt)
sel = D.select_duels(every, ev['ratings_window']['from'], ev['ratings_window']['to'])
rec = C.defaultdict(lambda: C.defaultdict(lambda: [0, 0, 0]))
for x in sel:
    if x['role_type'] not in RATING_JOB: continue
    j = RATING_JOB[x['role_type']]
    for me, he, w in (('a', 'b', x['win']), ('b', 'a', 1 - x['win'])):
        rec['|'.join((j,) + x[me])][x[he][0]][{1: 0, .5: 1, 0: 2}[w]] += 1
out['records'] = {k: dict(v) for k, v in rec.items()}
tested = {}
past = [(x.get('role'), x.get('date'), [x[s].get('route') for s in 'ab']) for x in hist if x.get('counted')]
past += [(r['role'], r['created_at'][:10], [r['a_route'], r['b_route']]) for r, x in zip((r for r in rows if r['outcome'] in ('a', 'b', 'tie') and when(r['decided_at'] or r['created_at']) <= when(ev['published_at'])), live) if x['counted']]
for role, date, routes in past:
    j = RATING_JOB.get(rt.get(role))
    if not j or not date or not ev['ratings_window']['from'] <= date[:10] <= ev['ratings_window']['to']: continue
    for route in filter(None, routes):
        t = tested.setdefault('|'.join((j,) + duel_key(route)), {'via': set(), 'to': ''})
        t['via'].add(route.partition('/')[0]); t['to'] = max(t['to'], date[:10])
out['tested'] = {k: {'via': sorted(v['via']), 'to': v['to']} for k, v in tested.items()}

# --- too close to call: the gap of two ratings in the 200 resamples of the same fit. Close = 0 is inside the 95 percent range of the gap.
assert out['refit_equal'], 'the stored ratings do not match their duels'
caught = []; plain = D.fit_role
def watch(size, duels_, starts, init=None, iterations=30):
    v = plain(size, duels_, starts, init, iterations); caught.append((init is not None, v)); return v
D.fit_role = watch
D.fit_ratings(every, ev['ratings_window']['to'], D.batch_scores(ev), provisional_min=EARLY)
D.fit_role = plain
out['close'] = {}; i = 0
for role in sorted({x['role_type'] for x in sel}):
    keys = sorted({x[a] for x in sel if x['role_type'] == role for a in 'ab'}); i += 1; samples = []
    while i < len(caught) and caught[i][0]: samples.append(caught[i][1]); i += 1
    if role not in RATING_JOB: continue
    assert len(samples) == D.BOOTSTRAP_SAMPLES and len(samples[0]) == len(keys)
    for a in range(len(keys)):
        for b in range(len(keys)):
            if a == b: continue
            g = [v[a] - v[b] for v in samples]
            if D.quantile(g, .025) <= 0 <= D.quantile(g, .975): out['close'].setdefault('|'.join((RATING_JOB[role],) + keys[a]), []).append('|'.join(keys[b]))

# --- the public model list of OpenCode: which models exist today, and which cost nothing. A failed read stops the build.
LIST = 'https://opencode.ai/inference/v1/models'
with urllib.request.urlopen(urllib.request.Request(LIST, headers={'User-Agent': 'site-build/1'}), timeout=60) as h: models = json.load(h)['data']
def nothing(c): t = (c or {}).get('text') or {}; return bool(t) and not (t.get('input') or {}).get('price') and not (t.get('output') or {}).get('price')
out['public'] = [{'id': m['id'], 'name': m['name'], 'released': m.get('release_date'), 'free': nothing(m.get('cost')), 'family': m.get('family') if isinstance(m.get('family'), str) else None} for m in models if m.get('type') == 'chat']
assert any(m['free'] for m in out['public']), 'the public model list holds no free model: the format changed'
# --- the first day that a model was on trial here: stage history and duel dates, no other stage text
first = {}; stages = {}
def seen(route, day):
    k = key_of(route)[0]; first[k] = min(day, first.get(k, day))
for route, v in json.load(open(CFG + '/stages.json'))['routes'].items():
    k = key_of(route)[0]; rec = stages.setdefault(k, {'family': '', 'free': False})
    rec['family'] = rec['family'] or (v.get('family') if isinstance(v.get('family'), str) else '')
    rec['free'] = rec['free'] or v.get('free') is True
    for h in v.get('history', []): seen(route, h['at'][:10])
for r in rows: seen(r['a_route'], r['created_at'][:10]); seen(r['b_route'], r['created_at'][:10])
out['first_seen'] = first; out['stages'] = stages
# --- the routes we may run, from the route registry of ra-quota (read-only). The
# registry decides which routes the site may show.
out['routes'] = json.load(open(CFG + '/routes.json')).get('allowedRoutes', [])
json.dump(out, open('data.json', 'w'), indent=1)
