import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PublicError, digest, type Message, type Receipt } from './core.ts';

export type JobMeta = {
  delivery?: Receipt|'local'|'pending'|null;
  outcome?: 'withdrawn'|'stopped'|'waitingEnded'|'unknown'|null;
  recovery?: string|null;
};

export type Job = JobMeta & {
  id: number;
  scope: string;
  state: 'running' | 'completed' | 'cancelled' | 'failed' | 'interrupted';
  created: number;
  finished: number | null;
  result: string;
  activity: string;
  thread_key?: string|null;
};
const DAY = 86_400_000;

/** A separate SQLite file is a process lock. The OS releases it on crash. */
export class Store {
  private db: DatabaseSync;
  private lock?: DatabaseSync;
  private nextCleanup = 0;

  constructor(dir?: string) {
    if (dir) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      this.lock = new DatabaseSync(join(dir, 'instance.sqlite'));
      try { this.lock.exec('BEGIN EXCLUSIVE'); }
      catch {
        this.lock.close();
        throw new PublicError('该机器人已在此电脑运行，或数据目录被占用。请先关闭旧窗口。');
      }
    }
    let database:DatabaseSync|undefined;
    try {
      this.db = database = new DatabaseSync(dir ? join(dir, 'state.sqlite') : ':memory:');
      this.initialize();
    } catch (error) {
      try { database?.close(); } finally { this.lock?.close(); }
      throw error;
    }
  }

  private initialize() {
    this.db.exec(`
      PRAGMA busy_timeout=3000;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS seen (key TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, state TEXT NOT NULL,
        created INTEGER NOT NULL, finished INTEGER, result TEXT NOT NULL DEFAULT '', activity TEXT NOT NULL DEFAULT '',
        thread_key TEXT, delivery TEXT, outcome TEXT, recovery TEXT
      );
      CREATE INDEX IF NOT EXISTS jobs_scope ON jobs(scope,id);
    `);
    const columns=new Set(this.db.prepare('PRAGMA table_info(jobs)').all().map(c=>c.name));
    if (!columns.has('activity')) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN activity TEXT NOT NULL DEFAULT ''");
    }
    // Old jobs remain available by explicit number. Never guess their conversation.
    if (!columns.has('thread_key')) this.db.exec('ALTER TABLE jobs ADD COLUMN thread_key TEXT');
    for (const column of ['delivery','outcome','recovery']) {
      if (!columns.has(column)) this.db.exec('ALTER TABLE jobs ADD COLUMN '+column+' TEXT');
    }
    this.db.exec("UPDATE jobs SET delivery='unknown' WHERE delivery='pending'");
    this.db.exec('CREATE INDEX IF NOT EXISTS jobs_thread ON jobs(scope,thread_key,id)');
    this.db.prepare("UPDATE jobs SET state='interrupted', finished=?, result=? WHERE state='running'")
      .run(Date.now(), '上次桥接进程意外退出。请检查项目状态，任务没有自动重跑。');
    this.cleanup(Date.now());
  }

  close() { try { this.db.close(); } finally { this.lock?.close(); } }

  transaction(fn:()=>void) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  unbind() {
    this.transaction(()=>{
      for (const key of ['owner','project','projectCwd','projectNeedsChoice','pushAddress','pushPaused']) this.drop(key);
    });
  }

  get<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM kv WHERE key=?').get(key);
    return row && JSON.parse(String(row.value)) as T;
  }

  put(key: string, value: unknown) {
    this.db.prepare('INSERT INTO kv VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated=excluded.updated')
      .run(key, JSON.stringify(value), Date.now());
  }

  drop(key: string) { this.db.prepare('DELETE FROM kv WHERE key=?').run(key); }

  private cleanup(now: number) {
    if (now < this.nextCleanup) return;
    this.db.prepare('DELETE FROM seen WHERE at<?').run(now - DAY * 2);
    this.db.prepare("DELETE FROM jobs WHERE state!='running' AND finished<?").run(now - DAY * 14);
    this.nextCleanup = now + 3_600_000;
  }

  accept(m: Message, now = Date.now()): boolean {
    this.cleanup(now);
    const key = digest(JSON.stringify([m.kind, m.group ?? m.sender, m.id]));
    return this.db.prepare('INSERT OR IGNORE INTO seen VALUES(?,?)').run(key, now).changes === 1;
  }

  // Reserve a completed turn before a one-shot proactive send, including
  // when the process goes away between delivery and the HTTP response.
  claimPush(owner:string, thread:string, turn:string, now=Date.now()) {
    this.cleanup(now);
    const key=digest(JSON.stringify(['desktop-reply',owner,thread,turn]));
    return this.db.prepare('INSERT OR IGNORE INTO seen VALUES(?,?)').run(key,now).changes===1;
  }

  begin(scope: string, thread?: string): number {
    return Number(this.db.prepare("INSERT INTO jobs(scope,state,created,thread_key) VALUES(?,'running',?,?)")
      .run(scope, Date.now(), thread ? digest(thread) : null).lastInsertRowid);
  }

  bindJob(id:number, thread:string) {
    this.db.prepare("UPDATE jobs SET thread_key=? WHERE id=? AND state='running'").run(digest(thread),id);
  }

  threadJob(scope:string,thread:string) {
    return this.db.prepare("SELECT * FROM jobs WHERE scope=? AND thread_key=? AND state!='running' ORDER BY id DESC LIMIT 1")
      .get(scope,digest(thread)) as Job | undefined;
  }

  finish(id: number, state: Exclude<Job['state'], 'running'>, result: string, activity = '', meta:JobMeta={}) {
    this.transaction(()=>{
      this.db.prepare('UPDATE jobs SET state=?,finished=?,result=?,activity=?,delivery=?,outcome=?,recovery=? WHERE id=?')
        .run(state,Date.now(),result,activity,meta.delivery??null,meta.outcome??null,meta.recovery??null,id);
      this.db.exec("DELETE FROM jobs WHERE state!='running' AND id NOT IN (SELECT id FROM jobs ORDER BY id DESC LIMIT 50)");
    });
  }
  receipt(id:number,value:Receipt) {
    this.db.prepare("UPDATE jobs SET delivery=? WHERE id=? AND delivery='pending'").run(value,id);
  }
  abandon(id:number,message:string) {
    this.db.prepare("UPDATE jobs SET state='interrupted',outcome='unknown',result=?,finished=? WHERE id=? AND state='running'")
      .run(message,Date.now(),id);
  }

  job(scope: string, id?: number): Job | undefined {
    const row = id === undefined
      ? this.db.prepare("SELECT * FROM jobs WHERE scope=? AND state!='running' ORDER BY id DESC LIMIT 1").get(scope)
      : this.db.prepare('SELECT * FROM jobs WHERE scope=? AND id=?').get(scope, id);
    return row as Job | undefined;
  }

  recent(scope: string) {
    return this.db.prepare('SELECT id,created,state,delivery,outcome,recovery,thread_key FROM jobs WHERE scope=? ORDER BY id DESC LIMIT 10')
      .all(scope) as Pick<Job, 'id'|'created'|'state'|'delivery'|'outcome'|'recovery'|'thread_key'>[];
  }

}
