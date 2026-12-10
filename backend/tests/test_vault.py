import io
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from main import create_app, scheduled_run

PW="a secure demo password"
KEY=bytes(range(32))
FRONTEND="https://datavault-cloud.vercel.app"

@pytest.fixture()
def api(tmp_path):
    with TestClient(create_app(tmp_path,KEY,origins=[FRONTEND],signup=True)) as client:
        yield client,client.app.state.vault

def register(client, actor="alpha"):
    res=client.post("/api/v1/auth/register",json={"email":f"{actor}@example.com","password":PW,"name":actor})
    assert res.status_code==201,res.text
    return {"Authorization":"Bearer "+res.json()["accessToken"]}

def request(c,h,method,path,code=200,**kwargs):
    r=c.request(method,"/api/v1"+path,headers=h,**kwargs)
    assert r.status_code==code,r.text
    return r.json() if r.headers.get("content-type")=="application/json" else r

def upload(c,h,values,code=200):
    return request(c,h,"POST","/files",code,files=[("files",(n,io.BytesIO(v))) for n,v in values])

def backup(c,h,kind):
    return request(c,h,"POST","/backups",201,json={"name":kind,"type":kind})["backups"][0]

def files(c,h):
    return {f["name"]:request(c,h,"GET",f'/files/{f["id"]}/download').content
            for f in request(c,h,"GET","/workspace")["files"]}

def test_real_full_incremental_differential_restore(api):
    c,s=api
    h=register(c)
    assert request(c,h,"POST","/backups",409,json={"name":"start","type":"incremental"})["code"]=="NO_FILES"
    upload(c,h,[("a.txt",b"old"),("b.txt",bytes(range(255)))])
    full=backup(c,h,"full")
    assert full["size"]==258 and full["count"]==2
    u=upload(c,h,[("a.txt",b"new"),("c.txt",b"early")])
    inc=backup(c,h,"incremental")
    assert inc["baseId"]==full["id"] and inc["changed"]==2
    b=next(f for f in u["files"] if f["name"]=="b.txt")
    request(c,h,"DELETE",f'/files/{b["id"]}')
    upload(c,h,[("c.txt",b"late")])
    diff=backup(c,h,"differential")
    assert diff["baseId"]==full["id"] and diff["changed"]==2 and diff["count"]==2
    assert request(c,h,"DELETE",f'/backups/{full["id"]}',409)["code"]=="DEPENDENCY"
    for p,expected in [(full,{"a.txt":b"old","b.txt":bytes(range(255))}),
             (inc,{"a.txt":b"new","b.txt":bytes(range(255)),"c.txt":b"early"}),
             (diff,{"a.txt":b"new","c.txt":b"late"})]:
        state=request(c,h,"POST",f'/backups/{p["id"]}/restore')
        assert next(x for x in state["backups"] if x["id"]==p["id"])["verified"]
        assert files(c,h)==expected
    assert all(b"early" not in p.read_bytes() for p in s.blobs.iterdir())

def test_auth_revocation_and_isolation(api):
    c,s=api
    a,b=register(c),register(c,"beta")
    ws=upload(c,a,[("private.txt",b"private")])
    fid=ws["files"][0]["id"]
    bid=backup(c,a,"full")["id"]
    assert request(c,{},"GET","/workspace",401)["code"]=="AUTH_REQUIRED"
    assert request(c,b,"GET","/workspace")["files"]==[]
    for method,path in [("GET",f"/files/{fid}/download"),("DELETE",f"/files/{fid}"),
        ("POST",f"/backups/{bid}/verify"),("POST",f"/backups/{bid}/restore"),("DELETE",f"/backups/{bid}")]:
        request(c,b,method,path,404)
    request(c,a,"POST","/auth/logout",204)
    request(c,a,"GET","/workspace",401)
    assert request(c,{},"POST","/auth/login",401,json={"email":"alpha@example.com","password":"wrong"})["code"]=="LOGIN_FAILED"
    t=request(c,{},"POST","/auth/login",json={"email":"ALPHA@example.com","password":PW})
    assert len(t["accessToken"])==43
    with s.write() as db:
        db.execute("UPDATE sessions SET expiry=0")
    request(c,{"Authorization":"Bearer "+t["accessToken"]},"GET","/workspace",401)

