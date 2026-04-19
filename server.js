const express = require('express');
const cors = require('cors');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const DEFAULT_ADMIN_USER = {
    email: 'admin@prata925.com.br',
    senha: '123'
};
const PLACEHOLDER_IMAGE = 'https://via.placeholder.com/400?text=Joia+Indisponivel';
const STATIC_FILES = ['index.html', 'login.html', 'dashboard.html', 'admin.html', 'clientes.html', 'style.css', 'app.js'];
const STATIC_PAGES = ['index', 'login', 'dashboard', 'admin', 'clientes'];

function sanitizeText(value) {
    if (typeof value !== 'string') {
        return '';
    }

    return value
        .replace(/<script.*?>.*?<\/script>/gis, '')
        .replace(/<.*?>/g, '')
        .trim();
}

function sanitizeEmail(value) {
    return sanitizeText(value).toLowerCase();
}

function sanitizePhone(value) {
    return sanitizeText(value).replace(/[^\d()+\-\s]/g, '').trim();
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidImageSource(value) {
    if (typeof value !== 'string' || !value.trim()) {
        return false;
    }

    const image = value.trim();
    return /^https?:\/\//i.test(image) || /^data:image\/[a-zA-Z+.-]+;base64,/i.test(image);
}

function resolveImageSource(value, fallback = PLACEHOLDER_IMAGE) {
    return isValidImageSource(value) ? value.trim() : fallback;
}

function toIsoDate(value, fallback = new Date().toISOString()) {
    if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
        return new Date(value).toISOString();
    }

    return fallback;
}

function normalizeStoredProduct(record = {}) {
    const createdAt = toIsoDate(record.dataCriacao);

    return {
        id: typeof record.id === 'string' && record.id ? record.id : crypto.randomUUID(),
        nome: sanitizeText(record.nome) || 'Produto sem nome',
        preco: Number.isFinite(Number(record.preco)) && Number(record.preco) > 0 ? Number(record.preco) : 0,
        categoria: sanitizeText(record.categoria) || 'Geral',
        imagem: resolveImageSource(record.imagem),
        dataCriacao: createdAt,
        dataAtualizacao: record.dataAtualizacao ? toIsoDate(record.dataAtualizacao, createdAt) : null
    };
}

function normalizeStoredClient(record = {}) {
    const createdAt = toIsoDate(record.dataCriacao);

    return {
        id: typeof record.id === 'string' && record.id ? record.id : crypto.randomUUID(),
        nome: sanitizeText(record.nome) || 'Cliente sem nome',
        email: sanitizeEmail(record.email),
        telefone: sanitizePhone(record.telefone),
        cidade: sanitizeText(record.cidade),
        dataCriacao: createdAt,
        dataAtualizacao: record.dataAtualizacao ? toIsoDate(record.dataAtualizacao, createdAt) : null
    };
}

function createJsonStore(filePath, normalizer) {
    return {
        async readAll() {
            try {
                const content = await fs.readFile(filePath, 'utf8');
                const parsed = content ? JSON.parse(content) : [];
                return Array.isArray(parsed) ? parsed.map(normalizer) : [];
            } catch (error) {
                if (error.code === 'ENOENT') {
                    return [];
                }

                throw error;
            }
        },

        async writeAll(records) {
            await fs.writeFile(filePath, JSON.stringify(records, null, 2), 'utf8');
        }
    };
}

function buildProductPayload(body, existingRecord) {
    const nome = sanitizeText(body?.nome);
    const categoria = sanitizeText(body?.categoria) || 'Geral';
    const preco = Number(body?.preco);

    if (!nome) {
        return { error: 'Nome invalido.' };
    }

    if (!Number.isFinite(preco) || preco <= 0) {
        return { error: 'Preco invalido.' };
    }

    return {
        record: {
            nome,
            preco,
            categoria,
            imagem: resolveImageSource(body?.imagem, existingRecord?.imagem || PLACEHOLDER_IMAGE)
        }
    };
}

function buildClientPayload(body) {
    const nome = sanitizeText(body?.nome);
    const email = sanitizeEmail(body?.email);
    const telefone = sanitizePhone(body?.telefone);
    const cidade = sanitizeText(body?.cidade);

    if (!nome) {
        return { error: 'Nome invalido.' };
    }

    if (!isValidEmail(email)) {
        return { error: 'E-mail invalido.' };
    }

    return {
        record: {
            nome,
            email,
            telefone,
            cidade
        }
    };
}

function sortByLatest(records) {
    return [...records].sort((left, right) => {
        const leftDate = Date.parse(left.dataAtualizacao || left.dataCriacao || 0);
        const rightDate = Date.parse(right.dataAtualizacao || right.dataCriacao || 0);
        return rightDate - leftDate;
    });
}

