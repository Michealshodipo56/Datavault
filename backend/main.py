import base64
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import sys
import tempfile
import time
import unicodedata
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import quote, urlparse

from argon2 import PasswordHasher, exceptions as argon_errors
from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, EmailStr, Field, StrictBool
from starlette.datastructures import UploadFile
from starlette.staticfiles import StaticFiles

from storage import IntegrityError
from vault import DEFAULTS, PERIOD, Problem, Vault, missing, uid

GLOBAL_CAP = 1_000_000_000
MAX_REQUEST = 52 * 1024 * 1024
SESSION_TTL = 3600
PASSWORDS = PasswordHasher(time_cost=3, memory_cost=32768, parallelism=1)
DUMMY = PASSWORDS.hash(secrets.token_hex(20))

class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")

class Login(Model):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)

class Registration(Login):
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=12, max_length=256)

class Backup(Model):
    name: str = Field(min_length=1, max_length=120)
    type: Literal["full","incremental","differential"]

class Settings(Model):
    rpo: int | None = Field(default=None, strict=True, ge=1, le=8760)
    rto: int | None = Field(default=None, strict=True, ge=1, le=8760)
    frequency: Literal["manual","daily","weekly","monthly"] | None = None
    retentionDays: int | None = Field(default=None, strict=True, ge=1, le=3650)
    encrypt: StrictBool | None = None
    alerts: StrictBool | None = None

def unauthorized():
    return Problem(401,"Please sign in again.","AUTH_REQUIRED")

def clean(value):
    result = unicodedata.normalize("NFC", value.strip())
    if not result or any(unicodedata.category(c).startswith("C") for c in result):
        raise Problem(400,"Enter a valid name.","INVALID_NAME")
    return result

def filename(value):
    value=clean(value)
    if len(value.encode())>240 or value in {".",".."} or any(c in value for c in '/\\'):
        raise Problem(400,"A file has an unsupported name.","INVALID_FILENAME")
    return value

def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()

def new_session(db, owner):
    token=secrets.token_urlsafe(32)
    db.execute("DELETE FROM sessions WHERE expiry<=?",(int(time.time()),))
    db.execute("""DELETE FROM sessions WHERE owner=? AND digest NOT IN
       (SELECT digest FROM sessions WHERE owner=? ORDER BY expiry DESC,digest DESC LIMIT 9)""",(owner,owner))
    db.execute("INSERT INTO sessions VALUES(?,?,?)",(digest(token),owner,int(time.time())+SESSION_TTL))
    return {"accessToken":token,"tokenType":"Bearer","expiresIn":SESSION_TTL}

def config_from_env():
    private = Path(os.environ["DATAVAULT_KEY_FILE"])
    if private.stat().st_mode & 0o077:
        raise RuntimeError("Key file must not grant group or world access")
    key=base64.b64decode(private.read_bytes().strip(),validate=True)
    if len(key)!=32:
        raise RuntimeError("Expected a base64-encoded 32-byte key")
    origins=[x.strip() for x in os.environ.get("DATAVAULT_ORIGINS","").split(",") if x.strip()]
    for origin in origins:
        parts=urlparse(origin)
        if (parts.scheme!="https" or not parts.hostname or parts.path or parts.params or parts.query or parts.fragment
            or parts.username or parts.password or "*" in origin):
            raise RuntimeError("Origins must be exact HTTPS origins")
    return {"root":Path(os.environ["DATAVAULT_STORAGE"]), "key":key,
       "limit":int(os.environ.get("DATAVAULT_PAYLOAD_LIMIT",str(GLOBAL_CAP))),
       "origins":origins,"signup":os.environ.get("DATAVAULT_ALLOW_SIGNUP")=="1",
       "frontend":os.environ.get("DATAVAULT_FRONTEND")}

