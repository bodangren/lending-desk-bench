"""One command: rebuild the site, check it, and publish it when a number changed.

    python3 site-design/publish.py              build, check, commit on origin/main (not pushed)
    python3 site-design/publish.py --push       the same, and push that commit to main
    python3 site-design/publish.py --dry-run    build, check, say what would happen
    --force    publish a text or design change although no number changed

One line of output. Exit 0: published, committed, or no change. Exit 1: a step failed; the
last good pages stay. The full output of the steps is in reports/what-a-task-costs.log.

Settings come from the environment, or from ~/.config/what-a-task-costs/env (KEY=VALUE):
PICKER_JOBS (needed), SITE_PRIVATE_WORDS, SITE_LOG, SITE_LOCK.
The checkout and its branch are not touched: the commit is made in a detached worktree.
"""
import datetime as dt
import fcntl
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SITE_FILES = ('index.html', 'subscriptions.html', 'feed.xml', 'site-data.json')   # all that may enter docs/
LOG = []
LEFT_OUT = []


class Fail(Exception):
    pass


def load_env():
    path = os.environ.get('SITE_ENV_FILE') or os.path.expanduser('~/.config/what-a-task-costs/env')
    try:
        lines = open(path, encoding='utf-8').read().splitlines()
    except FileNotFoundError:
        return
    for line in lines:
        k, sep, v = line.strip().partition('=')
        if sep and not k.startswith('#'):
            os.environ.setdefault(k.strip(), os.path.expanduser(v.strip().strip('"\'')))


def run(step, args, env=None, cwd=ROOT, timeout=300):
    LOG.append('--- ' + step)
    try:
        r = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise Fail('%s: no end after %d seconds' % (step, timeout))
    except OSError as e:
        raise Fail('%s: cannot start: %s' % (step, e.strerror))
    LOG.append((r.stdout + r.stderr).rstrip())
    if r.returncode:
        lines = (r.stderr if r.stderr.strip() else r.stdout).strip().splitlines() or ['no output']
        if step == 'guard':
            raise Fail('guard: %d fault lines, first: %s' % (len(r.stdout.strip().splitlines()), (r.stdout.strip().splitlines() or lines)[0]))
        cause = next((l for l in lines if 'net::' in l or l.startswith('BAD')), lines[-1])   # node ends with its version
        raise Fail('%s: exit %d: %s' % (step, r.returncode, cause))
    return r.stdout


def git(*args, cwd=ROOT):
    return run('git ' + args[0], ['git', *args], cwd=cwd).strip()


def without_dates(v):
    if isinstance(v, dict):
        return {k: without_dates(x) for k, x in v.items() if k not in DATE_KEYS}
    if isinstance(v, list):
        return [without_dates(x) for x in v]
    return v


def digest(folder):
    """The `digest` that build.py writes of the numbers. None: there is no site-data.json (the old site)."""
    try:
        return json.load(open(os.path.join(folder, 'site-data.json'), encoding='utf-8'))['digest']
    except FileNotFoundError:
        return None


def left_out_models(out):
    keys = set()
    prefix = 'left out models: '
    for line in out.splitlines():
        if line.startswith(prefix):
            keys.update(k.strip() for k in line[len(prefix):].split(',') if k.strip())
    return sorted(keys)


def log_path(common):
    return os.environ.get('SITE_LOG') or (common and os.path.join(os.path.dirname(common), 'reports', 'what-a-task-costs.log'))


def notify_left_out(common, dry):
    try:
        _notify_left_out(common, dry)
    except Exception as e:
        LOG.append('notice failed: %s' % type(e).__name__)


