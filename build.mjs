import {mkdir,copyFile,rm} from "node:fs/promises";
const files = ["app.js","commands.js","comparison.css","comparison.js","config.js","index.html","mark.svg","motion.css","motion.js","pages.js","service.js","social-preview.jpg","styles.css","views.js"];
const out = new URL("./dist/",import.meta.url);
await rm(out,{recursive:true,force:true});
await mkdir(out,{recursive:true});
for(const file of files) await copyFile(new URL(file,import.meta.url),new URL(file,out));
console.log("Built "+files.length+" public assets into dist/");
