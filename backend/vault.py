"""Single-instance backup engine. SQLite serializes writers and protects manifest references."""
import contextlib
import datetime as dt
import hmac
import json
import os
import shutil
import sqlite3
import uuid
from pathlib import Path

from storage import IntegrityError, LimitError, decode, encode

MAX_FILE = 25 * 1024 * 1024
RESERVE_BYTES = 64 * 1024 * 1024
CHAIN_LIMIT = 128
MAX_FILES = 500
MAX_POINTS = 128
DEFAULTS = {"rpo":24, "rto":2, "frequency":"manual", "retentionDays":30, "encrypt":True, "alerts":False, "offsite":False}
PERIOD = {"daily":86400, "weekly":604800, "monthly":2592000}
SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,settings TEXT NOT NULL,next_run INTEGER);
CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), expiry INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expiry);
CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY, window INTEGER NOT NULL, count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS versions(owner TEXT NOT NULL REFERENCES users(id),id TEXT NOT NULL,name TEXT NOT NULL,size INTEGER NOT NULL,mime TEXT NOT NULL,at TEXT NOT NULL,sha TEXT NOT NULL,stored INTEGER NOT NULL,PRIMARY KEY(owner,id));
CREATE TABLE IF NOT EXISTS files(owner TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,version TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(owner,id),UNIQUE(owner,name),FOREIGN KEY(owner,version) REFERENCES versions(owner,id));
CREATE TABLE IF NOT EXISTS backups(seq INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL REFERENCES users(id),id TEXT NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL,base TEXT,at TEXT NOT NULL,size INTEGER NOT NULL,count INTEGER NOT NULL,changed INTEGER NOT NULL,verified INTEGER NOT NULL DEFAULT 0,seal TEXT NOT NULL,UNIQUE(owner,id),FOREIGN KEY(owner,base) REFERENCES backups(owner,id));
CREATE TABLE IF NOT EXISTS entries(owner TEXT NOT NULL,backup TEXT NOT NULL,name TEXT NOT NULL,version TEXT,PRIMARY KEY(owner,backup,name),FOREIGN KEY(owner,backup) REFERENCES backups(owner,id) ON DELETE CASCADE,FOREIGN KEY(owner,version) REFERENCES versions(owner,id));
CREATE TABLE IF NOT EXISTS activity(seq INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL REFERENCES users(id),id TEXT NOT NULL,at TEXT NOT NULL,title TEXT NOT NULL,detail TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS activity_owner ON activity(owner,seq DESC);
"""

def now():
    return dt.datetime.now(dt.UTC).isoformat(timespec="milliseconds")

def uid():
    return uuid.uuid4().hex

class Problem(Exception):
    def __init__(self, status, message, code):
        self.status, self.message, self.code = status, message, code

def missing():
    return Problem(404, "That file or recovery point was not found.", "NOT_FOUND")

def invalid_backup():
    return Problem(409, "Could not verify this recovery point. The current workspace was not changed.", "INTEGRITY_FAILED")

class Vault:
    def __init__(self, root, key, limit):
        self.root, self.key, self.limit = Path(root), key, limit
        self.blobs = self.root / "blobs"
        self.db = self.root / "vault.sqlite"
        self.blobs.mkdir(exist_ok=True, parents=True, mode=0o700)
        with self.connect() as db:
            db.executescript(SCHEMA)
        with self.write() as db:
            self.sweep(db)

    @contextlib.contextmanager
    def connect(self):
        db = sqlite3.connect(self.db, timeout=15)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA synchronous=FULL")
        try:
            yield db
        finally:
            db.close()

    @contextlib.contextmanager
    def write(self):
        with self.connect() as db:
            with db:
                db.execute("BEGIN IMMEDIATE")
                yield db

    def sweep(self, db):
        # Run under the same writer lock as all blob publication.
        live = {r["id"] for r in db.execute("SELECT id FROM versions")}
        for path in self.blobs.iterdir():
            if path.name not in live:
                path.unlink()
        # If metadata deletes roll back, referenced ciphertext must still exist.
        db.execute("""DELETE FROM versions WHERE
          NOT EXISTS(SELECT 1 FROM files f WHERE f.owner=versions.owner AND f.version=versions.id)
          AND NOT EXISTS(SELECT 1 FROM entries e WHERE e.owner=versions.owner AND e.version=versions.id)""")

    def log(self, db, owner, title, detail):
        db.execute("INSERT INTO activity(owner,id,at,title,detail) VALUES(?,?,?,?,?)", (owner,uid(),now(),title,detail))
        db.execute("""DELETE FROM activity WHERE owner=? AND seq <
          COALESCE((SELECT seq FROM activity WHERE owner=? ORDER BY seq DESC LIMIT 1 OFFSET 499),0)""",(owner,owner))

    def workspace(self, db, owner):
        user = db.execute("SELECT name,settings,next_run FROM users WHERE id=?", (owner,)).fetchone()
        files = db.execute("""SELECT f.id,f.name,v.size,v.mime AS type,f.at,v.sha AS hash FROM files f
         JOIN versions v ON (f.owner,f.version)=(v.owner,v.id) WHERE f.owner=? ORDER BY f.at DESC,f.id""", (owner,))
        backups = db.execute("""SELECT id,name,kind AS type,base AS baseId,at,size,count,changed,verified
          FROM backups WHERE owner=? ORDER BY seq DESC""", (owner,))
        activity = db.execute("SELECT id,at,title,detail FROM activity WHERE owner=? ORDER BY seq DESC LIMIT 100", (owner,))
        used = db.execute("SELECT COALESCE(SUM(stored),0) FROM versions WHERE owner=?", (owner,)).fetchone()[0]
        available = min(self.limit-db.execute("SELECT COALESCE(SUM(stored),0) FROM versions").fetchone()[0], shutil.disk_usage(self.root).free-RESERVE_BYTES)
        return {"files":[dict(x) for x in files], "backups":[dict(x,verified=bool(x["verified"])) for x in backups],
         "activity":[dict(x) for x in activity], "settings":json.loads(user["settings"]), "profile":{"name":user["name"]},
         "storage":{"usedBytes":used,"availableBytes":max(0,available),"serviceLimitBytes":self.limit,
           "maxFileBytes":MAX_FILE}, "schedule":{"nextAt":dt.datetime.fromtimestamp(user["next_run"],dt.UTC).isoformat() if user["next_run"] else None}}

    def upload(self, db, owner, uploads):
        names = {r[0] for r in db.execute("SELECT name FROM files WHERE owner=?", (owner,))}
        if len(names | {item[0] for item in uploads}) > MAX_FILES:
            raise Problem(409, "The workspace has reached its 500-file limit.", "FILE_COUNT")
        self.sweep(db)
        used = sum(path.stat().st_size for path in self.blobs.iterdir())
        available = min(self.limit-used, shutil.disk_usage(self.root).free-RESERVE_BYTES)
        published = []
        try:
            for name, stream in uploads:
                vid = uid()
                path = self.blobs / vid
                with path.open("xb") as target:
                    published.append(path)
                    size, digest, stored = encode(stream,target,self.key,self.identity(owner,vid),MAX_FILE,available)
                available -= stored
                at = now()
                db.execute("INSERT INTO versions VALUES(?,?,?,?,?,?,?,?)",(owner,vid,name,size,"application/octet-stream",at,digest,stored))
                db.execute("""INSERT INTO files VALUES(?,?,?,?,?) ON CONFLICT(owner,name)
                  DO UPDATE SET id=excluded.id,version=excluded.version,at=excluded.at""",(owner,uid(),name,vid,at))
            self.directory_sync()
        except (OSError, LimitError) as error:
            for path in published:
                path.unlink(missing_ok=True)
            if isinstance(error,LimitError):
                raise Problem(413,str(error),"STORAGE_LIMIT") from error
            raise
        self.log(db,owner,"Files added",f"{len(uploads)} file(s) added.")
        self.sweep(db)

    def directory_sync(self):
        fd = os.open(self.blobs, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    @staticmethod
    def identity(owner, vid):
        return (owner + ":" + vid).encode("ascii")

    def version(self, db, owner, file_id):
        row = db.execute("""SELECT v.* FROM files f JOIN versions v ON (f.owner,f.version)=(v.owner,v.id)
          WHERE f.owner=? AND f.id=?""",(owner,file_id)).fetchone()
        if row is None:
            raise missing()
        return row

    def decode(self, source, version):
        return decode(source,self.key,self.identity(version["owner"],version["id"]),version["size"],version["sha"])

    def get_backup(self, db, owner, bid):
        point = db.execute("SELECT * FROM backups WHERE owner=? AND id=?",(owner,bid)).fetchone()
        if point is None:
            raise missing()
        return point

    def seal(self, owner, bid, base, changes):
        payload = json.dumps([owner,bid,base,sorted(changes.items())], ensure_ascii=False,separators=(",",":")).encode()
        return hmac.digest(self.key,b"datavault-manifest-v1\0"+payload,"sha256").hex()

    def materialize(self, db, owner, bid):
        seen, chain = set(), []
        while bid:
            if bid in seen or len(chain)>=CHAIN_LIMIT:
                raise invalid_backup()
            seen.add(bid)
            point = self.get_backup(db,owner,bid)
            changes = dict(db.execute("SELECT name,version FROM entries WHERE owner=? AND backup=?",(owner,bid)).fetchall())
            if not hmac.compare_digest(self.seal(owner,bid,point["base"],changes),point["seal"]):
                raise invalid_backup()
            chain.append(changes)
            bid = point["base"]
        result={}
        for changes in reversed(chain):
            for name, version in changes.items():
                if version is None:
                    result.pop(name,None)
                else:
                    result[name] = version
        return result

    def create_point(self, db, owner, name, kind):
        rows = db.execute("""SELECT f.name,v.* FROM files f JOIN versions v
          ON (f.owner,f.version)=(v.owner,v.id) WHERE f.owner=?""",(owner,)).fetchall()
        latest = db.execute("SELECT * FROM backups WHERE owner=? ORDER BY seq DESC LIMIT 1",(owner,)).fetchone()
        if not latest and not rows:
            raise Problem(409,"Upload a file before creating your first backup.","NO_FILES")
        if db.execute("SELECT COUNT(*) FROM backups WHERE owner=?",(owner,)).fetchone()[0]>=MAX_POINTS:
            raise Problem(409,"This workspace has reached 128 recovery points. Delete an unused point first.","POINT_COUNT")
        base = None
        if kind=="incremental":
            base=latest
        if kind=="differential":
            base=db.execute("SELECT * FROM backups WHERE owner=? AND kind='full' ORDER BY seq DESC LIMIT 1",(owner,)).fetchone()
        if kind!="full" and base is None:
            raise Problem(409,"Create a full backup first.","FULL_REQUIRED")
        base_id=base["id"] if base else None
        old=self.materialize(db,owner,base_id) if base_id else {}
        changes = {key:None for key in old}
        size=changed=0
        for row in rows:
            name_key, vid = row["name"],row["id"]
            old_version=old.get(name_key)
            if old_version and (db.execute("SELECT sha FROM versions WHERE owner=? AND id=?",(owner,old_version)).fetchone() or [None])[0]==row["sha"]:
                changes.pop(name_key,None)
                continue
            if not (self.blobs / vid).is_file():
                raise invalid_backup()
            changes[name_key]=vid
            size+=row["size"]
            changed+=1
        bid=uid()
        db.execute("""INSERT INTO backups(owner,id,name,kind,base,at,size,count,changed,seal)
          VALUES(?,?,?,?,?,?,?,?,?,?)""",(owner,bid,name,kind,base_id,now(),size,len(rows),changed,self.seal(owner,bid,base_id,changes)))
        db.executemany("INSERT INTO entries VALUES(?,?,?,?)",[(owner,bid,n,v) for n,v in changes.items()])
        self.log(db,owner,"Backup created",f"{name} · {kind}")

    def verify(self, db, owner, bid, restore=False):
        point=self.get_backup(db,owner,bid)
        results=self.materialize(db,owner,bid)
        try:
            for vid in set(results.values()):
                row=db.execute("SELECT * FROM versions WHERE owner=? AND id=?",(owner,vid)).fetchone()
                if not row:
                    raise IntegrityError
                with (self.blobs / vid).open("rb") as source:
                    for _ in self.decode(source,row):
                        pass
        except (OSError,IntegrityError) as error:
            raise invalid_backup() from error
        db.execute("UPDATE backups SET verified=1 WHERE owner=? AND id=?",(owner,bid))
        if restore:
            db.execute("DELETE FROM files WHERE owner=?",(owner,))
            db.executemany("INSERT INTO files VALUES(?,?,?,?,?)",[(owner,uid(),n,v,now()) for n,v in results.items()])
            self.sweep(db)
        self.log(db,owner,"Workspace restored" if restore else "Backup verified",point["name"])

    def delete_backup(self, db, owner, bid):
        point=self.get_backup(db,owner,bid)
        if db.execute("SELECT 1 FROM backups WHERE owner=? AND base=?",(owner,bid)).fetchone():
            raise Problem(409,"Another recovery point depends on this backup.","DEPENDENCY")
        db.execute("DELETE FROM backups WHERE owner=? AND id=?",(owner,bid))
        self.sweep(db)
        self.log(db,owner,"Backup removed",point["name"])
