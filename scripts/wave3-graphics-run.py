#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Run wave-3 2D-graphic prompts through the local agy CLI (Nano Banana) with
parallel workers, rotating across saved local agy accounts.

Supports:
  - single-part 3-panel sheets (tasks.json)
  - multi-part sheets (tasks-groups.json): up to 3 parts per 3x3 sheet
    (each row = display | top | bottom for one part); split into raw/<id>.png.

Accounts are tracked in a persistent cooldown state file. When every account is
on cooldown (chat or image quota), workers sleep until the earliest reset and
then resume automatically.

Usage:
  python3 scripts/wave3-graphics-run.py --tasks /tmp/opencode/wave3-graphics/tasks-groups.json \
      --raw-dir /tmp/opencode/wave3-graphics/raw --workers 10
"""
import argparse
import base64
import concurrent.futures
import datetime
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wave3_graphics_lib import (  # noqa: E402
    compose_row_png, split_grid_sheet, split_sheet, validate_sheet,
)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
AGY = os.path.expanduser('~/.local/bin/agy')
ACCOUNT_DIRS = [
    '/home/sumanth/agy-auths/accounts',
    os.path.expanduser('~/.gemini'),
]
WORK_ROOT = '/tmp/opencode/wave3-graphics'
RAW_DIR = os.path.join(WORK_ROOT, 'raw')
WORK_DIR = os.path.join(WORK_ROOT, 'work')
PROFILE_DIR = os.path.join(WORK_ROOT, 'profiles')
LOG_PATH = os.path.join(WORK_ROOT, 'run.log')
STATE_PATH = os.path.join(WORK_ROOT, 'state.jsonl')
COOLDOWN_PATH = os.path.join(WORK_ROOT, 'account-cooldowns.json')
AGY_HOME_BASE = '/tmp/opencode/agy-profiles'

RESET_RE = re.compile(
    r'reset(?:s)?\s+(?:after|in)\s+(?:(\d+)\s*d\s*)?(?:(\d+)\s*h\s*)?(?:(\d+)\s*m\s*)?(?:(\d+)\s*s)?',
    re.IGNORECASE,
)
QUOTA_MARKERS = [
    'resource_exhausted', 'resourceexhausted', 'quota', 'exhausted',
    '429', 'rate limit', 'rate-limit', 'too many requests', 'capacity',
]
TRANSIENT_MARKERS = ['503', 'unavailable', 'timeout', 'timed out']


def parse_reset_seconds(text):
    m = RESET_RE.search(text or '')
    if not m:
        return None
    d, h, mi, s = (int(x) if x else 0 for x in m.groups())
    secs = d * 86400 + h * 3600 + mi * 60 + s
    return secs if secs > 0 else None


def parse_iso_epoch(s):
    try:
        return datetime.datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()
    except Exception:
        return None


def discover_accounts():
    """Return {email: token_file} preferring refreshed profile tokens."""
    out = {}
    cands = []
    for d in ACCOUNT_DIRS:
        if not os.path.isdir(d):
            continue
        for p in glob.glob(os.path.join(d, '*.json')):
            base = os.path.basename(p)
            if d.endswith('accounts') or base.startswith('account_'):
                cands.append(p)
    for p in sorted(cands):
        try:
            d = json.load(open(p))
        except Exception:
            continue
        tok = d.get('token', d)
        email = d.get('id_token_email')
        if not email:
            try:
                idt = tok.get('id_token', '')
                pl = idt.split('.')[1]
                pl += '=' * (-len(pl) % 4)
                email = json.loads(base64.urlsafe_b64decode(pl)).get('email')
            except Exception:
                continue
        if not email or not tok.get('refresh_token'):
            continue
        prev = out.get(email)
        if prev is None or os.path.getmtime(p) > os.path.getmtime(prev[0]):
            wrapped = {
                'token': {k: tok.get(k) for k in ('access_token', 'token_type', 'refresh_token', 'expiry', 'expires_in') if tok.get(k) is not None},
                'auth_method': d.get('auth_method', 'consumer'),
                'id_token_email': email,
            }
            if 'expiry' not in wrapped['token'] and tok.get('expires_in'):
                wrapped['token']['expiry'] = (
                    datetime.datetime.now(datetime.timezone.utc)
                    + datetime.timedelta(seconds=int(tok['expires_in']))
                ).isoformat()
            out[email] = (p, wrapped)
    final = {}
    for email, (src, wrapped) in out.items():
        prof = os.path.join(AGY_HOME_BASE, 'a-' + email.replace('@', '_at_'))
        tok = os.path.join(prof, '.gemini/antigravity-cli/antigravity-oauth-token')
        if os.path.exists(tok) and os.path.getsize(tok) > 100:
            final[email] = tok
        else:
            os.makedirs(os.path.dirname(tok), exist_ok=True)
            try:
                raw = json.load(open(src))
            except Exception:
                continue
            json.dump(raw if 'token' in raw else wrapped, open(tok, 'w'))
            final[email] = tok
    return final


def seed_profile(dest_home, token_path):
    cli = os.path.join(dest_home, '.gemini/antigravity-cli')
    os.makedirs(cli, exist_ok=True)
    shutil.copy(token_path, os.path.join(cli, 'antigravity-oauth-token'))
    settings = os.path.expanduser('~/.gemini/antigravity-cli/settings.json')
    if os.path.exists(settings):
        shutil.copy(settings, os.path.join(cli, 'settings.json'))


def probe_usage(email, token_path):
    prof = os.path.join(PROFILE_DIR, '_probe_' + email.replace('@', '_at_'))
    seed_profile(prof, token_path)
    env = os.environ.copy()
    env['HOME'] = prof
    env['AGY_CLI_FORCE_FILE_TOKEN_STORAGE'] = '1'
    try:
        p = subprocess.run(
            [AGY, '--dangerously-skip-permissions', '-p', '/usage'],
            capture_output=True, text=True, timeout=45, env=env, cwd=WORK_ROOT,
        )
        out = (p.stdout or '') + '\n' + (p.stderr or '')
    except Exception as e:
        return email, None, str(e)
    five = weekly = None
    five_reset = weekly_reset = None
    for line in out.splitlines():
        parts = [x.strip() for x in line.split('\t') if x.strip()]
        if len(parts) >= 3 and parts[0].startswith('Gemini Models'):
            try:
                pct = int(parts[2].rstrip('%'))
            except Exception:
                continue
            reset_epoch = parse_iso_epoch(parts[3]) if len(parts) > 3 else None
            if 'Five Hour' in parts[1]:
                five, five_reset = pct, reset_epoch
            elif 'Weekly' in parts[1]:
                weekly, weekly_reset = pct, reset_epoch
    if five is None:
        err = out.strip().splitlines()[-1] if out.strip() else 'no usage output'
        return email, None, err[:200]
    return email, {'five': five, 'weekly': weekly, 'five_reset': five_reset, 'weekly_reset': weekly_reset}, ''


class Account:
    def __init__(self, email, token_path, usage=None):
        self.email = email
        self.token_path = token_path
        self.five = (usage or {}).get('five', 0)
        self.weekly = (usage or {}).get('weekly', 0)
        self.status = 'ok'
        self.cooldown_until = 0.0
        self.reason = ''
        self.ineligible = False

    def available(self, now=None):
        now = time.time() if now is None else now
        if self.ineligible:
            return False
        if self.status == 'ok':
            return True
        return now >= self.cooldown_until


class AccountPool:
    def __init__(self, accounts, primary, cooldown_path):
        self.accounts = accounts
        self.primary = primary
        self.lock = threading.Lock()
        self.rr = 0
        self.cooldown_path = cooldown_path
        self._last_wait_log = 0.0

    def persist(self):
        data = {}
        for a in self.accounts:
            if a.cooldown_until > time.time():
                data[a.email] = {'until': a.cooldown_until, 'reason': a.reason}
        tmp = self.cooldown_path + '.tmp'
        json.dump(data, open(tmp, 'w'), indent=1)
        os.replace(tmp, self.cooldown_path)

    def set_cooldown(self, acct, until, reason):
        with self.lock:
            acct.status = 'cooldown'
            acct.cooldown_until = max(until, acct.cooldown_until)
            acct.reason = reason
            self.persist()

    def mark_ineligible(self, acct):
        with self.lock:
            acct.ineligible = True

    def pick(self, exclude=None):
        exclude = set(exclude or [])
        now = time.time()
        with self.lock:
            ordered = self.primary + [a for a in self.accounts if a not in self.primary]
            if not ordered:
                return None
            for _ in range(len(ordered)):
                self.rr = (self.rr + 1) % len(ordered)
                a = ordered[self.rr]
                if a.email in exclude or a.ineligible:
                    continue
                if a.available(now):
                    a.status = 'ok'
                    return a
            return None

    def wait_seconds(self):
        now = time.time()
        with self.lock:
            times = [a.cooldown_until for a in self.accounts if not a.ineligible and a.cooldown_until > now]
            if not times:
                return None
            return max(1.0, min(times) - now)

    def wait_and_log(self, seconds):
        now = time.time()
        if now - self._last_wait_log >= 240:
            self._last_wait_log = now
            nxt = datetime.datetime.fromtimestamp(time.time() + seconds).strftime('%H:%M:%S')
            print(f'[{time.strftime("%H:%M:%S")}] all accounts on quota cooldown; next reset in {seconds/60:.1f} min (~{nxt})', flush=True)


class Runner:
    def __init__(self, tasks, accounts, primary, workers, model, raw_dir, cooldown_path):
        self.tasks = tasks
        self.pool = AccountPool(accounts, primary, cooldown_path)
        self.workers = workers
        self.model = model
        self.raw_dir = raw_dir
        self.lock = threading.Lock()
        self.queue = list(tasks)
        self.total_tasks = len(tasks)
        self.total_parts = sum(len(t.get('ids', [])) for t in tasks)
        self.parts_done = 0
        self.completed = 0
        self.failed = 0
        self.logf = open(LOG_PATH, 'a')

    def log(self, msg):
        line = f'[{time.strftime("%H:%M:%S")}] {msg}'
        with self.lock:
            print(line, flush=True)
            self.logf.write(line + '\n')
            self.logf.flush()

    def next_task(self):
        with self.lock:
            if not self.queue:
                return None
            return self.queue.pop(0)

    def run_agy(self, profile_home, workdir, prompt):
        env = os.environ.copy()
        env['HOME'] = profile_home
        env['AGY_CLI_FORCE_FILE_TOKEN_STORAGE'] = '1'
        cmd = [
            AGY, '--dangerously-skip-permissions', '--model', self.model,
            '--print-timeout', '190s', '-p', prompt,
        ]
        t0 = time.time()
        try:
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=230, env=env, cwd=workdir)
            out = (p.stdout or '') + '\n' + (p.stderr or '')
            rc = p.returncode
        except subprocess.TimeoutExpired as e:
            raw = e.stdout or b''
            out = (raw.decode('utf-8', 'ignore') if isinstance(raw, bytes) else str(raw)) + '\nTIMEOUT'
            rc = -9
        return rc, out, time.time() - t0

    def recover_output(self, out_path, start_time, profile_home, workdir):
        if os.path.exists(out_path):
            return True
        cands = []
        for root in (workdir, os.path.join(profile_home, '.gemini/antigravity-cli/brain')):
            if not os.path.isdir(root):
                continue
            for p in glob.glob(os.path.join(root, '**', '*.png'), recursive=True):
                try:
                    if os.path.getmtime(p) >= start_time - 2 and os.path.getsize(p) > 30000:
                        cands.append((os.path.getmtime(p), p))
                except OSError:
                    pass
        cands.sort(reverse=True)
        for _, p in cands[:3]:
            try:
                split_sheet(p)
                shutil.copy(p, out_path)
                return True
            except Exception:
                try:
                    split_grid_sheet(p, 3, 3)
                    shutil.copy(p, out_path)
                    return True
                except Exception:
                    continue
        return False

    def finalize_task(self, task, out_path):
        """Validate the generated sheet and materialize raw/<id>.png files.
        Returns meta dict; raises on invalid output (rolling back partial files)."""
        kind = task.get('kind', 'single')
        if kind == 'group':
            rows = task.get('rows', len(task['ids']))
            grid, meta = split_grid_sheet(out_path, rows, 3)
            written = []
            try:
                for i, pid in enumerate(task['ids']):
                    dst = os.path.join(self.raw_dir, f'{pid}.png')
                    compose_row_png(grid[i], dst)
                    split_sheet(dst)  # validate row -> 3 panels
                    written.append(dst)
            except Exception:
                for p in written:
                    try:
                        os.remove(p)
                    except OSError:
                        pass
                raise
            return meta
        else:
            meta = validate_sheet(out_path)
            # copy into raw dir if the task output is elsewhere
            pid = task['ids'][0]
            dst = os.path.join(self.raw_dir, f'{pid}.png')
            if os.path.abspath(out_path) != os.path.abspath(dst):
                shutil.copy(out_path, dst)
            return meta

    def worker(self, wid):
        profile_home = os.path.join(PROFILE_DIR, f'w{wid}')
        workdir = os.path.join(WORK_DIR, f'w{wid}')
        os.makedirs(profile_home, exist_ok=True)
        os.makedirs(workdir, exist_ok=True)
        acct = None
        tried = set()
        while True:
            task = self.next_task()
            if task is None:
                return
            tid = task.get('group') or task['ids'][0]
            out_path = task['out']
            attempts = 0
            succeeded = False
            while attempts < 4:
                attempts += 1
                if acct is None or not acct.available():
                    acct = self.pool.pick(exclude=tried)
                    while acct is None:
                        wait = self.pool.wait_seconds()
                        if wait is None:
                            # no account has a future cooldown; wait a bit and retry
                            self.log(f'W{wid} waiting: no account available')
                            time.sleep(30)
                            tried = set()
                            acct = self.pool.pick()
                            if acct is None:
                                continue
                        else:
                            self.pool.wait_and_log(wait)
                            time.sleep(min(wait, 60))
                            tried = set()
                            acct = self.pool.pick(exclude=tried)
                    seed_profile(profile_home, acct.token_path)
                if os.path.exists(out_path):
                    try:
                        os.remove(out_path)
                    except OSError:
                        pass
                start = time.time()
                rc, out, secs = self.run_agy(profile_home, workdir, task['prompt'])
                low = out.lower()
                ok_file = self.recover_output(out_path, start, profile_home, workdir)
                valid = False
                verr = ''
                meta = None
                if ok_file:
                    try:
                        meta = self.finalize_task(task, out_path)
                        valid = True
                    except Exception as e:
                        verr = str(e)
                        try:
                            os.remove(out_path)
                        except OSError:
                            pass
                else:
                    verr = 'output file missing'
                if valid:
                    with self.lock:
                        self.completed += 1
                        self.parts_done += len(task['ids'])
                        done_parts = self.parts_done
                    self.log(
                        f'W{wid} OK {tid} ({",".join(task["ids"])}) via {acct.email} {secs:.0f}s '
                        f'[task {self.completed}/{self.total_tasks}, parts {done_parts}/{self.total_parts}]'
                    )
                    with self.lock:
                        with open(STATE_PATH, 'a') as f:
                            f.write(json.dumps({'id': tid, 'ids': task['ids'], 'ok': True, 'via': acct.email, 'secs': round(secs, 1), 'attempt': attempts, 'meta': meta}) + '\n')
                    tried = set()
                    succeeded = True
                    break
                tail = ' | '.join([l.strip() for l in out.strip().splitlines() if l.strip()][-2:]) if out.strip() else ''
                reset_secs = parse_reset_seconds(out)
                is_chat_quota = ('individual quota' in low) or ('upgrade your subscription' in low)
                is_image_quota = (not is_chat_quota) and any(m in low for m in QUOTA_MARKERS) and ('503' not in low)
                if is_chat_quota or is_image_quota:
                    until = time.time() + (reset_secs + 90 if reset_secs else 5 * 3600)
                    reason = 'chat-quota' if is_chat_quota else 'image-quota'
                    reset_txt = datetime.datetime.fromtimestamp(until).strftime('%H:%M:%S')
                    self.log(f'W{wid} FAIL {tid} via {acct.email} {secs:.0f}s {reason} until ~{reset_txt}: {tail[:140]}')
                    self.pool.set_cooldown(acct, until, reason)
                    tried.add(acct.email)
                    acct = None
                    continue
                if any(m in low for m in TRANSIENT_MARKERS):
                    self.log(f'W{wid} FAIL {tid} via {acct.email} {secs:.0f}s TRANSIENT: {tail[:140]}')
                    self.pool.set_cooldown(acct, time.time() + 60, 'transient')
                    tried.add(acct.email)
                    acct = None
                    time.sleep(2)
                    continue
                self.log(f'W{wid} FAIL {tid} via {acct.email} {secs:.0f}s ({verr}; rc={rc}): {tail[:140]}')
                # output/layout failure: retry with another account
                tried.add(acct.email)
                acct = None
                time.sleep(2)
            if not succeeded:
                with self.lock:
                    self.failed += 1
                    with open(STATE_PATH, 'a') as f:
                        f.write(json.dumps({'id': tid, 'ids': task['ids'], 'ok': False, 'attempts': attempts}) + '\n')

    def run(self):
        threads = []
        for i in range(self.workers):
            t = threading.Thread(target=self.worker, args=(i,), daemon=True)
            t.start()
            threads.append(t)
        for t in threads:
            t.join()
        self.log(f'DONE tasks={self.completed}/{self.total_tasks} parts={self.parts_done}/{self.total_parts} failed={self.failed}')
        self.logf.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workers', type=int, default=10)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--only', nargs='*')
    ap.add_argument('--only-group', nargs='*')
    ap.add_argument('--tasks', default=os.path.join(WORK_ROOT, 'tasks-groups.json'))
    ap.add_argument('--raw-dir', default=RAW_DIR)
    ap.add_argument('--cooldowns', default=COOLDOWN_PATH)
    ap.add_argument('--model', default='gemini-helium-low')
    args = ap.parse_args()

    os.makedirs(args.raw_dir, exist_ok=True)
    os.makedirs(PROFILE_DIR, exist_ok=True)
    os.makedirs(WORK_DIR, exist_ok=True)
    tasks = json.load(open(args.tasks))
    if args.only:
        wanted = set(args.only)
        tasks = [t for t in tasks if wanted & set(t['ids']) or (t.get('group') in wanted)]
    if args.only_group:
        wanted = set(args.only_group)
        tasks = [t for t in tasks if t.get('group') in wanted]

    def task_done(t):
        for pid in t['ids']:
            p = os.path.join(args.raw_dir, f'{pid}.png')
            if not os.path.exists(p):
                return False
            try:
                split_sheet(p)
            except Exception:
                return False
        return True

    pending = [t for t in tasks if not task_done(t)]
    if args.limit:
        pending = pending[:args.limit]
    print(f'tasks selected={len(tasks)} pending={len(pending)} parts={sum(len(t["ids"]) for t in pending)} workers={args.workers}', flush=True)
    if not pending:
        print('nothing to do')
        return

    # persistent cooldown state
    cooldowns = {}
    if os.path.exists(args.cooldowns):
        try:
            cooldowns = json.load(open(args.cooldowns))
        except Exception:
            cooldowns = {}

    accts = discover_accounts()
    print(f'discovered {len(accts)} local agy accounts; probing usage...', flush=True)
    now = time.time()
    accounts = []
    to_probe = []
    for email, tok in accts.items():
        cd = cooldowns.get(email)
        if cd and cd.get('until', 0) > now:
            a = Account(email, tok)
            a.status = 'cooldown'
            a.cooldown_until = cd['until']
            a.reason = cd.get('reason', 'quota')
            accounts.append(a)
            until = datetime.datetime.fromtimestamp(cd['until']).strftime('%H:%M:%S')
            print(f'  {email}: cooldown ({a.reason}) until ~{until}', flush=True)
        else:
            to_probe.append((email, tok))

    if to_probe:
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
            futs = [ex.submit(probe_usage, e, p) for e, p in to_probe]
            for f in concurrent.futures.as_completed(futs):
                email, usage, err = f.result()
                if usage:
                    a = Account(email, accts[email], usage)
                    accounts.append(a)
                    print(f'  {email}: 5h={usage["five"]}% weekly={usage["weekly"]}%', flush=True)
                    # If 5h quota is 0, set cooldown until its reset time (if known).
                    if usage['five'] <= 1 and usage.get('five_reset'):
                        a.status = 'cooldown'
                        a.cooldown_until = usage['five_reset'] + 60
                        a.reason = 'chat-quota'
                else:
                    low = err.lower()
                    if 'eligib' in low or 'sign in' in low or 'not eligible' in low:
                        a = Account(email, accts[email])
                        a.ineligible = True
                        accounts.append(a)
                    print(f'  {email}: probe failed ({err[:100]})', flush=True)
    pool_tmp = AccountPool(accounts, [], args.cooldowns)
    pool_tmp.persist()

    eligible = [a for a in accounts if not a.ineligible]
    eligible.sort(key=lambda a: (a.five, a.weekly), reverse=True)
    if not eligible:
        raise SystemExit('no eligible accounts found')
    primary = eligible[:5]
    print('accounts ready/cooldown:', [(a.email.split('@')[0], a.reason or 'ok', round(max(0, a.cooldown_until - time.time()) / 60, 1)) for a in eligible], flush=True)

    runner = Runner(pending, accounts, primary, min(args.workers, max(1, len(pending))), args.model, args.raw_dir, args.cooldowns)
    runner.run()


if __name__ == '__main__':
    main()
