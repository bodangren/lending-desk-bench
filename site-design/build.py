"""data.json + plans.json -> the pages, feed.xml and site-data.json. No number is typed here except list prices with a source.
SITE_OUT: output folder (default: here). SITE_PREVIOUS: the site-data.json that is live now."""
import base64, collections as C, datetime as dt, hashlib, json, math, os, re
from xml.sax.saxutils import escape
os.chdir(os.path.dirname(os.path.abspath(__file__)))
import routes as REG
d = json.load(open('data.json')); P = json.load(open('plans.json'))
SITE = 'What a Task Costs'
HOME = 'https://bodangren.github.io/what-a-task-costs/'
OUT = os.path.abspath(os.environ.get('SITE_OUT') or '.')
# A price older than 14 days is not confirmed: the plan shows no price and gets no rank.
for p in P['plans']:
    if p['priceKind'] == 'published' and (dt.date.fromisoformat(d['today']) - dt.date.fromisoformat(p['priceDate'])).days > 14: p['priceKind'], p['price'] = 'unconfirmed', 0
NAME = {'sonnet': 'Claude Sonnet', 'opus': 'Claude Opus', 'haiku': 'Claude Haiku', 'deepseek-flash': 'DeepSeek Flash', 'deepseek-v4.1-flash-1214': 'DeepSeek V4.1 Flash',
 'deepseek-v4.1-flash-eco-1214': 'DeepSeek V4.1 Flash Eco', 'deepseek-v4.1-flash-economy': 'DeepSeek V4.1 Flash Economy', 'deepseek-v4-pro': 'DeepSeek V4 Pro', 'glm-5.3': 'GLM-5.3', 'glm-5.4': 'GLM-5.4', 'glm-5.3-flash': 'GLM-5.3 Flash',
 'gpt-6-luna': 'GPT-6 Luna', 'gpt-6.3-astra': 'GPT-6.3 Astra', 'gpt-6.2-sol': 'GPT-6.2 Sol', 'hy4-flash-free': 'Hy4.1 Flash (free offer)', 'hy4-flash': 'Hy4 Flash', 'iceman-free': 'Iceman (free offer)', 'k3.2-flash': 'Kimi K3.2 Flash', 'kimi-for-coding': 'Kimi for Coding',
 'minimax-m3.1-flash': 'MiniMax M3.1 Flash', 'minimax-m4': 'MiniMax M4', 'muse-ember-1.1': 'Muse Ember 1.1', 'subq-savant-1.4': 'SubQ Savant 1.4', 'subq-savant-1.4-free': 'SubQ Savant 1.4', 'beam-1.0-contributor': 'Beam 1.0', 'longcat-2.5': 'LongCat 2.5',
 'deepseek-flash-minimax': 'DeepSeek Flash (MiniMax Coding Plan)',
 'mimo-v2.6-flash': 'MiMo V2.6 Flash', 'flint-v1.1-free': 'Flint 1.1 (free offer)', 'big-pickle': 'Big Pickle (free offer)'}
FAM = [('claude', ('sonnet', 'opus', 'haiku')), ('deepseek', ('deepseek',)), ('kimi', ('k3', 'kimi')), ('glm', ('glm',)), ('gpt', ('gpt',)), ('minimax', ('minimax',))]
FAM_OK = {f for f, _ in FAM} | {'other'}
# Free today = the public list of OpenCode holds the model at no cost. A name alone never makes a model free.
PUB = {m['id']: m for m in d['public'] if isinstance(m, dict) and isinstance(m.get('id'), str)}
def public_free(m):
    return isinstance(m, dict) and m.get('free') is True
OFFER = {k for k, v in NAME.items() if 'free offer' in v}
FREE = {k for k in OFFER if public_free(PUB.get(k))}
canon = lambda k: {'kimi-k3.2-flash': 'k3.2-flash'}.get(k, k)
def family_of(v):
    if not isinstance(v, str): return ''
    s = v.strip().lower()
    if not s: return ''
    if s == 'other': return 'other'
    for f, ps in FAM:
        if f in FAM_OK and (s == f or s.startswith(f + '-') or s.startswith(f + '_') or any(s.startswith(p) for p in ps)): return f
    return ''
