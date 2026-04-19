const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { createApp, PLACEHOLDER_IMAGE } = require('../server');

async function createTestContext() {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pratas-test-'));
    const productsFile = path.join(tempDir, 'produtos.json');
    const clientsFile = path.join(tempDir, 'clientes.json');
    const seedProducts = [
        {
            id: 'prod-1',
            nome: 'Anel Essencial',
            preco: 199.9,
            categoria: 'Aneis',
            imagem: 'https://example.com/anel.jpg',
            dataCriacao: '2026-04-18T20:00:00.000Z'
        }
    ];
    const seedClients = [
        {
            id: 'cli-1',
            nome: 'Maria Silva',
            email: 'maria@example.com',
            telefone: '(11) 99999-9999',
            cidade: 'Sao Paulo',
            dataCriacao: '2026-04-18T20:00:00.000Z'
        }
    ];

    await fs.writeFile(productsFile, JSON.stringify(seedProducts, null, 2), 'utf8');
    await fs.writeFile(clientsFile, JSON.stringify(seedClients, null, 2), 'utf8');

    const app = createApp({
        staticDir: path.join(__dirname, '..'),
        productsFile,
        clientsFile
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));

    const port = server.address().port;

    return {
        baseUrl: `http://127.0.0.1:${port}`,
        clientsFile,
        productsFile,
        server,
        tempDir
    };
}

async function cleanupContext(context) {
    await new Promise((resolve, reject) => {
        context.server.close((error) => {
            if (error) {
                reject(error);
                return;
            }

            resolve();
        });
    });

    await fs.rm(context.tempDir, { recursive: true, force: true });
}

async function request(baseUrl, route, options) {
    const response = await fetch(`${baseUrl}${route}`, options);
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
        ? await response.json()
        : await response.text();

    return { response, data };
}

async function login(baseUrl) {
    const result = await request(baseUrl, '/api/login', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            email: 'admin@prata925.com.br',
            senha: '123'
        })
    });

    assert.equal(result.response.status, 200);
    assert.ok(result.data.token);
    return result.data.token;
}

function authHeaders(token) {
    return {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
    };
}