def _notify_left_out(common, dry):
    models = sorted(set(LEFT_OUT))
    if dry or not models:
        return
    key = ','.join(models)
    lp = log_path(common)
    state = (lp + '.left-out') if lp else None
    if state:
        try:
            if open(state, encoding='utf-8').read().strip() == key:
                LOG.append('notice skipped: same models')
                return
        except OSError:
            pass
    line = 'what-a-task-costs LEFT_OUT %s models=%s' % (dt.date.today().isoformat(), key)
    def save():
        if not state: return
        try:
            folder = os.path.dirname(state)
            if folder: os.makedirs(folder, exist_ok=True)
            with open(state, 'w', encoding='utf-8') as f:
                f.write(key + '\n')
        except OSError:
            pass
    cmd = os.environ.get('BENCH_DAILY_NOTIFY_CMD') or ''
    if cmd:
        LOG.append('notice: ' + line)
        try:
            r = subprocess.run([cmd, line], capture_output=True, text=True, timeout=30)
        except subprocess.TimeoutExpired:
            LOG.append('notice failed: the send timed out')
            return
        except OSError as e:
            LOG.append('notice failed: the notice command cannot start: %s' % e.strerror)
            return
        if r.returncode:
            LOG.append('notice failed: the notice command exited %d' % r.returncode)
        else:
            save()
        return
    if os.environ.get('VITEST'):
        LOG.append('notice skipped: test')
        return
    cgroup_file = os.environ.get('BENCH_DAILY_CGROUP_FILE') or '/proc/self/cgroup'
    try:
        cgroup = open(cgroup_file, encoding='utf-8').read()
    except OSError:
        cgroup = ''
    if '/what-a-task-costs.service' not in cgroup:
        if os.environ.get('BENCH_DAILY_NOTIFY_LIVE') != '1':
            LOG.append('notice skipped: not the timer unit')
            return
        line = 'what-a-task-costs HAND LEFT_OUT %s models=%s' % (dt.date.today().isoformat(), key)
    LOG.append('notice: ' + line)
    pm_config = os.environ.get('BENCH_DAILY_PM_CONFIG') or os.path.expanduser('~/.config/ra-slots/config.json')
    if not os.path.isfile(pm_config):
        LOG.append('notice failed: no PM config file')
        return
    try:
        pm = json.load(open(pm_config, encoding='utf-8')).get('pmSession')
    except (OSError, ValueError, AttributeError):
        pm = None
    if not isinstance(pm, str) or not pm:
        LOG.append('notice failed: no pmSession in the PM config')
        return
    try:
        r = subprocess.run(['openchamber', 'session', 'send', '--session', pm,
                            '--dir', os.path.expanduser('~/Desktop/advantage-pr'), '--prompt', line],
                           capture_output=True, text=True, timeout=30)
    except subprocess.TimeoutExpired:
        LOG.append('notice failed: the send timed out')
        return
    except OSError as e:
        LOG.append('notice failed: openchamber cannot start: %s' % e.strerror)
        return
    if r.returncode == 124:
        LOG.append('notice failed: the send timed out')
    elif r.returncode:
        LOG.append('notice failed: openchamber exited %d' % r.returncode)
    else:
        save()