def stage_rec(k):
    for source in (d.get('stages'), d.get('stage'), d.get('families'), d.get('model_families')):
        if not isinstance(source, dict): continue
        for x in (k, canon(k)):
            if x in source: return source[x]
    return None
def has_stage(k):
    return any(isinstance(source, dict) and any(x in source for x in (k, canon(k)))
               for source in (d.get('stages'), d.get('stage'), d.get('families'), d.get('model_families')))
def stage_family(k):
    v = stage_rec(k)
    if isinstance(v, dict): v = v.get('family')
    return v.lower() if isinstance(v, str) and v else ''
def stage_free(k):
    v = stage_rec(k)
    return v.get('free') is True if isinstance(v, dict) else False
cost_id = lambda k: {'deepseek-flash': 'deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash': 'deepseek-v4.1-flash-1214'}.get(canon(k), canon(k))   # DeepSeek serves both names with one model (api-docs.deepseek.com, 2026-12-31)
# --- the exact routes of a paid plan: one row each, and no borrowed model
EXACT_KEY = {spec['key']: route for route, spec in REG.EXACT.items()}              # row key -> its route
METER_NAME = {spec['key']: spec['meter'] for spec in REG.EXACT.values()}           # row key -> the name of the meter
EXACT_SHARED = {s['plan']: cost_id(s['meter']) for s in REG.EXACT.values()}        # the shared model its route duplicates
for _route, _spec in sorted(REG.EXACT.items()):
    assert _spec['plan'] in REG.site_plans(REG.route_plan(_route, REG.ROUTE_TO_PLAN) or ''), (_route, _spec)
def carries(p, k, pm):
    """A plan that charges the model k. An exact plan never charges the shared
    model of its own route: that row belongs to the other plans."""
    return bool(pm) and EXACT_SHARED.get(p['id']) != cost_id(k)
G, R = d['go'], d['plan_rates']
API = {'sonnet': R['claude']['sonnet'], 'opus': R['claude']['opus'], 'haiku': G['claude-haiku-5-5']['rates'], 'deepseek-v4.1-flash-1214': R['deepseek']['deepseek-flash'], 'deepseek-v4-pro': G['deepseek-v4-pro']['rates'],
 'glm-5.3': G['glm-5.3']['rates'], 'glm-5.4': G['glm-5.4']['rates'], 'glm-5.3-flash': G['glm-5.3-flash']['rates'], 'gpt-6-luna': G['gpt-6-luna']['rates'], 'gpt-6.3-astra': R['codex']['gpt-6.3-astra'], 'gpt-6.2-sol': R['codex']['gpt-6.2-sol'],
 'k3.2-flash': R['kimi-for-coding']['k3.2-flash'], 'kimi-for-coding': R['kimi-for-coding']['kimi-for-coding'], 'minimax-m4': G['minimax-m4']['rates'], 'minimax-m3.1-flash': G['minimax-m3.1-flash']['rates'], 'longcat-2.5': G['longcat-2.5']['rates'],
 'mimo-v2.6-flash': G['mimo-v2.6-flash']['rates'], 'muse-ember-1.1': G['muse-ember-1.1']['rates'], 'hy4-flash': G['hy4-flash']['rates'], 'subq-savant-1.4': G['subq-savant-1.4']['rates']}
GOID = {'deepseek-v4.1-flash-1214': 'deepseek-v4.1-flash', 'haiku': 'claude-haiku-5-5', 'k3.2-flash': 'kimi-k3.2-flash'}
def usd(tok, r, ctx=0):
    if ctx > 100000 and r is API['haiku']: r = G['claude-haiku-5-5']['tiers'][0]
    i, o, cr, cw = tok
    return (i * r['input'] + o * r['output'] + cr * r['cache_read'] + cw * (r.get('cache_write') or r['input'])) / 1e6   # a cache write without a price bills as input
typ = d['typical']; typ_ctx = 0
T = lambda r: usd(typ, r)