def scheduled_run(vault, clock=None):
    stamp=int(time.time()) if clock is None else clock
    with vault.connect() as read:
        due=[row[0] for row in read.execute("SELECT id FROM users WHERE next_run<=? ORDER BY next_run LIMIT 50",(stamp,))]
    for user in due:
        with vault.write() as db:
            row=db.execute("SELECT next_run,settings FROM users WHERE id=?",(user,)).fetchone()
            if not row or not row["next_run"] or row["next_run"]>stamp:
                continue
            cadence=json.loads(row["settings"])["frequency"]
            if cadence not in PERIOD:
                db.execute("UPDATE users SET next_run=NULL WHERE id=?",(user,))
                continue
            try:
                db.execute("SAVEPOINT scheduled")
                vault.create_point(db,user,"Scheduled full backup","full")
                db.execute("RELEASE scheduled")
            except Problem as exc:
                db.execute("ROLLBACK TO scheduled")
                db.execute("RELEASE scheduled")
                vault.log(db,user,"Scheduled backup not created",exc.message)
            db.execute("UPDATE users SET next_run=? WHERE id=?",(stamp+PERIOD[cadence],user))

def create_app(root=None, key=None, limit=GLOBAL_CAP, origins=(), signup=False, frontend=None):
    if root is None:
        return create_app(**config_from_env())
    if not isinstance(key,bytes) or len(key)!=32 or not 1<=limit<=GLOBAL_CAP:
        raise RuntimeError("Invalid storage security settings")

    @asynccontextmanager
    async def start(app):
        app.state.vault=Vault(root,key,limit)
        yield

    app=FastAPI(title="DataVault", docs_url=None, redoc_url=None, openapi_url=None, lifespan=start)
    app.add_middleware(CORSMiddleware,allow_origins=list(origins),allow_methods=["GET","POST","PATCH","DELETE"],
      allow_headers=["Authorization","Content-Type"],allow_credentials=False,max_age=600)
    api="/api/v1"

    @app.middleware("http")
    async def limits(request, call_next):
        if not request.url.path.startswith(api):
            return await call_next(request)
        if request.method in {"POST","PATCH"}:
            raw=request.headers.get("content-length","")
            maximum=MAX_REQUEST if request.url.path==api+"/files" else 8192
            if raw and (not raw.isascii() or not raw.isdecimal() or len(raw)>12 or int(raw)>maximum):
                return JSONResponse({"message":"The request is too large.","code":"REQUEST_LIMIT"},413)
            if not raw and request.headers.get("transfer-encoding"):
                return JSONResponse({"message":"The request must specify its size.","code":"SIZE_REQUIRED"},411)
        response=await call_next(request)
        response.headers["Cache-Control"]="no-store"
        response.headers["X-Content-Type-Options"]="nosniff"
        response.headers["Referrer-Policy"]="no-referrer"
        return response

    @app.exception_handler(Problem)
    async def problem(request, exc):
        return JSONResponse({"message":exc.message,"code":exc.code},exc.status)

    @app.exception_handler(RequestValidationError)
    async def validation(request, exc):
        return JSONResponse({"message":"Check the entered values and try again.","code":"INVALID_INPUT"},422)

    @app.exception_handler(sqlite3.Error)
    @app.exception_handler(OSError)
    async def service_error(request, exc):
        return JSONResponse({"message":"Storage is temporarily unavailable.","code":"STORAGE_UNAVAILABLE"},503)

    def vault(request:Request):
        return request.app.state.vault

    def token_of(request:Request):
        scheme,_,token=request.headers.get("authorization","").partition(" ")
        if scheme.lower()!="bearer" or len(token)!=43 or not token.isascii():
            raise unauthorized()
        return digest(token)

    def owner(request:Request, store=Depends(vault), token=Depends(token_of)):
        with store.connect() as db:
            row=db.execute("SELECT owner FROM sessions WHERE digest=? AND expiry>?",(token,int(time.time()))).fetchone()
        if row is None:
            raise unauthorized()
        return row["owner"]

    def throttle(store, request, route):
        now=int(time.time())
        ip=request.client.host if request.client else "unknown"
        key=hmac.digest(store.key,("rate:"+route+":"+ip).encode(),"sha256").hex()
        window=now//900
        with store.write() as db:
            db.execute("DELETE FROM attempts WHERE window<?",(window-1,))
            db.execute("""INSERT INTO attempts VALUES(?,?,1)
               ON CONFLICT(key) DO UPDATE SET count=CASE WHEN window=excluded.window THEN count+1 ELSE 1 END,window=excluded.window""",(key,window))
            count=db.execute("SELECT count FROM attempts WHERE key=?",(key,)).fetchone()[0]
        if count>(5 if route=="register" else 20):
            raise Problem(429,"Too many attempts. Try again in 15 minutes.","RATE_LIMIT")

    @app.get(api+"/health/live")
    def live():
        return {"status":"ok"}

    @app.get(api+"/health/ready")
    def ready(store=Depends(vault)):
        with store.connect() as db:
            db.execute("SELECT 1 FROM users LIMIT 1").fetchall()
        if not os.access(store.blobs,os.W_OK):
            raise Problem(503,"Storage unavailable.","STORAGE_UNAVAILABLE")
        return {"status":"ok"}

    @app.post(api+"/auth/register",status_code=201)
    def register(data:Registration, request:Request, store=Depends(vault)):
        if not signup:
            raise Problem(403,"New account registration is disabled.","REGISTRATION_DISABLED")
        throttle(store,request,"register")
        name=clean(data.name)
        hashed=PASSWORDS.hash(data.password)
        with store.write() as db:
            if db.execute("SELECT COUNT(*) FROM users").fetchone()[0]>=30:
                raise Problem(403,"This DataVault instance has reached its account limit.","REGISTRATION_DISABLED")
            if db.execute("SELECT 1 FROM users WHERE email=?",(data.email.casefold(),)).fetchone():
                raise Problem(409,"Unable to create this account. Try signing in.","REGISTRATION_CONFLICT")
            user=uid()
            db.execute("INSERT INTO users VALUES(?,?,?,?,?,NULL)",(user,data.email.casefold(),name,hashed,json.dumps(DEFAULTS)))
            store.log(db,user,"Workspace created","Private file workspace is ready.")
            return new_session(db,user)

    @app.post(api+"/auth/login")
    def login(data:Login, request:Request, store=Depends(vault)):
        throttle(store,request,"login")
        with store.connect() as db:
            user=db.execute("SELECT id,password FROM users WHERE email=?",(data.email.casefold(),)).fetchone()
        try:
            PASSWORDS.verify(user["password"] if user else DUMMY,data.password)
        except argon_errors.VerificationError as exc:
            raise Problem(401,"Email or password is incorrect.","LOGIN_FAILED") from exc
        if user is None:
            raise Problem(401,"Email or password is incorrect.","LOGIN_FAILED")
        with store.write() as db:
            if PASSWORDS.check_needs_rehash(user["password"]):
                db.execute("UPDATE users SET password=? WHERE id=?",(PASSWORDS.hash(data.password),user["id"]))
            return new_session(db,user["id"])

    @app.post(api+"/auth/logout",status_code=204)
    def logout(store=Depends(vault), token=Depends(token_of)):
        with store.write() as db:
            db.execute("DELETE FROM sessions WHERE digest=?",(token,))
        return Response(status_code=204)

    @app.get(api+"/workspace")
    def workspace(user=Depends(owner), store=Depends(vault)):
        with store.connect() as db:
            db.execute("BEGIN")
            return store.workspace(db,user)

    @app.post(api+"/files")
    async def upload(request:Request, user=Depends(owner), store=Depends(vault)):
        from starlette.concurrency import run_in_threadpool
        if not request.headers.get("content-type","").lower().startswith("multipart/form-data;"):
            raise Problem(415,"Upload files as multipart form data.","INVALID_UPLOAD")
        async with request.form(max_files=20,max_fields=0) as form:
            incoming=form.getlist("files")
            if not incoming or any(not isinstance(f,UploadFile) or not f.filename for f in incoming):
                raise Problem(400,"Select files to upload.","NO_FILES")
            items=[(filename(f.filename),f.file) for f in incoming]
            if len({x[0] for x in items})!=len(items):
                raise Problem(409,"Select only one file with each name.","DUPLICATE_NAME")
            def write():
                with store.write() as db:
                    store.upload(db,user,items)
                    return store.workspace(db,user)
            return await run_in_threadpool(write)

    @app.get(api+"/files/{fid}/download")
    def download(fid:str, user=Depends(owner), store=Depends(vault)):
        output=tempfile.TemporaryFile()
        try:
            with store.write() as db:
                row=store.version(db,user,fid)
                with (store.blobs/row["id"]).open("rb") as source:
                    for part in store.decode(source,row):
                        output.write(part)
            output.seek(0)
        except (OSError,IntegrityError) as exc:
            output.close()
            raise Problem(409,"The stored file did not pass integrity checks.","INTEGRITY_FAILED") from exc
        except Exception:
            output.close()
            raise
        def chunks():
            with output:
                while part:=output.read(65536):
                    yield part
        return StreamingResponse(chunks(), media_type="application/octet-stream",headers={
           "Content-Length":str(row["size"]),"Content-Disposition":"attachment; filename*=UTF-8''"+quote(row["name"],safe="")})

    @app.delete(api+"/files/{fid}")
    def remove(fid:str,user=Depends(owner),store=Depends(vault)):
        with store.write() as db:
            row=db.execute("SELECT name FROM files WHERE owner=? AND id=?",(user,fid)).fetchone()
            if not row:
                raise missing()
            db.execute("DELETE FROM files WHERE owner=? AND id=?",(user,fid))
            store.sweep(db)
            store.log(db,user,"File removed",row["name"])
            return store.workspace(db,user)

    @app.post(api+"/backups",status_code=201)
    def backup(data:Backup,user=Depends(owner),store=Depends(vault)):
        with store.write() as db:
            store.create_point(db,user,clean(data.name),data.type)
            return store.workspace(db,user)

    def validate_point(store,user,bid,restore):
        try:
            with store.write() as db:
                store.verify(db,user,bid,restore=restore)
                return store.workspace(db,user)
        except Problem as exc:
            if exc.code=="INTEGRITY_FAILED":
                with store.write() as db:
                    db.execute("UPDATE backups SET verified=0 WHERE owner=? AND id=?",(user,bid))
                    store.log(db,user,"Verification failed","Unable to validate a stored recovery point.")
            raise

    @app.post(api+"/backups/{bid}/verify")
    def verify(bid:str,user=Depends(owner),store=Depends(vault)):
        return validate_point(store,user,bid,False)

    @app.post(api+"/backups/{bid}/restore")
    def restore(bid:str,user=Depends(owner),store=Depends(vault)):
        return validate_point(store,user,bid,True)

    @app.delete(api+"/backups/{bid}")
    def remove_backup(bid:str,user=Depends(owner),store=Depends(vault)):
        with store.write() as db:
            store.delete_backup(db,user,bid)
            return store.workspace(db,user)

    @app.patch(api+"/settings")
    def settings(data:Settings,user=Depends(owner),store=Depends(vault)):
        changes=data.model_dump(exclude_none=True)
        if changes.get("encrypt") is False:
            raise Problem(422,"Encryption at rest cannot be disabled.","ENCRYPTION_REQUIRED")
        with store.write() as db:
            row=db.execute("SELECT settings,next_run FROM users WHERE id=?",(user,)).fetchone()
            merged=json.loads(row["settings"])
            next_run=row["next_run"]
            if "frequency" in changes and changes["frequency"]!=merged["frequency"]:
                interval=PERIOD.get(changes["frequency"])
                next_run=int(time.time())+interval if interval else None
            merged.update(changes)
            db.execute("UPDATE users SET settings=?,next_run=? WHERE id=?",(json.dumps(merged),next_run,user))
            store.log(db,user,"Preferences updated","Recovery objectives and server schedule saved.")
            return store.workspace(db,user)

    if frontend:
        @app.get("/config.js",include_in_schema=False)
        def web_config():
            return Response('export const config=Object.freeze({apiBase:"/api/v1"});',media_type="text/javascript",headers={"Cache-Control":"no-store"})
        app.mount("/",StaticFiles(directory=frontend,html=True),name="frontend")
    return app

if __name__=="__main__":
    if sys.argv[1:]!=["schedule"]:
        raise SystemExit("Use uvicorn main:create_app --factory, or python main.py schedule")
    cfg=config_from_env()
    scheduled_run(Vault(cfg["root"],cfg["key"],cfg["limit"]))
