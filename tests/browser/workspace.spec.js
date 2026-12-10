import {test,expect} from "@playwright/test";
test("public signature visualization and navigation",async({page})=>{
 await page.goto("/");
 await expect(page.locator("h1")).toContainText("Keep a copy.");
 await page.getByRole("button",{name:"Off-site",exact:true}).click();
 await expect(page.locator(".vault-scene")).toHaveAttribute("data-layer","3");
 await page.getByRole("link",{name:"Open workspace",exact:false}).click();
 await expect(page.getByRole("heading",{name:"Overview",exact:true})).toBeVisible();
});
test("real local file preview backup and restore",async({page})=>{
 await page.goto("/#/files");
 await page.getByRole("button",{name:"Add files",exact:true}).first().click();
 await page.locator("#upload-input").setInputFiles({name:"sample.txt",mimeType:"text/plain",buffer:Buffer.from("original")});
 await page.getByRole("dialog").getByRole("button",{name:"Add files",exact:true}).click();
 await expect(page.getByText("sample.txt",{exact:true})).toBeVisible();
 await page.goto("/#/backups");
 await page.getByRole("button",{name:"New backup"}).click();
 await page.getByLabel("Backup name").fill("Initial point");
 await page.getByRole("dialog").getByRole("button",{name:"Create backup",exact:true}).click();
 await expect(page.getByText("Initial point",{exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Verify",exact:true}).click();
 await expect(page.getByText("Verified",{exact:true})).toBeVisible();
 await page.goto("/#/files");
 await page.getByRole("button",{name:"Remove sample.txt"}).click();
 await page.getByRole("dialog").getByRole("button",{name:"Remove file",exact:true}).click();
 await expect(page.getByText("Your library is empty")).toBeVisible();
 await page.goto("/#/backups");
 await page.getByRole("button",{name:"New backup"}).click();
 await page.getByLabel("Backup name").fill("Incremental point");
 await page.getByRole("dialog").locator("#method-select").selectOption("incremental");
 await page.getByRole("dialog").getByRole("button",{name:"Create backup",exact:true}).click();
 await expect(page.getByText("Incremental point",{exact:true})).toBeVisible();
 await page.getByRole("row").filter({hasText:"Initial point"}).getByRole("button",{name:"Restore",exact:true}).click();
 await page.getByRole("dialog").getByRole("button",{name:"Restore files",exact:true}).click();
 await expect(page.getByRole("dialog")).not.toBeVisible();
 await page.goto("/#/files");
 await expect(page.getByText("sample.txt",{exact:true})).toBeVisible();
 const downloaded=page.waitForEvent("download");
 await page.getByRole("button",{name:"Download sample.txt"}).click();
 expect((await downloaded).suggestedFilename()).toBe("sample.txt");
});

test("differential snapshots reconstruct additions, replacements and deletions",async({page})=>{
 await page.goto("/#/overview");
 await expect(page.getByRole("heading",{name:"Overview",exact:true})).toBeVisible();
 const result=await page.evaluate(async()=>{
  const {service}=await import("/service.js");
  const file=(name,text)=>new File([text],name,{type:"text/plain"});
  await service.upload([file("a.txt","old"),file("b.txt","remove")]);
  const full=(await service.createBackup({name:"Full",type:"full"})).backups[0];
  await service.upload([file("a.txt","new")]);
  const inc=(await service.createBackup({name:"Incremental",type:"incremental"})).backups[0];
  const b=(await service.load()).files.find(f=>f.name==="b.txt");
  await service.removeFile(b.id);
  await service.upload([file("c.txt","third")]);
  const diff=(await service.createBackup({name:"Differential",type:"differential"})).backups[0];
  const restored=await service.restore(diff.id);
  const output={base:diff.baseId,full:full.id,inc:inc.id,names:restored.files.map(f=>f.name).sort(),payload:diff.size,contents:await Promise.all(restored.files.map(async f=>[f.name,await (await service.download(f.id)).text()])),verified:(await service.verify(diff.id)).backups[0].verified};
  try{await service.removeBackup(full.id);output.blocked=false;}catch{output.blocked=true;}
  return output;
 });
 expect(result.base).toBe(result.full);
 expect(result.names).toEqual(["a.txt","c.txt"]);
 expect(result.payload).toBe(8);
 expect(Object.fromEntries(result.contents)).toEqual({"a.txt":"new","c.txt":"third"});
 expect(result.verified).toBe(true);
 expect(result.blocked).toBe(true);
});