# --- what each plan charges a model, and the share of the month one plan dollar buys
def plan_model(p, k):
    """(rates of the meter, monthly budget in the same dollars) or None."""
    b = p['basis']
    if k in p.get('excludes', ()): return None
    if k in P['included'] and p['id'] in P['included'][k]['plans']: return None
    if b == 'go':
        g = G.get(GOID.get(k, k))
        if not isinstance(g, dict) or g.get('free') is True or not g.get('allow'): return None
        return g['rates'], g['allow'][p['tier']]
    if b == 'kodo': return (API[k], p['allow'][k]) if k in p['allow'] else None
    if b == 'meter':
        m = R.get(p['meter']); name = METER_NAME.get(k, p.get('alias', {}).get(k, k))
        if p['meter'] == 'opendesign' and k == 'k3.2-flash': name = 'kimi-k3.2-flash'
        if not isinstance(m, dict) or name not in m or name == 'haiku': return None
        q = d['budget'].get(p['meter']) if isinstance(d.get('budget'), dict) else None
        usd_budget = q.get('usd') if isinstance(q, dict) else None
        if isinstance(usd_budget, bool) or not isinstance(usd_budget, (int, float)) or usd_budget <= 0: return None
        budget = usd_budget * (1 if q.get('window') == 'monthly' else p.get('weeks', 30 / 7))
        if not isinstance(budget, (int, float)) or budget <= 0: return None   # no measured dollars: no cost
        return m[name], budget
    return None

# --- cost of one accepted task
def cost(job, k, eff, period):
    free = is_free(k)
    if k in EXACT_KEY:   # one exact route: only the runs of that route
        rs = [r for r in d.get('runs', ()) if r.get('route') == EXACT_KEY[k] and r['job'] == job and (eff is None or r['effort'] == eff)]
    else:
        rs = [r for r in d['runs'] if r['job'] == job and cost_id(r['key']) == cost_id(k) and (eff is None or r['effort'] == eff)]
    if period == 'before': rs = []
    ok = len(rs) if job == 'reviewing' else sum(r['result'] == 'pass' for r in rs)
    c = {'n': len(rs), 'ok': ok, 'failed': 0 if job == 'reviewing' else sum(r['result'] != 'pass' for r in rs), 'from': min((r['date'] for r in rs), default=None), 'to': max((r['date'] for r in rs), default=None), 'api': None, 'plans': {}}
    if free: c['api'] = 0; return c
    if len(rs) < 4 or not ok: return c
    ci = cost_id(k)
    tot = lambda rate: sum(usd(r['tok'], rate, sum(r['tok'][:1] + r['tok'][2:]) / max(1, r['calls'])) for r in rs)
    if ci in API: c['api'] = tot(API[ci]) / ok
    for p in P['plans']:
        pm = plan_model(p, ci)
        if pm and pm[1] and carries(p, ci, pm): c['plans'][p['id']] = tot(pm[0]) / ok / pm[1] * p['price']
    return c


# --- scores: the stored Bradley-Terry ratings (natural log-odds). Shown on the Elo scale: 1500 + rating x 400 / ln 10.
# No second fit. Rating 0 is the centre of the fit, so 1500 is the average. A tie is half a win in the fit.
ELO = 400 / math.log(10)
assert abs(1 / (1 + 10 ** (-100 / 400)) - 1 / (1 + math.exp(-100 / ELO))) < 1e-12
EFF = {'default': 'standard effort', 'low': 'low effort', 'medium': 'medium effort', 'high': 'high effort', 'xhigh': 'extra high effort'}
elo = lambda v: round(1500 + ELO * v)
# one row for the two names of one DeepSeek model, and for a model whose free offer is now part of a paid plan
ROW = lambda k: {'deepseek-flash': 'deepseek-v4.1-flash-1214', 'subq-savant-1.4-free': 'subq-savant-1.4'}.get(k, canon(k))
AUTO_NAME = {}
def pub_entry(k):
    for x in (k, ROW(k)):
        if x in PUB: return PUB[x]
    return None
def go_entry(k):
    return G.get(k) or G.get(GOID.get(k, k))
def fam(k):
    p = pub_entry(k)
    if isinstance(p, dict) and isinstance(p.get('family'), str) and p['family'].strip():
        return family_of(p['family']) or 'other'
    for x in (k, ROW(k)):
        sf = stage_family(x)
        if sf: return family_of(sf) or 'other'
    return next((f for f, ps in FAM if canon(k).startswith(ps)), 'other')
