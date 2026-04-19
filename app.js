(function () {
    const API_BASE_STORAGE_KEY = 'prataApiBaseUrl';
    const DEFAULT_API_BASE_URL = window.location.protocol === 'file:'
        ? 'http://127.0.0.1:3000/api'
        : `${window.location.origin}/api`;
    let resolvedApiBaseUrl = '';
    let apiBaseUrlPromise = null;

    function normalizeApiBaseUrl(value) {
        return String(value || '').trim().replace(/\/+$/, '');
    }

    function getApiOverride() {
        const metaOverride = document.querySelector('meta[name="prata-api-base"]')?.content;
        const storageOverride = localStorage.getItem(API_BASE_STORAGE_KEY);

        return normalizeApiBaseUrl(window.PRATA_API_BASE_URL || metaOverride || storageOverride);
    }

    function buildApiCandidates() {
        const candidates = [];
        const override = getApiOverride();
        const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';

        if (override) {
            candidates.push(override);
        }

        if (window.location.protocol !== 'file:') {
            candidates.push(`${window.location.origin}/api`);
        }

        candidates.push(`${protocol}//127.0.0.1:3000/api`);
        candidates.push(`${protocol}//localhost:3000/api`);

        return [...new Set(candidates.map(normalizeApiBaseUrl).filter(Boolean))];
    }

    async function probeApi(baseUrl) {
        try {
            const response = await fetch(`${baseUrl}/health`, {
                cache: 'no-store'
            });

            return response.ok;
        } catch (error) {
            return false;
        }
    }

    async function resolveApiBaseUrl() {
        if (resolvedApiBaseUrl) {
            return resolvedApiBaseUrl;
        }

        if (!apiBaseUrlPromise) {
            apiBaseUrlPromise = (async () => {
                const candidates = buildApiCandidates();

                for (const candidate of candidates) {
                    if (await probeApi(candidate)) {
                        resolvedApiBaseUrl = candidate;
                        localStorage.setItem(API_BASE_STORAGE_KEY, candidate);
                        return candidate;
                    }
                }

                resolvedApiBaseUrl = candidates[0] || DEFAULT_API_BASE_URL;
                return resolvedApiBaseUrl;
            })();
        }

        return apiBaseUrlPromise;
    }

    function getToken() {
        return localStorage.getItem('adminToken') || '';
    }

    function setToken(token) {
        localStorage.setItem('adminToken', token);
    }

    function clearToken() {
        localStorage.removeItem('adminToken');
    }

    function redirectToLogin() {
        window.location.href = 'login.html';
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#39;');
    }

    function formatCurrency(value) {
        return new Intl.NumberFormat('pt-BR', {
            style: 'currency',
            currency: 'BRL'
        }).format(Number(value) || 0);
    }

    function resolveImageSource(value) {
        return typeof value === 'string' && value.trim()
            ? value.trim()
            : 'https://via.placeholder.com/400?text=Joia+Indisponivel';
    }

    async function apiFetch(path, options) {
        const settings = options || {};
        const apiBaseUrl = await resolveApiBaseUrl();
        const requestHeaders = {
            ...(settings.headers || {})
        };

        if (settings.auth) {
            const token = getToken();
            if (token) {
                requestHeaders.Authorization = `Bearer ${token}`;
            }
        }

        let requestBody;
        if (settings.body !== undefined) {
            requestHeaders['Content-Type'] = 'application/json';
            requestBody = JSON.stringify(settings.body);
        }

        const response = await fetch(`${apiBaseUrl}${path}`, {
            method: settings.method || 'GET',
            headers: requestHeaders,
            body: requestBody
        });

        const contentType = response.headers.get('content-type') || '';
        const data = contentType.includes('application/json')
            ? await response.json()
            : await response.text();

        if (response.status === 401 && !settings.allowUnauthorized) {
            clearToken();
        }

        return { response, data };
    }

    async function isSessionValid() {
        const token = getToken();
        if (!token) {
            return false;
        }

        try {
            const result = await apiFetch('/session', {
                auth: true,
                allowUnauthorized: true
            });

            if (result.response.ok) {
                return true;
            }
        } catch (error) {
            console.error(error);
        }

        clearToken();
        return false;
    }

    async function requireAuth() {
        const valid = await isSessionValid();

        if (!valid) {
            redirectToLogin();
            return false;
        }

        return true;
    }

    async function logout() {
        try {
            if (getToken()) {
                await apiFetch('/logout', {
                    method: 'POST',
                    auth: true,
                    allowUnauthorized: true
                });
            }
        } catch (error) {
            console.error(error);
        }

        clearToken();
        redirectToLogin();
    }

    window.PrataApp = Object.freeze({
        API_BASE_URL: DEFAULT_API_BASE_URL,
        apiFetch,
        clearToken,
        escapeHtml,
        formatCurrency,
        getApiBaseUrl: resolveApiBaseUrl,
        getToken,
        isSessionValid,
        logout,
        redirectToLogin,
        requireAuth,
        resolveImageSource,
        setApiBaseUrl(baseUrl) {
            const normalized = normalizeApiBaseUrl(baseUrl);
            if (!normalized) {
                localStorage.removeItem(API_BASE_STORAGE_KEY);
                resolvedApiBaseUrl = '';
                apiBaseUrlPromise = null;
                return;
            }

            localStorage.setItem(API_BASE_STORAGE_KEY, normalized);
            resolvedApiBaseUrl = normalized;
            apiBaseUrlPromise = Promise.resolve(normalized);
        },
        setToken
    });
}());
