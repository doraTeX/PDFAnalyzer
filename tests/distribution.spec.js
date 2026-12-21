import {test,expect} from '@playwright/test';import fs from 'node:fs';
test('Docker build context includes every frontend module and guarded Python core',()=>{
 const rules=fs.readFileSync('.dockerignore','utf8').split('\n');
 for(const name of fs.readdirSync('app/static'))if(fs.statSync('app/static/'+name).isFile())expect(rules).toContain('!app/static/'+name);
 const core=JSON.parse(fs.readFileSync('docker/core-files.json'));
 expect(core).toContain('app/resource_consent.py');for(const path of core)expect(rules).toContain('!'+path);
});
test('static distribution denies unused device permissions and serves the PWA MIME type',async({request})=>{
 const r=await request.get('/manifest.webmanifest');expect(r.headers()['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
 expect(r.headers()['content-type']).toContain('application/manifest+json');
 expect(fs.readFileSync('docker/nginx.conf','utf8')).toContain('application/manifest+json webmanifest;');
});

test('start page displays the version with the application title in both languages', async ({ page }) => {
  const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  await page.goto('/');
  const heading = page.getByRole('heading', { name: `PDF Analyzer v${version}` });
  await expect(heading.locator('.app-version')).toHaveText(`v${version}`);
  await expect(page.locator('#welcome-licenses').getByRole('link', { name: '第三者ライセンス' })).toBeVisible();

  await page.locator('#language').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(heading.locator('.app-version')).toBeVisible();
  await expect(page.locator('#welcome-licenses')).not.toContainText(`v${version}`);
});