def clean_name(s):
    s = ' '.join(s.split())
    return re.sub(r'\s+Free$', '', s, flags=re.I).strip()
def humanized(k):
    s = k.rsplit('/', 1)[-1]
    s = re.sub(r'[-_]free$', '', s, flags=re.I)
    return ' '.join(t[:1].upper() + t[1:] for t in re.split(r'[-_]+', s) if t)
def auto_display(k, row):
    p = pub_entry(k) or pub_entry(row)
    if p and isinstance(p.get('name'), str) and p['name'].strip():
        name = clean_name(p['name'])
        if name: return name
    if p or go_entry(k) or go_entry(row) or has_stage(k) or has_stage(row):
        return humanized(row) or None
    return None
def auto_free(k, row):
    p = pub_entry(k) or pub_entry(row)
    if p is not None: return isinstance(p, dict) and p.get('free') is True
    g = go_entry(k) or go_entry(row)
    if g is not None: return isinstance(g, dict) and g.get('free') is True
    return stage_free(k) or stage_free(row)
def display_name(k):
    return NAME[k] if k in NAME else AUTO_NAME[k]
def model_name(k):
    return NAME[k].replace(' (free offer)', '') if k in NAME else AUTO_NAME[k]
def known_name(k):
    return k in NAME or k in AUTO_NAME
def is_free(k):
    return k in FREE if k in NAME else auto_free(k, k)
UNKNOWN = set()
def known_row(k):
    row = ROW(k)
    if row in NAME or row in AUTO_NAME: return row
    name = auto_display(k, row)
    if name:
        AUTO_NAME[row] = name
        return row
    UNKNOWN.add(k)
    return None
RATINGS = [r for r in d['ratings'] if known_row(r['key']) is not None]
for job in ('building', 'reviewing'):
    l = [r['rating'] for r in RATINGS if r['job'] == job]
    if l: assert abs(ELO * sum(l) / len(l)) < 40, 'the average is not 1500'   # the fit centres all entries; those under 4 duels are not listed, so the listed mean drifts a little
VIA = {'claude-agent': 'Claude subscription', 'openai': 'ChatGPT subscription', 'opendesign': 'OpenDesign', 'openkodo': 'OpenKodo', 'opencode': 'OpenCode', 'opencode-go': 'OpenCode Go',
 'minimax-cn-coding-plan': 'MiniMax Coding Plan', 'kimi-code-plan-cn': 'Kimi Code', 'deepseek': 'DeepSeek', 'openrouter': 'OpenRouter', 'volcengine-agent-plan': 'Volcengine Agent Plan'}
def scores(rows):
    """One row for each model. The shown score is the setting with the most duels; the detail view lists each setting."""
    out = C.defaultdict(dict)
    for r in sorted(rows, key=lambda r: -r['duels']):
        row = known_row(r['key'])
        if row is None: continue
        if r['job'] not in ('building', 'reviewing', 'tests'): continue
        rc = d['records'].get('|'.join((r['job'], r['key'], r['effort'])), {})
        x = {'s': elo(r['rating']), 'lo': elo(r['low']), 'hi': elo(r['high']), 'n': r['duels'], 'firm': r['firm'], 'id': r['key'] + '|' + r['effort'], 'close': d['close'].get('|'.join((r['job'], r['key'], r['effort'])), []), 'set': ('free offer, ' if r['key'] == 'subq-savant-1.4-free' else '') + EFF[r['effort']],
             'w': sum(v[0] for v in rc.values()), 't': sum(v[1] for v in rc.values()), 'l': sum(v[2] for v in rc.values())}
        assert x['w'] + x['t'] + x['l'] == x['n'], (r, x)
        seen = d['tested'].get('|'.join((r['job'], r['key'], r['effort'])))
        if seen: x['via'], x['to'] = sorted({VIA[v] for v in seen['via'] if v in VIA}), seen['to']
        took = d.get('task_time', {}).get('|'.join((r['job'], r['key'], r['effort'])))
        if took: x['time'] = {'x': round(took['x'], 2), 'lo': round(took['lo'], 2), 'hi': round(took['hi'], 2), 'n': took['n']}
        dim = out[row]
        if r['job'] in dim: dim[r['job']]['more'].append(x)
        else: dim[r['job']] = dict(x, more=[])
    return out
