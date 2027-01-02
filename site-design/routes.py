"""Which route belongs to which plan of the site.

The route registries stay read-only. harness/model-guide/routes.json is the
snapshot of this repository. The live routes.json of ra-quota holds the routes
that we may run. Both use the same shape: a `routeToPlan` key is an exact route
or a prefix that ends with '/', and a `planSources` value is an alias chain that
ends in a source.

build.py uses EXACT and checks these tables. harness/site-tests uses the rest to
prove that every paid route has a plan row in plans.json.
"""

# One exact route of a paid plan. It gets its own row, its own real work, and
# never a score of another plan.
EXACT = {
    'minimax-cn-coding-plan/DeepSeek-Flash': {'key': 'deepseek-flash-minimax',
                                             'plan': 'minimax', 'meter': 'deepseek-flash'},
}

# Route prefix or exact route -> the plan id of the registry.
ROUTE_TO_PLAN = {
    'claude-agent/': 'claude',
    'deepseek/': 'deepseek',
    'kimi-code-plan-cn/': 'kimi-for-coding',
    'minimax-cn-coding-plan/': 'minimax-cn-coding-plan',
    'openai/': 'codex',
    'openkodo/': 'openkodo',
    'opencode-go/': 'opencode-go',
    'opendesign/': 'opendesign',
    'volcengine-agent-plan/': 'ark-agent',
}

# Plan id of the registry -> the id of the plan row of plans.json. A list: one
# registry plan sells more than one of our plans.
PLAN_TO_SITE = {
    'ark-acceptance': 'ark',
    'ark-agent': 'ark',
    'claude': 'claude',
    'claude-light': 'claude',
    'codex': 'codex',
    'codex-light': 'codex',
    'deepseek': 'deepseek',
    'kimi-for-coding': 'kimi',
    'minimax-cn-coding-plan': 'minimax',
    'openkodo': ['kodolite', 'kodopro'],
    'opencode-console-credit': 'go',
    'opencode-go': 'go',
    'opencode-go-bulk': 'go',
    'opendesign': 'opendesign',
}

# A source we pay for. A free offer and a credit balance are not a plan row.
UNPAID_SOURCES = ('free', 'credit')


def route_plan(route, table):
    """The plan of the registry for one route. An exact key wins over a prefix."""
    if not isinstance(route, str) or not isinstance(table, dict):
        return None
    if isinstance(table.get(route), str):
        return table[route]
    best = ''
    for key in table:
        if isinstance(key, str) and key.endswith('/') and route.startswith(key) and len(key) > len(best):
            best = key
    value = table.get(best)
    return value if isinstance(value, str) else None


def plan_source(plan, sources):
    """The source of a plan, at the end of its alias chain. None: no source."""
    if not isinstance(plan, str) or not isinstance(sources, dict):
        return None
    source, seen = sources.get(plan), {plan}
    while isinstance(source, str) and source.startswith('alias:'):
        target = source[6:]
        if target in seen:
            return None
        seen.add(target)
        source = sources.get(target)
    return source if isinstance(source, str) and source else None


def is_paid(source):
    """True: a plan quota we pay for."""
    return isinstance(source, str) and bool(source) and source not in UNPAID_SOURCES


def site_plans(registry_plan):
    """The plan rows of plans.json that one registry plan stands for."""
    value = PLAN_TO_SITE.get(registry_plan)
    if isinstance(value, str):
        return [value]
    return list(value) if isinstance(value, list) else []


def _gap(route, plan, plan_ids):
    if plan is None:
        return [{'route': route, 'plan': None, 'missing': ['(no plan in routeToPlan)']}]
    ids = site_plans(plan)
    if not ids:
        return [{'route': route, 'plan': plan, 'missing': ['(no plan row of the site)']}]
    missing = [i for i in ids if i not in plan_ids]
    return [] if not missing else [{'route': route, 'plan': plan, 'missing': missing}]


def _keep(out):
    seen, out2 = set(), []
    for gap in out:
        mark = (gap['plan'], tuple(gap['missing']))
        if mark in seen:
            continue
        seen.add(mark)
        out2.append(gap)
    return out2


def uncovered_rows(rows, plan_ids, table=None):
    """The paid rows of a route list with no plan row. A row is paid when it is
    not marked trial. Used by harness/site-tests on the repository snapshot."""
    table = ROUTE_TO_PLAN if table is None else table
    out = []
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict) or row.get('trial') is True:
            continue
        out.extend(_gap(row.get('route'), route_plan(row.get('route'), table), plan_ids))
    return _keep(out)


def uncovered_registry(registry, plan_ids, sources=None):
    """The paid plans of a route registry with no plan row. A plan is paid when
    its source is not free and not a credit balance. Used by harness/site-tests
    on the live registry."""
    table = registry.get('routeToPlan') if isinstance(registry, dict) else None
    if not isinstance(sources, dict):
        sources = registry.get('planSources') if isinstance(registry, dict) else None
    if not isinstance(table, dict):
        table = {}
    if not isinstance(sources, dict):
        sources = {}
    out = []
    for route in (registry.get('allowedRoutes') if isinstance(registry, dict) else None) or []:
        plan = route_plan(route, table)
        if plan is None or not is_paid(plan_source(plan, sources)):
            continue
        out.extend(_gap(route, plan, plan_ids))
    return _keep(out)