function createApiRouter({ productsStore, clientsStore, adminUser, activeTokens }) {
    const router = express.Router();

    function authMiddleware(req, res, next) {
        const authorization = req.headers.authorization || '';
        const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';

        if (!token || !activeTokens.has(token)) {
            return res.status(401).json({ error: 'Nao autorizado.' });
        }

        req.authToken = token;
        return next();
    }

    router.get('/health', async (req, res) => {
        try {
            const [products, clients] = await Promise.all([
                productsStore.readAll(),
                clientsStore.readAll()
            ]);

            return res.json({
                status: 'ok',
                totalProdutos: products.length,
                totalClientes: clients.length
            });
        } catch (error) {
            console.error('Erro ao consultar saude da aplicacao:', error);
            return res.status(500).json({ status: 'error' });
        }
    });

    router.post('/login', (req, res) => {
        const email = sanitizeEmail(req.body?.email);
        const senha = typeof req.body?.senha === 'string' ? req.body.senha : '';

        if (email === adminUser.email && senha === adminUser.senha) {
            const token = crypto.randomUUID();
            activeTokens.add(token);
            return res.json({ success: true, token });
        }

        return res.status(401).json({ success: false, message: 'Credenciais invalidas.' });
    });

    router.post('/logout', authMiddleware, (req, res) => {
        activeTokens.delete(req.authToken);
        return res.json({ success: true });
    });

    router.get('/session', authMiddleware, (req, res) => {
        return res.json({ success: true });
    });

    router.get('/dashboard', authMiddleware, async (req, res) => {
        try {
            const [products, clients] = await Promise.all([
                productsStore.readAll(),
                clientsStore.readAll()
            ]);
            const categories = new Set(products.map((product) => product.categoria).filter(Boolean));

            return res.json({
                totalProdutos: products.length,
                totalCategorias: categories.size,
                totalClientes: clients.length,
                ultimosProdutos: sortByLatest(products).slice(0, 5)
            });
        } catch (error) {
            console.error('Erro ao carregar dashboard:', error);
            return res.status(500).json({ error: 'Erro ao carregar dashboard.' });
        }
    });

    router.get('/produtos', async (req, res) => {
        try {
            const products = await productsStore.readAll();
            return res.json(sortByLatest(products));
        } catch (error) {
            console.error('Erro ao listar produtos:', error);
            return res.status(500).json({ error: 'Erro ao listar produtos.' });
        }
    });

    router.get('/produtos/:id', authMiddleware, async (req, res) => {
        try {
            const products = await productsStore.readAll();
            const product = products.find((item) => item.id === req.params.id);

            if (!product) {
                return res.status(404).json({ error: 'Produto nao encontrado.' });
            }

            return res.json(product);
        } catch (error) {
            console.error('Erro ao buscar produto:', error);
            return res.status(500).json({ error: 'Erro ao buscar produto.' });
        }
    });

    router.post('/produtos', authMiddleware, async (req, res) => {
        try {
            const payload = buildProductPayload(req.body);

            if (payload.error) {
                return res.status(400).json({ error: payload.error });
            }

            const products = await productsStore.readAll();
            const product = {
                id: crypto.randomUUID(),
                ...payload.record,
                dataCriacao: new Date().toISOString(),
                dataAtualizacao: null
            };

            products.push(product);
            await productsStore.writeAll(products);

            return res.status(201).json(product);
        } catch (error) {
            console.error('Erro ao criar produto:', error);
            return res.status(500).json({ error: 'Erro ao criar produto.' });
        }
    });

    router.put('/produtos/:id', authMiddleware, async (req, res) => {
        try {
            const products = await productsStore.readAll();
            const index = products.findIndex((item) => item.id === req.params.id);

            if (index === -1) {
                return res.status(404).json({ error: 'Produto nao encontrado.' });
            }

            const payload = buildProductPayload(req.body, products[index]);

            if (payload.error) {
                return res.status(400).json({ error: payload.error });
            }

            products[index] = {
                ...products[index],
                ...payload.record,
                dataAtualizacao: new Date().toISOString()
            };

            await productsStore.writeAll(products);
            return res.json(products[index]);
        } catch (error) {
            console.error('Erro ao atualizar produto:', error);
            return res.status(500).json({ error: 'Erro ao atualizar produto.' });
        }
    });

    router.delete('/produtos/:id', authMiddleware, async (req, res) => {
        try {
            const products = await productsStore.readAll();
            const exists = products.some((item) => item.id === req.params.id);

            if (!exists) {
                return res.status(404).json({ error: 'Produto nao encontrado.' });
            }

            await productsStore.writeAll(products.filter((item) => item.id !== req.params.id));
            return res.json({ success: true });
        } catch (error) {
            console.error('Erro ao excluir produto:', error);
            return res.status(500).json({ error: 'Erro ao excluir produto.' });
        }
    });

    router.get('/clientes', authMiddleware, async (req, res) => {
        try {
            const clients = await clientsStore.readAll();
            return res.json(sortByLatest(clients));
        } catch (error) {
            console.error('Erro ao listar clientes:', error);
            return res.status(500).json({ error: 'Erro ao listar clientes.' });
        }
    });

    router.get('/clientes/:id', authMiddleware, async (req, res) => {
        try {
            const clients = await clientsStore.readAll();
            const client = clients.find((item) => item.id === req.params.id);

            if (!client) {
                return res.status(404).json({ error: 'Cliente nao encontrado.' });
            }

            return res.json(client);
        } catch (error) {
            console.error('Erro ao buscar cliente:', error);
            return res.status(500).json({ error: 'Erro ao buscar cliente.' });
        }
    });

    router.post('/clientes', authMiddleware, async (req, res) => {
        try {
            const payload = buildClientPayload(req.body);

            if (payload.error) {
                return res.status(400).json({ error: payload.error });
            }

            const clients = await clientsStore.readAll();
            const duplicatedEmail = clients.some((item) => item.email === payload.record.email);

            if (duplicatedEmail) {
                return res.status(400).json({ error: 'Ja existe um cliente com esse e-mail.' });
            }

            const client = {
                id: crypto.randomUUID(),
                ...payload.record,
                dataCriacao: new Date().toISOString(),
                dataAtualizacao: null
            };

            clients.push(client);
            await clientsStore.writeAll(clients);

            return res.status(201).json(client);
        } catch (error) {
            console.error('Erro ao criar cliente:', error);
            return res.status(500).json({ error: 'Erro ao criar cliente.' });
        }
    });

    router.put('/clientes/:id', authMiddleware, async (req, res) => {
        try {
            const clients = await clientsStore.readAll();
            const index = clients.findIndex((item) => item.id === req.params.id);

            if (index === -1) {
                return res.status(404).json({ error: 'Cliente nao encontrado.' });
            }

            const payload = buildClientPayload(req.body);

            if (payload.error) {
                return res.status(400).json({ error: payload.error });
            }

            const duplicatedEmail = clients.some((item, itemIndex) => item.email === payload.record.email && itemIndex !== index);

            if (duplicatedEmail) {
                return res.status(400).json({ error: 'Ja existe um cliente com esse e-mail.' });
            }

            clients[index] = {
                ...clients[index],
                ...payload.record,
                dataAtualizacao: new Date().toISOString()
            };

            await clientsStore.writeAll(clients);
            return res.json(clients[index]);
        } catch (error) {
            console.error('Erro ao atualizar cliente:', error);
            return res.status(500).json({ error: 'Erro ao atualizar cliente.' });
        }
    });

    router.delete('/clientes/:id', authMiddleware, async (req, res) => {
        try {
            const clients = await clientsStore.readAll();
            const exists = clients.some((item) => item.id === req.params.id);

            if (!exists) {
                return res.status(404).json({ error: 'Cliente nao encontrado.' });
            }

            await clientsStore.writeAll(clients.filter((item) => item.id !== req.params.id));
            return res.json({ success: true });
        } catch (error) {
            console.error('Erro ao excluir cliente:', error);
            return res.status(500).json({ error: 'Erro ao excluir cliente.' });
        }
    });

    return router;
}