PLAN = {p['id']: p for p in P['plans']}
SELL = [p for p in P['plans'] if not p.get('legacy') and not p.get('payg')]
SURE = {p['id'] for p in SELL if p['priceKind'] == 'published'}
def where(k):
    ci = cost_id(k)
    ids = [p['id'] for p in SELL if carries(p, ci, plan_model(p, ci)) or p['id'] in P['included'].get(k, {}).get('plans', [])]
    if k in R['codex']: ids.append('codex')
    return ids
def bestplan(t):
    """Most tasks for 10 dollars; inside 3 percent the cheaper plan. A plan with a confirmed price goes first."""
    c = {p: v for p, v in t.items() if PLAN[p]['priceKind'] == 'published'} or t
    return min((p for p in c if c[p] >= .97 * max(c.values())), key=lambda p: PLAN[p]['price'], default=None)
def tasks(job, k):
    """Accepted tasks for 10 dollars of each plan's price. 12 or more measured tasks = firm, 4 to 11 = early."""
    c = cost(job, k, None, 'all'); t = {p: 10 / v for p, v in c['plans'].items() if p in SURE and v > 0}
    return {'n': c['n'], 'firm': c['n'] >= 12, 'api': c['api'], 'by': t, 'best': bestplan(t)}
def models(rows):
    out = []
    for k, dims in scores(rows).items():
        ws = where(k); free = is_free(k); T10 = tasks('building', k)
        incl = [p for p in P['included'].get(k, {}).get('plans', []) if p in SURE]
        price = 0 if free else min((PLAN[p]['price'] for p in ws if p in SURE), default=None)
        out.append({'key': k, 'name': model_name(k), 'fam': fam(k), 'free': free, 'ended': k in OFFER and not free, 'incl': incl, 'where': ws, 'from': price, 'dims': dims,
                    'tasks': None if free or not T10['by'] else T10, 'reviews': None if free else tasks('reviewing', k), 'api': None if free else T10['api']})
    return out
M = models(RATINGS)
by = {m['key']: m for m in M}
# --- one exact route of a paid plan: its own row, its own real work, and never
# a score of another plan. The row stays until the registry holds the route and
# plans.json holds the plan.
def work_of(route):
    if 'route_work' in d:
        return d['route_work'].get(route)
    rs = [r for r in d.get('runs', ()) if r.get('route') == route]
    if not rs: return None
    return {'pass': sum(r.get('result') == 'pass' for r in rs), 'n': len(rs),
            'from': min(r['date'] for r in rs), 'to': max(r['date'] for r in rs)}
allowed = set(d.get('routes') or ())
for route, spec in sorted(REG.EXACT.items()):
    if route not in allowed or spec['plan'] not in PLAN: continue
    if spec['key'] in by:
        row = by[spec['key']]
    else:
        row = {'key': spec['key'], 'name': model_name(spec['key']), 'fam': fam(spec['key']), 'free': False,
               'ended': False, 'offer': False, 'incl': [], 'dims': {}, 'tasks': None, 'reviews': None, 'api': None}
        M.append(row); by[spec['key']] = row
    row['route'] = route
    # The plan of the exact route sells it, even before the meter prices it.
    ws = where(spec['key']) or [spec['plan']]
    row['where'] = ws
    row['from'] = 0 if row['free'] else min((PLAN[p]['price'] for p in ws if p in SURE), default=None)
    work = work_of(route)
    if work: row['work'] = work
# --- the pick of a job: a firm score, free or in a plan up to 20 dollars, and a range that reaches the range of the best firm score. Paid: most tasks for 10 dollars.
def pick(job):
    f = [m for m in M if job in m['dims'] and m['dims'][job]['firm'] and m['from'] is not None]
    if len(f) < 2: return None
    unit = 'tasks' if job == 'building' else 'reviews'; S = lambda m: m['dims'][job]; n10 = lambda m: max(m[unit]['by'].values()) if m[unit] and m[unit]['by'] else 0
    top = max(f, key=lambda m: S(m)['s']); near = lambda m: (m is top or S(m)['id'] in S(top)['close']) and m['from'] is not None and m['from'] <= 20
    paid = max((m for m in f if near(m) and n10(m)), key=n10, default=None); free = max((m for m in f if near(m) and m['free']), key=lambda m: S(m)['s'], default=None)
    dear = max((m for m in f if m['from'] > 20 and n10(m)), key=lambda m: S(m)['s'])
    alt = None if paid else max((m for m in M if job in m['dims'] and not S(m)['firm'] and S(m)['n'] >= 8 and near(m) and n10(m)), key=n10, default=None)
    return {'key': (paid or free)['key'], 'alt': alt and alt['key'], 'dear': dear['key'], 'unit': unit}