def publish(tmp, push, dry, force):
    staging, tree = os.path.join(tmp, 'site'), os.path.join(tmp, 'tree')
    os.mkdir(staging)
    git('fetch', '-q', 'origin', 'main')
    git('worktree', 'prune')
    git('worktree', 'add', '-q', '--detach', tree, 'origin/main')
    docs = os.path.join(tree, 'docs')
    env = dict(os.environ, SITE_OUT=staging, PYTHONDONTWRITEBYTECODE='1')
    env.pop('SITE_PREVIOUS', None)
    env.pop('SITE_TODAY', None)          # a test setting of the guard: never in a publish
    if os.path.isfile(os.path.join(docs, 'site-data.json')):
        env['SITE_PREVIOUS'] = os.path.join(docs, 'site-data.json')
    run('data', [sys.executable, os.path.join(HERE, 'data.py')], env)
    LEFT_OUT[:] = left_out_models(run('build', [sys.executable, os.path.join(HERE, 'build.py')], env))
    if not os.path.isfile(os.path.join(staging, 'index.html')):
        raise Fail('build: no index.html in SITE_OUT')
    run('guard', [sys.executable, os.path.join(HERE, 'guard.py'), staging], env)
    out = run('page check', ['node', os.path.join(HERE, 'tools', 'check.cjs')], env, timeout=600)
    if (out.strip().splitlines() or [''])[-1].strip() != 'faults 0':       # check.cjs exits 0 with faults too
        first = next((l for l in out.splitlines() if l.startswith('BAD')), 'no result line')
        raise Fail('page check: ' + first)

    for attempt in (1, 2, 3):
        if not force and digest(staging) == digest(docs):
            return 'no change: no number differs from docs/ on origin/main'
        if dry:
            return 'dry run: a number changed; this would publish'
        os.makedirs(docs, exist_ok=True)
        rels = []
        for name in SITE_FILES:
            src = os.path.join(staging, name)
            if os.path.isfile(src):
                dest = os.path.join(docs, name)
                if os.path.islink(dest):
                    raise Fail('copy: a link in docs/ at ' + name)
                shutil.copyfile(src, dest)
                rels.append('docs/' + name)
        git('add', '--', *rels, cwd=tree)
        staged = git('diff', '--cached', '--name-only', '--no-renames', cwd=tree).splitlines()
        if not staged:
            return 'no change: the site files equal docs/ on origin/main'
        if set(staged) - {'docs/' + n for n in SITE_FILES}:
            raise Fail('commit: a path that is not a site file')
        git('commit', '-q', '-m', 'site: rebuild What a Task Costs, %s' % dt.date.today(), cwd=tree)
        sha = git('rev-parse', 'HEAD', cwd=tree)
        if not push:
            return 'committed %s on origin/main, not pushed' % sha[:12]
        try:
            git('push', '-q', 'origin', sha + ':refs/heads/main', cwd=tree)    # fast-forward only, never forced
            return 'published %s' % sha[:12]
        except Fail:
            if attempt == 3:
                raise
        git('fetch', '-q', 'origin', 'main')
        git('reset', '-q', '--hard', 'origin/main', cwd=tree)


def main(argv):
    if set(argv) - {'--push', '--dry-run', '--force'}:
        print('publish: usage: publish.py [--push] [--dry-run] [--force]')
        return 1
    signal.signal(signal.SIGTERM, lambda *a: sys.exit('publish: FAILED: stopped by a signal; the last good pages stay'))
    tmp, common = None, None
    LEFT_OUT.clear()
    try:
        load_env()
        common = git('rev-parse', '--path-format=absolute', '--git-common-dir')
        top = os.path.dirname(common)              # the main checkout, also from a worktree
        lock = os.environ.get('SITE_LOCK') or os.path.join(top, '.tmp', 'weekly-cron.lock')   # the lock of cron-daily.sh
        os.makedirs(os.path.dirname(lock), exist_ok=True)
        with open(lock, 'a') as held:
            try:
                fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Fail('lock: another publish job holds it')
            tmp = tempfile.mkdtemp(prefix='what-a-task-costs-')
            try:
                line = publish(tmp, '--push' in argv, '--dry-run' in argv, '--force' in argv)
            finally:
                subprocess.run(['git', 'worktree', 'remove', '--force', os.path.join(tmp, 'tree')], cwd=ROOT, capture_output=True)
                shutil.rmtree(tmp, ignore_errors=True)
        print('publish: ' + line)
        code = 0
    except Exception as e:
        line = 'FAILED: %s; the last good pages stay' % (e if isinstance(e, Fail) else type(e).__name__)
        print('publish: ' + ' '.join(line.replace(os.path.expanduser('~'), '~').split())[:400])
        code = 1
    notify_left_out(common, '--dry-run' in argv)
    write_log(common, line)
    return code


def write_log(common, line):
    path = log_path(common)
    if not path:
        return
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'a', encoding='utf-8') as f:
            f.write('=== %s\n%s\n%s\n' % (dt.datetime.now().astimezone().isoformat(timespec='seconds'), '\n'.join(LOG), line))
    except OSError:
        pass


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
