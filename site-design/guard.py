"""Publish guard. It fails closed.

    python3 guard.py <staging folder>

Exit 0 only when each check ran and passed. Otherwise: one line for each fault, exit 1.
Exit 2: the guard could not run.

The private words stay outside this repository: SITE_PRIVATE_WORDS, default
~/.config/what-a-task-costs/private-words.txt. One word or /regex/ for each line.
A line that starts with # is a comment. No list, or an empty list, stops the publish.

A fault line never repeats the private text: it goes to a log and to a notice.
"""
import datetime as dt
import html
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import guard_schema as S  # noqa: E402

PRICE_DAYS = 14
DATA_DAYS = 3
MIN_DUELS = 4
NEEDED = ('index.html', 'subscriptions.html', 'feed.xml', 'site-data.json')
BLOB = re.compile(r'const UP="(?:\.\./)?",D=')

BUILT_IN = {
    'email address': r'[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}',
    'home path': r'(?:/home/|/Users/)[A-Za-z0-9_.\-]+|(?<![A-Za-z0-9])~/[A-Za-z0-9_.\-]+',
    'session id': r'\bses_[A-Za-z0-9]{8,}',
    'uuid': r'\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b',
    'ULID': r'\b0[0-7][0-9A-HJKMNP-TV-Z]{24}\b',
    'duel id': r'(?<![A-Za-z0-9_\-.])d-\d+\b',
    'API key': r'\b(?:sk-[A-Za-z0-9_\-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}'
               r'|AIza[0-9A-Za-z_\-]{30,}|xox[abprs]-[A-Za-z0-9\-]{10,}|eyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]{10,}'
               r'|Bearer\s+[A-Za-z0-9._\-]{20,})',
}
# Account data in text. A vendor limit ("5 hours", "20% of the month") does not match.
ACCOUNT = {
    'a remaining amount or a balance': r'\b(?:remaining|balance)\b',
    'a used share': r'\bused\b\s*:?\s*\d+(?:\.\d+)?\s*%|\d+(?:\.\d+)?\s*%\s*(?:is\s+)?(?:used|left)\b',
    'a reset time': r'\bresets?\s+(?:at|in|on)\b',
    'an account name or key': r'\baccount\s+(?:name|id|key)\b|\bapi[ _\-]?key\b|\baccess[ _\-]token\b',
}
ACCOUNT_KEY = re.compile(r'remain|balance|reset|used|spent|points|pairs|share|account|secret|password|token|email|session|duel_?id|^duel$', re.I)

faults = []


def bad(where, what):
    faults.append('%s: %s' % (where, what))


def stop(what):
    print('guard: cannot run: ' + what)
    sys.exit(2)


def private_words():
    path = os.environ.get('SITE_PRIVATE_WORDS') or os.path.expanduser('~/.config/what-a-task-costs/private-words.txt')
    try:
        lines = open(path, encoding='utf-8').read().splitlines()
    except (OSError, UnicodeError):
        stop('no readable list of private words (SITE_PRIVATE_WORDS)')
    out = []
    for n, line in enumerate(lines, 1):
        w = line.strip()
        if not w or w.startswith('#'):
            continue
        try:
            rx = w[1:-1] if len(w) > 2 and w[0] == w[-1] == '/' else re.escape(w)
            rx = re.compile(rx, re.I)
        except re.error:
            stop('line %d of the private words is not a valid pattern' % n)
        if rx.search(''):
            stop('line %d of the private words matches empty text' % n)
        out.append(('private word, line %d of the list' % n, rx))
    if not out:
        stop('the list of private words is empty')
    return out


def read_files(root):
    if not os.path.isdir(root):
        stop('the staging folder does not exist')
    files = {}
    for base, dirs, names in os.walk(root):
        for d in dirs:
            if os.path.islink(os.path.join(base, d)):
                bad(os.path.relpath(os.path.join(base, d), root), 'a link to a folder')
        for name in names:
            path = os.path.join(base, name)
            rel = os.path.relpath(path, root)
            if os.path.islink(path) or not rel.endswith(('.html', '.xml', '.json')):
                bad(rel, 'not an expected site file')
                continue
            try:
                files[rel] = open(path, encoding='utf-8').read()
            except (OSError, UnicodeError):
                bad(rel, 'cannot read as text')
    for name in NEEDED:
        if name not in files:
            bad(name, 'missing')
    return files