picks = {j: pick(j) for j in ('building', 'reviewing', 'tests')}

# the plans that a provider of our replies stands for
SPEED_PLANS = {'opencode-go': ('go',), 'opendesign': ('opendesign',), 'openkodo': ('kodolite', 'kodopro'), 'claude-agent': ('claude',), 'openai': ('codex',), 'deepseek': ('deepseek',)}
plans = []
for p in P['plans']:
    if p.get('legacy'): continue
    q = {k: p.get(k) for k in ('id', 'name', 'price', 'priceKind', 'priceDate', 'src', 'budgetKind', 'limits', 'first', 'data', 'limitSrc', 'note', 'payg')}
    q['std'] = p['std']; q['models'] = {}
    for k in ('deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-eco-1214', 'k3.2-flash', 'haiku', 'sonnet', 'opus', 'mimo-v2.6-flash', 'glm-5.3', 'minimax-m4', 'hy4-flash'):
        pm = plan_model(p, k); c = cost('building', k, None, 'all')
        if p.get('payg'):
            if k == p['std']: q['models'][k] = {'ten': 10 / c['api'], 'n': c['n']}
        elif pm and carries(p, k, pm) and (c['plans'].get(p['id']) or any(cost_id(m['key']) == k and p['id'] in m['where'] for m in M)):
            e = c['plans'].get(p['id']); q['models'][k] = {'ten': 10 / e if e else None, 'month': p['price'] / e if e else None, 'n': c['n'], 'budget': pm[1]}
    if p['basis'] == 'meter':
        bu = d['budget'].get(p['meter']) if isinstance(d.get('budget'), dict) else None
        if isinstance(bu, dict) and isinstance(bu.get('usd'), (int, float)) and not isinstance(bu.get('usd'), bool) and bu['usd'] > 0 \
           and bu.get('window') in ('weekly', '7d', 'monthly', '5h'):
            q['window'], q['windowUsd'] = bu['window'], bu['usd']
    q['budgetDate'] = (d.get('budget_at') or p['priceDate'])[:10] if p['basis'] == 'meter' else p['priceDate']
    if not p.get('payg'):
        for m in M:
            if p['id'] in m['where'] and known_name(m['key']): q['models'].setdefault(cost_id(m['key']), {'ten': None, 'month': None, 'n': 0, 'budget': None})
    else: pass
    std = p['std'] and q['models'].get(p['std'])
    pm = not p.get('payg') and p['std'] and plan_model(p, p['std'])
    if pm and std and std.get('month') and p['priceKind'] == 'published':   # tokens of a typical building task, as many times as the month budget pays for it
        q['volume'] = {'month': pm[1] / usd(typ, pm[0]) * sum(typ), 'cache': round(100 * typ[2] / (typ[0] + typ[2] + typ[3]))}
    speed = [{'name': display_name(cost_id(v['key'])), 'first': round(v['first'], 1), 'lo': round(v['lo'], 1), 'hi': round(v['hi'], 1), 'tps': round(v['tps']), 'from': v['from'], 'to': v['to']}
             for v in d.get('speed', []) if p['id'] in SPEED_PLANS.get(v['via'], ()) and known_name(cost_id(v['key'])) and cost_id(v['key']) in q['models']]
    if speed: q['speed'] = sorted(speed, key=lambda v: (cost_id(p['std'] or '') and v['name'] != (display_name(p['std']) if known_name(p['std'] or '') else None), v['name']))
    plans.append(q)