test('servidor entrega paginas publicas e saude da aplicacao', async (t) => {
    const context = await createTestContext();
    t.after(async () => {
        await cleanupContext(context);
    });

    const home = await request(context.baseUrl, '/');
    assert.equal(home.response.status, 200);
    assert.match(home.data, /Prata de Lei/);

    const dashboard = await request(context.baseUrl, '/dashboard.html');
    assert.equal(dashboard.response.status, 200);
    assert.match(dashboard.data, /Visao do negocio/);

    const prettyDashboard = await request(context.baseUrl, '/dashboard');
    assert.equal(prettyDashboard.response.status, 200);
    assert.match(prettyDashboard.data, /Visao do negocio/);

    const script = await request(context.baseUrl, '/app.js');
    assert.equal(script.response.status, 200);
    assert.match(script.data, /API_BASE_URL/);

    const hiddenServer = await request(context.baseUrl, '/server.js');
    assert.equal(hiddenServer.response.status, 404);
    assert.doesNotMatch(hiddenServer.data, /createApp/);

    const hiddenData = await request(context.baseUrl, '/produtos.json');
    assert.equal(hiddenData.response.status, 404);
    assert.doesNotMatch(hiddenData.data, /Anel Essencial/);

    const health = await request(context.baseUrl, '/api/health');
    assert.equal(health.response.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.equal(health.data.totalProdutos, 1);
    assert.equal(health.data.totalClientes, 1);
});

test('autenticacao, sessao e logout funcionam corretamente', async (t) => {
    const context = await createTestContext();
    t.after(async () => {
        await cleanupContext(context);
    });

    const invalidLogin = await request(context.baseUrl, '/api/login', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            email: 'errado@example.com',
            senha: '123'
        })
    });

    assert.equal(invalidLogin.response.status, 401);

    const token = await login(context.baseUrl);

    const session = await request(context.baseUrl, '/api/session', {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    assert.equal(session.response.status, 200);
    assert.equal(session.data.success, true);

    const logout = await request(context.baseUrl, '/api/logout', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    assert.equal(logout.response.status, 200);
    assert.equal(logout.data.success, true);

    const sessionAfterLogout = await request(context.baseUrl, '/api/session', {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    assert.equal(sessionAfterLogout.response.status, 401);
});

test('crud de produtos valida, sanitiza e persiste corretamente', async (t) => {
    const context = await createTestContext();
    t.after(async () => {
        await cleanupContext(context);
    });

    const token = await login(context.baseUrl);

    const publicList = await request(context.baseUrl, '/api/produtos');
    assert.equal(publicList.response.status, 200);
    assert.equal(publicList.data.length, 1);

    const unauthorizedCreate = await request(context.baseUrl, '/api/produtos', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            nome: 'Produto sem token',
            preco: 99,
            categoria: 'Aneis'
        })
    });
    assert.equal(unauthorizedCreate.response.status, 401);

    const invalidCreate = await request(context.baseUrl, '/api/produtos', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({
            nome: '',
            preco: -1,
            categoria: 'Aneis'
        })
    });
    assert.equal(invalidCreate.response.status, 400);

    const created = await request(context.baseUrl, '/api/produtos', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({
            nome: '<script>alert(1)</script> Colar Premium',
            preco: '249.5',
            categoria: '<b>Colares</b>',
            imagem: 'arquivo-invalido'
        })
    });

    assert.equal(created.response.status, 201);
    assert.equal(created.data.nome, 'Colar Premium');
    assert.equal(created.data.categoria, 'Colares');
    assert.equal(created.data.imagem, PLACEHOLDER_IMAGE);

    const byId = await request(context.baseUrl, `/api/produtos/${created.data.id}`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    assert.equal(byId.response.status, 200);
    assert.equal(byId.data.nome, 'Colar Premium');

    const updated = await request(context.baseUrl, `/api/produtos/${created.data.id}`, {
        method: 'PUT',
        headers: authHeaders(token),
        body: JSON.stringify({
            nome: 'Colar Premium Atualizado',
            preco: 300,
            categoria: 'Colares',
            imagem: 'https://example.com/colar.jpg'
        })
    });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.data.nome, 'Colar Premium Atualizado');
    assert.equal(updated.data.imagem, 'https://example.com/colar.jpg');

    const deleted = await request(context.baseUrl, `/api/produtos/${created.data.id}`, {
        method: 'DELETE',
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    assert.equal(deleted.response.status, 200);
    assert.equal(deleted.data.success, true);

    const missing = await request(context.baseUrl, `/api/produtos/${created.data.id}`, {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    assert.equal(missing.response.status, 404);
});

test('crud de clientes protege a rota e evita e-mails duplicados', async (t) => {
    const context = await createTestContext();
    t.after(async () => {
        await cleanupContext(context);
    });

    const token = await login(context.baseUrl);

    const unauthorizedList = await request(context.baseUrl, '/api/clientes');
    assert.equal(unauthorizedList.response.status, 401);

    const clients = await request(context.baseUrl, '/api/clientes', {
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    assert.equal(clients.response.status, 200);
    assert.equal(clients.data.length, 1);

    const created = await request(context.baseUrl, '/api/clientes', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({
            nome: 'Joao Costa',
            email: 'joao@example.com',
            telefone: '(21) 98888-7777',
            cidade: 'Rio de Janeiro'
        })
    });
    assert.equal(created.response.status, 201);
    assert.equal(created.data.email, 'joao@example.com');

    const duplicated = await request(context.baseUrl, '/api/clientes', {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify({
            nome: 'Outro Cliente',
            email: 'joao@example.com',
            telefone: '123',
            cidade: 'Curitiba'
        })
    });
    assert.equal(duplicated.response.status, 400);

    const updated = await request(context.baseUrl, `/api/clientes/${created.data.id}`, {
        method: 'PUT',
        headers: authHeaders(token),
        body: JSON.stringify({
            nome: 'Joao Costa Filho',
            email: 'joao.costa@example.com',
            telefone: '(21) 97777-6666',
            cidade: 'Niteroi'
        })
    });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.data.nome, 'Joao Costa Filho');
    assert.equal(updated.data.cidade, 'Niteroi');

    const deleted = await request(context.baseUrl, `/api/clientes/${created.data.id}`, {
        method: 'DELETE',
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    assert.equal(deleted.response.status, 200);
    assert.equal(deleted.data.success, true);
});
