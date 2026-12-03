import {defineConfig,devices} from "@playwright/test";
export default defineConfig({
 testDir:"./tests/browser",fullyParallel:true,retries:0,
 use:{baseURL:"http://127.0.0.1:5173",trace:"retain-on-failure"},
 projects:[{name:"desktop",use:{...devices["Desktop Chrome"]}},{name:"mobile",use:{...devices["Pixel 7"]}}],
 webServer:{command:"python3 -m http.server 5173 --bind 127.0.0.1",url:"http://127.0.0.1:5173",reuseExistingServer:!process.env.CI}
});