def test_corrupt_ciphertext_does_not_change_current_library(api):
    c,s=api
    h=register(c)
    upload(c,h,[("a.txt",b"old")])
    point=backup(c,h,"full")
    request(c,h,"POST",f'/backups/{point["id"]}/verify')
    with s.connect() as db:
        vid=db.execute("SELECT version FROM entries").fetchone()[0]
    upload(c,h,[("a.txt",b"new")])
    path=s.blobs/vid
    content=bytearray(path.read_bytes())
    content[35]^=32
    path.write_bytes(content)
    assert request(c,h,"POST",f'/backups/{point["id"]}/restore',409)["code"]=="INTEGRITY_FAILED"
    assert files(c,h)=={"a.txt":b"new"}
    assert not request(c,h,"GET","/workspace")["backups"][0]["verified"]

def test_malformed_names_and_cors(api):
    c,_=api
    h=register(c)
    upload(c,h,[("../travel",b"data")],400)
    upload(c,h,[("duplicate",b"one"),("duplicate",b"two")],409)
    r=c.options("/api/v1/files",headers={"Origin":FRONTEND,"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization"})
    assert r.status_code==200 and r.headers["access-control-allow-origin"]==FRONTEND
    r=c.options("/api/v1/files",headers={"Origin":"https://unrelated.example","Access-Control-Request-Method":"POST"})
    assert r.status_code==400 and "access-control-allow-origin" not in r.headers

def test_batches_and_concurrent_tenants_share_one_quota(tmp_path):
    with TestClient(create_app(tmp_path,KEY,limit=230,signup=True)) as c:
        a,b=register(c),register(c,"beta")
        assert upload(c,a,[("one",b"1"*75),("two",b"2"*75)],413)["code"]=="STORAGE_LIMIT"
        assert not list((tmp_path/"blobs").iterdir())
        def write(h):
            return c.post("/api/v1/files",headers=h,files={"files":("file",b"0"*100)}).status_code
        with ThreadPoolExecutor(max_workers=2) as workers:
            assert sorted(workers.map(write,(a,b)))==[200,413]
        assert sum(x.stat().st_size for x in (tmp_path/"blobs").iterdir())<=230

def test_scheduler_persists_and_duplicate_ticks_do_not_repeat(api):
    c,s=api
    h=register(c)
    upload(c,h,[("readme.txt",b"data")])
    w=request(c,h,"PATCH","/settings",json={"frequency":"daily","rpo":24})
    assert w["schedule"]["nextAt"]
    assert request(c,h,"PATCH","/settings",422,json={"encrypt":False})["code"]=="ENCRYPTION_REQUIRED"
    stamp=int(time.time())
    with s.write() as db:
        db.execute("UPDATE users SET next_run=?",(stamp-1,))
    scheduled_run(s,stamp)
    scheduled_run(s,stamp)
    w=request(c,h,"GET","/workspace")
    assert len(w["backups"])==1 and w["backups"][0]["name"]=="Scheduled full backup"
    assert request(c,h,"PATCH","/settings",json={"frequency":"manual"})["schedule"]["nextAt"] is None

def test_persistence_over_restart(tmp_path):
    with TestClient(create_app(tmp_path,KEY,signup=True)) as c:
        h=register(c)
        upload(c,h,[("readme.txt",b"kept")])
        p=backup(c,h,"full")
    with TestClient(create_app(tmp_path,KEY)) as c:
        assert files(c,h)=={"readme.txt":b"kept"}
        request(c,h,"POST",f'/backups/{p["id"]}/verify')
        assert c.get("/api/v1/health/ready").json()=={"status":"ok"}