om = P['opendesign_multipliers']; wk = d['budget']['opendesign']['usd']
mult = {'adv': om['adv'], 'src': om['src'], 'date': om['date'], 'week': wk, 'rows': [[n, m, wk / m] for n, m in om['rows']]}
# --- new and free models, from data
AS = {'deepseek-v4.1-flash': 'deepseek-v4.1-flash-1214', 'claude-haiku-5-5': 'haiku', 'kimi-k3.2-flash': 'k3.2-flash', 'deepseek-v4.1-flash-free': 'deepseek-v4.1-flash-1214'}
def entry(m):
    k = AS.get(m['id'], m['id']); row = by.get(ROW(k)) or by.get(ROW(k.removesuffix('-free')))
    seen = [d['first_seen'][x] for x in (k, m['id']) if x in d['first_seen']]
    score = {j: [x['s'], x['firm']] for j, x in row['dims'].items()} if row else {}
    n = sum(x['n'] for x in row['dims'].values()) if row else 0
    public_name = m.get('name') if isinstance(m.get('name'), str) else str(m.get('id', ''))
    name = row['name'] if row else (clean_name(public_name) or str(m.get('id', '')))
    return {'id': m['id'], 'name': name, 'released': m['released'], 'since': min(seen, default=None), 'score': score, 'duels': n, 'key': row['key'] if row else None}
recent = lambda day: day and 0 <= (dt.date.fromisoformat(d['today']) - dt.date.fromisoformat(day)).days <= 45
free_now = sorted((entry(m) for m in d['public'] if public_free(m)), key=lambda e: (-e['duels'], e['name']))
new = sorted((e for e in (entry(m) for m in d['public'] if not public_free(m) and recent(m['released'])) if e['score']), key=lambda e: e['released'], reverse=True)

also = {e['key'] for e in free_now if e['key']}
for m in M: m['offer'] = not m['free'] and m['key'] in also

# --- what changed since the live pages
def rounded(v): p = 10 ** max(0, math.floor(math.log10(v)) - 1); return round(v / p) * p
numbers = {'score': {m['name'] + ', ' + j: x['s'] for m in M for j, x in m['dims'].items()},
           'tasks': {m['name'] + ' in ' + PLAN[p]['name']: rounded(v) for m in M if m['tasks'] for p, v in m['tasks']['by'].items()},
           'price': {p['name']: p['price'] for p in SELL if p['id'] in SURE},
           'free': sorted(e['name'] for e in free_now)}
prev = None
if os.environ.get('SITE_PREVIOUS') and os.path.exists(os.environ['SITE_PREVIOUS']): prev = json.load(open(os.environ['SITE_PREVIOUS']))
def changes(a, b):
    out = ['Free in OpenCode now: ' + n for n in b['free'] if n not in a['free']] + ['No longer free in OpenCode: ' + n for n in a['free'] if n not in b['free']]
    for key, word, f in (('price', 'price', lambda v: '$%g' % v), ('score', 'score', str), ('tasks', 'tasks for $10', lambda v: 'about {:,}'.format(v))):
        for n in sorted(set(a[key]) | set(b[key])):
            x, y = a[key].get(n), b[key].get(n)
            if x == y: continue
            out.append('%s: %s %s' % (n, word, 'now ' + f(y) if x is None else 'removed' if y is None else '%s, was %s' % (f(y), f(x))))
    return out
log = prev['log'] if prev else []
if not prev: log = [{'date': d['today'], 'lines': ['First publication of ' + SITE + '.']}]
elif changes(prev['numbers'], numbers):
    lines = changes(prev['numbers'], numbers)
    if log and log[0]['date'] == d['today']: lines = log[0]['lines'] + [x for x in lines if x not in log[0]['lines']]; log = log[1:]
    log = [{'date': d['today'], 'lines': lines}] + log[:19]
updated = log[0]['date']
digest = hashlib.sha256(json.dumps(numbers, sort_keys=True).encode()).hexdigest()
os.makedirs(OUT, exist_ok=True)
json.dump({'updated': updated, 'digest': digest, 'numbers': numbers, 'log': log}, open(OUT + '/site-data.json', 'w'), indent=1, ensure_ascii=False)
atom = ''.join('<entry><title>%s: %d change%s</title><id>%s#%s</id><link href="%s"/><updated>%sT00:00:00Z</updated><content type="text">%s</content></entry>' % (
    e['date'], len(e['lines']), '' if len(e['lines']) == 1 else 's', HOME, e['date'], HOME, e['date'], escape('\n'.join(e['lines']))) for e in log)