function registerStaticRoutes(app, staticDir) {
    app.get('/', (req, res) => {
        res.sendFile(path.join(staticDir, 'index.html'));
    });

    for (const page of STATIC_PAGES) {
        app.get(`/${page}`, (req, res) => {
            res.sendFile(path.join(staticDir, `${page}.html`));
        });
    }

    for (const file of STATIC_FILES) {
        app.get(`/${file}`, (req, res) => {
            res.sendFile(path.join(staticDir, file));
        });
    }
}

function createApp(options = {}) {
    const staticDir = options.staticDir || __dirname;
    const productsFile = options.productsFile || path.join(__dirname, 'produtos.json');
    const clientsFile = options.clientsFile || path.join(__dirname, 'clientes.json');
    const adminUser = options.adminUser || DEFAULT_ADMIN_USER;
    const activeTokens = new Set();

    const app = express();
    const productsStore = createJsonStore(productsFile, normalizeStoredProduct);
    const clientsStore = createJsonStore(clientsFile, normalizeStoredClient);

    app.use(cors());
    app.use(express.json({ limit: '10mb' }));

    app.use('/api', createApiRouter({
        productsStore,
        clientsStore,
        adminUser,
        activeTokens
    }));

    registerStaticRoutes(app, staticDir);

    app.use('/api', (req, res) => {
        res.status(404).json({ error: 'Rota nao encontrada.' });
    });

    app.use((req, res) => {
        res.status(404).sendFile(path.join(staticDir, 'index.html'));
    });

    return app;
}

function startServer(options = {}) {
    const app = options.app || createApp(options);
    const port = options.port || DEFAULT_PORT;

    return app.listen(port, () => {
        if (!options.silent) {
            console.log(`Servidor rodando em http://127.0.0.1:${port}`);
        }
    });
}

if (require.main === module) {
    startServer();
}

module.exports = {
    PLACEHOLDER_IMAGE,
    createApp,
    startServer,
    sanitizeText,
    isValidEmail,
    isValidImageSource
};