def _pairs(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ValueError('a key appears two times')
        out[k] = v
    return out


def _constant(name):
    raise ValueError(name + ' is not a number')


DECODER = json.JSONDecoder(object_pairs_hook=_pairs, parse_constant=_constant)


def page_data(rel, text):
    found = list(BLOB.finditer(text))
    if len(found) != 1:
        bad(rel, 'expected one data block, found %d' % len(found))
        return None
    try:
        data, end = DECODER.raw_decode(text, found[0].end())
    except ValueError as e:
        bad(rel, 'the data block is not valid: %s' % str(e)[:80])
        return None
    if not text.startswith(';\n', end):
        bad(rel, 'text follows the data block')
        return None
    return data


def check(rule, value, where):
    """Walk a value against the schema. An unknown key, a wrong type, or a null stops."""
    if isinstance(rule, S.Opt):
        if value is not None:
            check(rule.item, value, where)
        return
    if value is None:
        return bad(where, 'null or missing value')
    if isinstance(rule, S.Str):
        if not isinstance(value, str):
            return bad(where, 'expected text')
        if not rule.empty and value.strip() in ('', 'NaN', 'null', 'undefined', 'None'):
            return bad(where, 'empty value')
        if rule.pattern and not re.fullmatch(rule.pattern, value):
            return bad(where, 'value has an unknown form')
    elif isinstance(rule, S.Num):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or value in (float('inf'), float('-inf')):
            return bad(where, 'expected a number')
        if rule.integer and not isinstance(value, int):
            return bad(where, 'expected a whole number')
        if rule.lo is not None and value < rule.lo or rule.hi is not None and value > rule.hi:
            return bad(where, 'number out of range (minimum %s)' % rule.lo)
    elif isinstance(rule, S.Bool):
        if not isinstance(value, bool):
            return bad(where, 'expected true or false')
    elif isinstance(rule, (S.Lst, S.Tup)):
        if not isinstance(value, list):
            return bad(where, 'expected a list')
        if isinstance(rule, S.Tup):
            if len(value) != len(rule.items):
                return bad(where, 'list has the wrong size')
            for i, (r, v) in enumerate(zip(rule.items, value)):
                check(r, v, '%s[%d]' % (where, i))
        else:
            for i, v in enumerate(value):
                check(rule.item, v, '%s[%d]' % (where, i))
    else:
        if not isinstance(value, dict):
            return bad(where, 'expected an object')
        if isinstance(rule, S.Obj):
            for k in value:
                if k not in rule.keys:
                    # The key itself can hold private text: show only a plain one.
                    bad(where, 'unknown field %s' % (k if re.fullmatch(r'[A-Za-z_]{1,24}', k) else '(name not shown)'))
            for k, r in rule.keys.items():
                if k in value:
                    check(r, value[k], where + '.' + k)
                elif k not in rule.optional:
                    bad(where + '.' + k, 'missing value')
        else:
            for k, v in value.items():
                if not re.fullmatch(rule.key.pattern if isinstance(rule.key, S.Str) else rule.key, k):
                    bad(where, 'unknown dictionary key')
                    continue
                check(rule.value, v, where + '.' + k)


def walk(value, keys, texts):
    if isinstance(value, dict):
        for k, v in value.items():
            keys.add(k)
            texts.append(k)
            walk(v, keys, texts)
    elif isinstance(value, list):
        for v in value:
            walk(v, keys, texts)
    elif isinstance(value, str):
        texts.append(value)


def age(date, today):
    try:
        return (today - dt.date.fromisoformat(date)).days
    except (TypeError, ValueError):
        return None


def prices_and_scores(rel, D, today):
    """The rules that the schema cannot say."""
    a = age(D.get('today'), today)
    if a is None:
        bad(rel, 'the data has no date')
    elif not 0 <= a <= DATA_DAYS:
        bad(rel, 'the data date is %d days old; the limit is %d' % (a, DATA_DAYS))
    ranked = set()                       # plans that may show a price and hold a rank
    plans = [p for p in D.get('plans') or [] if isinstance(p, dict)]
    if not plans:
        bad(rel, 'no plans')
    if not D.get('models'):
        bad(rel, 'no models')
    for p in plans:
        where = '%s plan %s' % (rel, p.get('id') if re.fullmatch(r'[a-z0-9\-]{1,24}', str(p.get('id'))) else '?')
        a = age(p.get('priceDate'), today)
        if a is None:
            bad(where, 'no price check date')
        elif a < 0:
            bad(where, 'the price check date is in the future')
        elif a > PRICE_DAYS and (p.get('priceKind') == 'published' or p.get('price') not in (None, 0)):
            bad(where, 'the price was checked %d days ago; the limit is %d' % (a, PRICE_DAYS))
        if p.get('priceKind') == 'published':
            if p.get('price') is None:
                bad(where, 'a published price is missing')
            if not p.get('src'):
                bad(where, 'no source link for the price')
            elif a is not None and 0 <= a <= PRICE_DAYS:
                ranked.add(p.get('id'))
        elif p.get('price') not in (None, 0):             # build.py writes 0; the page says "not confirmed"
            bad(where, 'shows a price that is not confirmed')
        if p.get('priceKind') == 'published' and not p.get('payg') and p.get('price') == 0:
            bad(where, 'a published price is missing')
    for m in D.get('models') or []:
        if not isinstance(m, dict):
            continue
        where = '%s model %s' % (rel, m.get('key') if re.fullmatch(S.MODEL, str(m.get('key'))) else '?')
        for unit in ('tasks', 'reviews'):
            t = m.get(unit)
            if not isinstance(t, dict):
                continue
            by = t.get('by') if isinstance(t.get('by'), dict) else {}
            if set(by) - ranked:
                bad(where, '%s ranks a plan without a confirmed price' % unit)
            if t.get('best') is not None and t.get('best') not in ranked:
                bad(where, '%s picks a plan without a confirmed price' % unit)
        if m.get('from') not in (None, 0):
            prices = {p.get('price') for p in plans if p.get('id') in ranked}
            if m.get('from') not in prices:
                bad(where, 'the lowest price is not a confirmed plan price')
        if set(m.get('incl') or []) - ranked:
            bad(where, 'names a plan without a confirmed price')
        for dim in (m.get('dims') or {}).values():
            if not isinstance(dim, dict):
                continue
            for x in [dim] + [x for x in dim.get('more') or [] if isinstance(x, dict)]:
                if not isinstance(x.get('n'), int) or x['n'] < MIN_DUELS:
                    bad(where, 'a score from fewer than %d duels' % MIN_DUELS)


def scan(rel, text, rules):
    for label, rx in rules:
        if rx.search(text):
            bad(rel, label)


def main(root):
    words = private_words()
    try:
        plan_ids = [p['id'] for p in json.load(open(os.path.join(HERE, 'plans.json'), encoding='utf-8'))['plans']]
        plan_ids = sorted(set(plan_ids))
        assert plan_ids and all(re.fullmatch(r'[a-z0-9\-]+', i) for i in plan_ids)
    except (OSError, ValueError, KeyError, TypeError, AssertionError):
        stop('cannot read the plan ids of plans.json')
    rule = S.schema(plan_ids)
    today = dt.date.fromisoformat(os.environ['SITE_TODAY']) if os.environ.get('SITE_TODAY') else dt.date.today()
    private = words + [(k, re.compile(v)) for k, v in BUILT_IN.items()]
    account = [(k + ' (account data)', re.compile(v, re.I)) for k, v in ACCOUNT.items()]
    try:
        font = __import__('base64').b64encode(open(os.path.join(HERE, 'tools', 'font.woff2'), 'rb').read()).decode()
    except OSError:
        font = None

    files = read_files(root)
    first = None
    for rel, text in sorted(files.items()):
        if font:                                   # only the exact font of this repository
            text = text.replace(font, '')
        data, texts, keys = None, [], set()
        if rel.endswith('.html'):
            data = page_data(rel, files[rel])
            if data is not None:
                check(rule, data, rel + ' D')
                if isinstance(data, dict):
                    prices_and_scores(rel, data, today)
                    first = first if first is not None else data
                    if data != first:
                        bad(rel, 'the data differs from the data of another page')
        elif rel.endswith('.json'):
            try:
                data = DECODER.decode(files[rel])
            except ValueError as e:
                bad(rel, 'not valid JSON: %s' % str(e)[:80])
            if rel != 'site-data.json':
                bad(rel, 'unknown published JSON file')
            elif data is not None:
                check(S.public_schema(), data, rel)
        else:
            try:
                if '<!DOCTYPE' in text or '<!ENTITY' in text:
                    raise ET.ParseError('document type')
                for e in ET.fromstring(text).iter():
                    texts += [e.text or '', e.tail or ''] + list(e.attrib.values())
            except ET.ParseError:
                bad(rel, 'not a well-formed feed')
            for t in texts:
                if re.search(r'\b(?:NaN|undefined|null|Infinity)\b|\[object', t):
                    bad(rel, 'a broken value in the feed')
                    break
        walk(data, keys, texts)
        for k in keys:
            if ACCOUNT_KEY.search(k):
                bad(rel, 'a field name for account data or use')
        scan(rel, '\n'.join([rel, text, html.unescape(text).replace('\\/', '/')] + texts), private)
        # Style rules hold words such as text-wrap: balance. They are not text on the page.
        shown = re.sub(r'<style>.*?</style>', '', text, flags=re.S) if rel.endswith('.html') else text
        scan(rel, '\n'.join([html.unescape(shown)] + texts), account)

    out = list(dict.fromkeys(faults))
    for line in out[:200]:
        print(line.replace('\n', ' '))
    if len(out) > 200:
        print('... %d more faults' % (len(out) - 200))
    if out:
        return 1
    print('guard: passed, %d files' % len(files))
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 2:
        stop('usage: guard.py <staging folder>')
    try:
        sys.exit(main(sys.argv[1]))
    except SystemExit:
        raise
    except BaseException as e:          # fail closed, and say no data
        print('guard: cannot run: %s' % type(e).__name__)
        sys.exit(2)
