"""The fields that may be published. A key that is not listed here stops the publish.

To publish a new field, add it here first. Read the field: it must not hold a private
name, account data, or a measured share of our own use.

  Obj  - a fixed set of keys. A name in `optional` may be absent.
  Map  - keys that are data (model keys, plan ids). Each key must match the pattern.
  Opt  - the value may be null. A null is a fault everywhere else.
"""


class Str:
    def __init__(self, pattern=None, empty=False):
        self.pattern, self.empty = pattern, empty


class Num:
    def __init__(self, lo=None, hi=None, integer=False):
        self.lo, self.hi, self.integer = lo, hi, integer


class Bool:
    pass


class Opt:
    def __init__(self, item):
        self.item = item


class Lst:
    def __init__(self, item, size=None):
        self.item, self.size = item, size


class Tup:
    def __init__(self, *items):
        self.items = items


class Obj:
    def __init__(self, keys, optional=()):
        self.keys, self.optional = keys, set(optional)


class Map:
    def __init__(self, key, value):
        self.key, self.value = key, value


JOBS = ('building', 'reviewing', 'tests', 'planning', 'approval')
FAMILIES = ('claude', 'deepseek', 'kimi', 'glm', 'gpt', 'minimax', 'other')
EFFORTS = ('default', 'low', 'medium', 'high', 'xhigh', 'max', 'unrecorded')

MODEL = r'[a-z0-9][a-z0-9.\-]{0,60}'
ROUTE_MODEL = r'[a-z0-9][a-z0-9._/:\-]{0,80}'          # a rated entry can keep the vendor part
RATED = ROUTE_MODEL + r'\|(?:' + '|'.join(EFFORTS) + r')'
DATE = r'\d{4}-\d{2}-\d{2}'
LINK = r'[a-z0-9][a-z0-9.\-]*\.[a-z]{2,}(?:/[A-Za-z0-9._\-/]*)?'   # a vendor page, without scheme or query


def one_of(values):
    return Str('|'.join(values))


def public_schema():
    """site-data.json: the numbers that the next build compares, and the list of changes."""
    name = r'[^\n<>]{1,100}'
    return Obj({'updated': Str(DATE), 'digest': Str(r'[0-9a-f]{64}'),
                'numbers': Obj({'score': Map(name, Num(0, 4000, True)), 'tasks': Map(name, Num(0)),
                                'price': Map(name, Num(0)), 'free': Lst(Str())}),
                'log': Lst(Obj({'date': Str(DATE), 'lines': Lst(Str())}))})


def schema(plan_ids):
    """`plan_ids`: the ids of plans.json. 'codex' is in that file too."""
    plan = one_of(plan_ids)
    count = Num(0, integer=True)
    amount = Num(0)
    score = {'s': Num(0, 4000, True), 'lo': Num(-4000, 8000, True), 'hi': Num(-4000, 8000, True),
             'n': Num(4, integer=True), 'firm': Bool(), 'id': Str(RATED), 'close': Lst(Str(RATED)),
             'set': Str(), 'w': count, 't': count, 'l': count,
             'via': Lst(Str()), 'to': Str(DATE),
             'time': Obj({'x': Num(0, 100), 'lo': Num(0, 100), 'hi': Num(0, 100), 'n': count})}
    dim = Obj(dict(score, more=Lst(Obj(score, optional=('via', 'to', 'time')))), optional=('via', 'to', 'time'))
    tasks = Obj({'n': count, 'firm': Bool(), 'api': Opt(amount), 'by': Map(plan, amount), 'best': Opt(plan)})
    # One exact route of a paid plan: its own row and its own work. A score of
    # another plan never fills this row.
    route = Str(r'[A-Za-z0-9][A-Za-z0-9._/:\-]{0,120}')
    work = Obj({'pass': count, 'n': count, 'from': Str(DATE), 'to': Str(DATE)})
    model = Obj({'key': Str(MODEL), 'name': Str(), 'fam': one_of(FAMILIES), 'free': Bool(),
                 'where': Lst(plan), 'from': Opt(amount),                  # null: no plan with a confirmed price
                 'dims': Map('|'.join(JOBS), dim),
                 'ended': Bool(), 'offer': Bool(), 'incl': Lst(plan),          # a free offer that ended; plans that hold it at no charge
                 'tasks': Opt(tasks), 'reviews': Opt(tasks), 'api': Opt(amount),
                 'route': route, 'work': work}, optional=('offer', 'route', 'work'))   # null: free or not measured
    pick = Obj({'key': Str(MODEL), 'alt': Opt(Str(MODEL)), 'dear': Str(MODEL), 'unit': one_of(('tasks', 'reviews'))})
    in_plan = Obj({'ten': Opt(amount), 'month': Opt(amount), 'n': count, 'budget': Opt(amount)},
                  optional=('month', 'budget'))                               # pay as you go has neither
    plan_row = Obj({'id': plan, 'name': Str(),
                    'price': Opt(amount), 'priceKind': Str(r'[a-z ]+'),       # unconfirmed: price is null
                    'priceDate': Str(DATE), 'src': Str(LINK), 'budgetKind': one_of(('published', 'measured', 'estimate', 'none')),
                    'limits': Lst(Tup(Str(), Str())), 'first': Str(), 'data': Obj({'train': Str(), 'keep': Str(), 'src': Str(LINK), 'date': Str(DATE)}), 'volume': Obj({'month': amount, 'cache': Num(0, 100)}), 'speed': Lst(Obj({'name': Str(), 'first': Num(0, 600), 'lo': Num(0, 600), 'hi': Num(0, 600), 'tps': Num(0, 100000), 'from': Str(DATE), 'to': Str(DATE)})), 'limitSrc': Str(LINK), 'note': Str(empty=True), 'payg': Opt(Bool()),
                    'std': Opt(Str(MODEL)), 'models': Map(MODEL, in_plan),
                    # The budget of a plan that we measured. A published part of the approved design.
                    'window': one_of(('weekly', '7d', 'monthly', '5h')), 'windowUsd': amount, 'budgetDate': Str(DATE)},
                   optional=('window', 'windowUsd', 'first', 'speed', 'volume', 'data'))
    # A model of the public list of OpenCode: new, or free now. `released` and `since` can be unknown.
    listed = Obj({'id': Str(ROUTE_MODEL), 'name': Str(), 'released': Opt(Str(DATE)), 'since': Opt(Str(DATE)),
                  'score': Map('|'.join(JOBS), Tup(Num(0, 4000, True), Bool())), 'duels': count, 'key': Opt(Str(MODEL))})
    change = Obj({'date': Str(DATE), 'lines': Lst(Str())})
    return Obj(optional=('incl', 'untested'), keys={'untested': Lst(Obj({'name': Str(), 'src': Str(LINK), 'date': Str(DATE), 'tiers': Lst(Tup(Str(), Str())), 'note': Str()})), 'incl': Obj({'src': Str(), 'date': Str(DATE)}), 'today': Str(DATE), 'updated': Str(DATE), 'checked': Str(DATE), 'log': Lst(change),
                'free': Lst(listed), 'new': Lst(listed), 'window': Obj({'from': Str(DATE), 'to': Str(DATE)}),
                'models': Lst(model), 'mult': Obj({'adv': amount, 'src': Str(LINK), 'date': Str(DATE), 'week': amount,
                                                   'rows': Lst(Tup(Str(), amount, amount))}),
                'picks': Map('|'.join(JOBS), Opt(pick)), 'plans': Lst(plan_row), 'names': Map(MODEL, Str())})
