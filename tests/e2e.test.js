const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const { createApp } = require('../server');

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const STATIC_ROOT = path.join(__dirname, '..');

function getContentType(filePath) {
    const extension = path.extname(filePath).toLowerCase();

    switch (extension) {
        case '.html':
            return 'text/html; charset=utf-8';
        case '.js':
            return 'application/javascript; charset=utf-8';
        case '.css':
            return 'text/css; charset=utf-8';
        case '.json':
            return 'application/json; charset=utf-8';
        default:
            return 'text/plain; charset=utf-8';
    }
}

async function createStaticServer() {
    const server = http.createServer(async (req, res) => {
        try {
            const requestUrl = new URL(req.url, 'http://127.0.0.1');
            const relativePath = requestUrl.pathname === '/'
                ? 'index.html'
                : requestUrl.pathname.replace(/^\/+/, '');
            const filePath = path.join(STATIC_ROOT, relativePath);

            if (!filePath.startsWith(STATIC_ROOT)) {
                res.statusCode = 403;
                res.end('Forbidden');
                return;
            }

            const content = await fsp.readFile(filePath);
            res.statusCode = 200;
            res.setHeader('Content-Type', getContentType(filePath));
            res.end(content);
        } catch (error) {
            res.statusCode = 404;
            res.end('Not Found');
        }
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    return {
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        server
    };
}

async function createTestContext() {
    const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pratas-e2e-'));
    const productsFile = path.join(tempDir, 'produtos.json');
    const clientsFile = path.join(tempDir, 'clientes.json');

    await fsp.writeFile(productsFile, JSON.stringify([
        {
            id: 'prod-seed',
            nome: 'Anel Essencial',
            preco: 199.9,
            categoria: 'Aneis',
            imagem: 'https://example.com/anel.jpg',
            dataCriacao: '2026-04-18T20:00:00.000Z'
        }
    ], null, 2), 'utf8');
    await fsp.writeFile(clientsFile, '[]', 'utf8');

    const app = createApp({
        staticDir: path.join(__dirname, '..'),
        productsFile,
        clientsFile
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const staticServer = await createStaticServer();

    return {
        apiBaseUrl: `http://127.0.0.1:${server.address().port}/api`,
        appServer: server,
        staticBaseUrl: staticServer.baseUrl,
        staticServer: staticServer.server,
        tempDir
    };
}

async function cleanupContext(context) {
    await new Promise((resolve, reject) => {
        context.appServer.close((error) => {
            if (error) {
                reject(error);
                return;
            }

            resolve();
        });
    });

    await new Promise((resolve, reject) => {
        context.staticServer.close((error) => {
            if (error) {
                reject(error);
                return;
            }

            resolve();
        });
    });

    await fsp.rm(context.tempDir, { recursive: true, force: true });
}

const e2eTest = fs.existsSync(EDGE_PATH) ? test : test.skip;

e2eTest('fluxo E2E de login, produtos, clientes e vitrine funciona no navegador', async (t) => {
    const context = await createTestContext();
    const browser = await chromium.launch({
        executablePath: EDGE_PATH,
        headless: true
    });

    t.after(async () => {
        await browser.close();
        await cleanupContext(context);
    });

    const page = await browser.newPage();
    await page.addInitScript((apiBaseUrl) => {
        localStorage.setItem('prataApiBaseUrl', apiBaseUrl);
    }, context.apiBaseUrl);

    await page.goto(`${context.staticBaseUrl}/login.html`);
    await page.fill('#email', 'admin@prata925.com.br');
    await page.fill('#senha', '123');
    await page.click('#submitButton');
    await page.waitForURL('**/dashboard.html');

    const dashboardTitle = await page.locator('h1').textContent();
    assert.match(dashboardTitle, /Visao do negocio/);

    await page.goto(`${context.staticBaseUrl}/admin.html`);
    await page.click('#novaJoiaButton');
    await page.fill('#nome', 'Pulseira Aurora');
    await page.fill('#preco', '329.90');
    await page.selectOption('#categoria', 'Pulseiras');
    await page.fill('#imagem', 'https://example.com/pulseira.jpg');
    await page.click('#salvarButton');
    await page.waitForSelector('#produtoFeedback:not(.hidden)');

    const productFeedback = await page.locator('#produtoFeedback').textContent();
    assert.match(productFeedback, /Produto criado com sucesso/);
    assert.ok(await page.locator('text=Pulseira Aurora').first().isVisible());

    await page.goto(`${context.staticBaseUrl}/clientes.html`);
    await page.click('#novoClienteButton');
    await page.fill('#clienteNome', 'Joao Costa');
    await page.fill('#clienteEmail', 'joao@example.com');
    await page.fill('#clienteTelefone', '(21) 97777-6666');
    await page.fill('#clienteCidade', 'Niteroi');
    await page.click('#salvarClienteButton');
    await page.waitForSelector('#clienteFeedback:not(.hidden)');

    const clientFeedback = await page.locator('#clienteFeedback').textContent();
    assert.match(clientFeedback, /Cliente criado com sucesso/);
    assert.ok(await page.locator('text=joao@example.com').first().isVisible());

    await page.goto(`${context.staticBaseUrl}/dashboard.html`);
    await page.waitForSelector('#totalClientes');
    const totalClientes = await page.locator('#totalClientes').textContent();
    assert.equal(totalClientes.trim(), '1');

    await page.goto(`${context.staticBaseUrl}/`);
    await page.waitForSelector('text=Pulseira Aurora');
    assert.ok(await page.locator('text=Pulseira Aurora').first().isVisible());
});

e2eTest('layout responsivo permanece utilizavel em viewport de celular', async (t) => {
    const context = await createTestContext();
    const browser = await chromium.launch({
        executablePath: EDGE_PATH,
        headless: true
    });

    t.after(async () => {
        await browser.close();
        await cleanupContext(context);
    });

    const page = await browser.newPage({
        viewport: {
            width: 390,
            height: 844
        }
    });

    await page.addInitScript((apiBaseUrl) => {
        localStorage.setItem('prataApiBaseUrl', apiBaseUrl);
    }, context.apiBaseUrl);

    await page.goto(`${context.staticBaseUrl}/`);
    await page.waitForSelector('a[href="#colecoes"]');
    assert.ok(await page.locator('a[href="#colecoes"]').first().isVisible());

    const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.equal(homeOverflow, true);

    await page.goto(`${context.staticBaseUrl}/login.html`);
    await page.fill('#email', 'admin@prata925.com.br');
    await page.fill('#senha', '123');
    await page.click('#submitButton');
    await page.waitForURL('**/dashboard.html');

    await page.waitForSelector('.admin-bottom-nav');
    assert.ok(await page.locator('.admin-bottom-nav').isVisible());

    const dashboardOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.equal(dashboardOverflow, true);

    await page.goto(`${context.staticBaseUrl}/admin.html`);
    assert.ok(await page.locator('#novaJoiaButton').isVisible());
    const adminOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.equal(adminOverflow, true);

    await page.goto(`${context.staticBaseUrl}/clientes.html`);
    assert.ok(await page.locator('#novoClienteButton').isVisible());
    const clientesOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.equal(clientesOverflow, true);
});