open(OUT + '/feed.xml', 'w').write('<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>%s</title><id>%s</id><link href="%s"/><link rel="self" href="%sfeed.xml"/><author><name>%s</name></author><updated>%sT00:00:00Z</updated>%s</feed>\n' % (SITE, HOME, HOME, HOME, SITE, updated, atom))
checked = min(p['priceDate'] for p in SELL if p['id'] in SURE)
untested = [u for u in P['untested'] if (dt.date.fromisoformat(d['today']) - dt.date.fromisoformat(u['date'])).days <= 14]   # an old price is not shown
data = {'untested': untested, 'incl': {'src': ', '.join(sorted({v['src'] for v in P['included'].values()})), 'date': min(v['date'] for v in P['included'].values())}, 'today': d['today'], 'updated': updated, 'checked': checked, 'log': [{'date': e['date'], 'lines': e['lines'][:12]} for e in log[:3]], 'free': free_now, 'new': new, 'window': d['window'], 'models': M, 'mult': mult, 'picks': picks, 'plans': plans, 'names': {k: display_name(k) for q in plans for k in q['models'] if known_name(k)}}
font = base64.b64encode(open('tools/font.woff2', 'rb').read()).decode()
css = open('site.css').read().replace('FONT64', font); js = open('site.js').read()
blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('&', '\\u0026').replace('<', '\\u003c').replace('>', '\\u003e')
# The page 'Which model' is hidden until 3 jobs have a firm pick. It is still built, in hidden/.
NEED = 3; firm_picks = sum(p is not None for p in picks.values())
PG = [('index.html', 'scores', 'Scores'), ('subscriptions.html', 'subs', 'Subscriptions')]
WHICH = ('which-model.html', 'front', 'Which model')
if firm_picks >= NEED: PG.append(WHICH)
HEAD = {'scores': ('AI coding models and plans, compared', 'Scores of AI coding models from real coding tasks, and the plan that finishes the most tasks for $10 and $20.'),
 'subs': ('AI coding models: what a plan buys', 'Plans for AI coding models: price, limits and finished coding tasks for $10.'),
 'front': ('Which AI coding model should I use?', 'Which AI coding model to use for each job, and what a task costs.')}
def page(path, page_, title, up=''):
    nav = ''.join('<a href="%s"%s>%s</a>' % (up + h, ' aria-current="page"' if p == page_ else '', t) for h, p, t in PG)
    open(OUT + '/' + path, 'w').write('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><link rel="icon" href="data:,"><link rel="alternate" type="application/atom+xml" title="Changes" href="%sfeed.xml"><meta name="description" content="%s"><title>%s - %s</title><style>%s</style></head><body data-page="%s"><header class="top"><a class="site" href="%sindex.html">%s</a><nav aria-label="Pages">%s</nav></header><main id="main"></main><script>const UP="%s",D=%s;\n%s</script></body></html>' % (up, HEAD[page_][1], HEAD[page_][0], SITE, css, page_, up, SITE, nav, up, blob, js))
for f, p, t in PG: page(f, p, t)
if firm_picks < NEED: os.makedirs(OUT + '/hidden', exist_ok=True); page('hidden/' + WHICH[0], WHICH[1], WHICH[2], '../')
if __name__ == '__main__':
    if UNKNOWN: print('left out models: ' + ','.join(sorted(UNKNOWN)))
    for j in ('building', 'reviewing', 'tests'):
        print(j, 'pick', picks[j]); [print('  ', m['name'], 'free' if m['free'] else m['from'], m['dims'][j]) for m in sorted((m for m in M if j in m['dims']), key=lambda m: -m['dims'][j]['s'])]
    for m in M: print(m['name'], 'T', m['tasks'] and (m['tasks']['n'], m['tasks']['best'], {k: round(v) for k, v in m['tasks']['by'].items()}), 'R', m['reviews'] and (m['reviews']['n'], m['reviews']['best'], {k: round(v) for k, v in m['reviews']['by'].items()}))
    for q in plans: print(q['name'], q['price'], {k: (v['ten'] and round(v['ten']), v['n']) for k, v in q['models'].items()})
