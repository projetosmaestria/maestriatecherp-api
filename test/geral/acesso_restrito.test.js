jest.mock('node-fetch', () => jest.fn());
// O model real é um proxy que exige a empresa da requisição (databases/fachada.js)
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
const fetch = require('node-fetch');
const Colaborador = require('../../models/vendas/colaborador');
const acessoRestrito = require('../../services/geral/acesso_restrito');
const auth = require('../../controllers/auth');

const resposta = (status, corpo) => ({ status, ok: status >= 200 && status < 300, json: async () => corpo });
// Resposta do api/login.php do app.maestriatech para um usuário com os grupos informados
const loginOk = (gruposEmpresa, empresas = []) => resposta(200, {
    login: 'success',
    grupos: gruposEmpresa.map((g) => g.nome),
    empresas,
    grupos_empresa: gruposEmpresa,
});
const ADMIN_MAESTRIA = { nome: 'admin', empresa_id: 7 };

function respostaExpress() {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    return res;
}

const ENV = ['MAESTRIA_EMPRESA_ID', 'MAESTRIA_RESTRITO_GRUPOS', 'MAESTRIA_LOGIN_URL'];
const envAntes = {};
beforeAll(() => ENV.forEach((k) => { envAntes[k] = process.env[k]; }));
beforeEach(() => {
    process.env.MAESTRIA_EMPRESA_ID = '7';
    delete process.env.MAESTRIA_RESTRITO_GRUPOS;
    delete process.env.MAESTRIA_LOGIN_URL;
});
afterAll(() => ENV.forEach((k) => { if (envAntes[k] === undefined) delete process.env[k]; else process.env[k] = envAntes[k]; }));

describe('Acesso restrito: conferência no app.maestriatech e lista das empresas', () => {
    afterEach(() => fetch.mockReset());

    test('URL: padrão app.maestriatech.com.br/api/login.php; MAESTRIA_LOGIN_URL tem prioridade', () => {
        expect(acessoRestrito.urlLogin()).toBe('https://app.maestriatech.com.br/api/login.php');
        process.env.MAESTRIA_LOGIN_URL = 'http://localhost/maestriatech/api/login.php';
        expect(acessoRestrito.urlLogin()).toBe('http://localhost/maestriatech/api/login.php');
    });

    test('admin da MaestriaTech: envia e-mail e senha e devolve as unidades ordenadas pelo nome, só CNPJ de 14 dígitos e sem repetir', async () => {
        fetch.mockResolvedValue(loginOk([ADMIN_MAESTRIA], [
            { cnpj: '22.222.222/0001-22', nome: 'Zeta Indústria', empresa_id: 3 },
            { cnpj: '11111111000111', nome: 'alfa comércio', empresa_id: 7 },
            { cnpj: '11111111000111', nome: 'Alfa repetida', empresa_id: 7 },
            { cnpj: '33333333000133', nome: '', empresa_id: 3 },
            { cnpj: '123', nome: 'Inválida' },
        ]));
        const lista = await acessoRestrito.listarEmpresas(' suporte@maestriatech.com.br ', 'segredo');
        expect(fetch.mock.calls[0][0]).toBe('https://app.maestriatech.com.br/api/login.php');
        expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ email: 'suporte@maestriatech.com.br', password: 'segredo' });
        expect(lista).toEqual([
            { cnpj: '33333333000133', nome: '33333333000133', servidor_proprio: false },
            { cnpj: '11111111000111', nome: 'alfa comércio', servidor_proprio: false },
            { cnpj: '22222222000122', nome: 'Zeta Indústria', servidor_proprio: false },
        ]);
    });

    test('o nome do grupo não diferencia maiúsculas; MAESTRIA_RESTRITO_GRUPOS troca os grupos liberados', async () => {
        fetch.mockResolvedValue(loginOk([{ nome: 'Admin', empresa_id: 7 }]));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).resolves.toEqual([]);

        process.env.MAESTRIA_RESTRITO_GRUPOS = 'Suporte, Desenvolvedor';
        fetch.mockResolvedValue(loginOk([{ nome: 'admin', empresa_id: 7 }]));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 401 });
        fetch.mockResolvedValue(loginOk([{ nome: 'desenvolvedor', empresa_id: 7 }]));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).resolves.toEqual([]);
    });

    test('admin de outra empresa (cliente) não entra: 401 com a mensagem padrão', async () => {
        fetch.mockResolvedValue(loginOk([{ nome: 'admin', empresa_id: 3 }, { nome: 'Suporte', empresa_id: 7 }],
            [{ cnpj: '11111111000111', nome: 'Cliente' }]));
        await expect(acessoRestrito.listarEmpresas('admin@cliente.com', 'x'))
            .rejects.toMatchObject({ status: 401, message: acessoRestrito.MSG_SEM_ACESSO });
    });

    test('e-mail ou senha errados (login "failure" com HTTP 200): 401 com a mensagem padrão', async () => {
        fetch.mockResolvedValue(resposta(200, { login: 'failure' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x'))
            .rejects.toMatchObject({ status: 401, message: acessoRestrito.MSG_SEM_ACESSO });
    });

    test('sem MAESTRIA_EMPRESA_ID (ou inválido) ninguém entra e o app nem é consultado: 503', async () => {
        for (const valor of [undefined, '', 'abc', '0']) {
            if (valor === undefined) delete process.env.MAESTRIA_EMPRESA_ID; else process.env.MAESTRIA_EMPRESA_ID = valor;
            await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
        }
        expect(fetch).not.toHaveBeenCalled();
    });

    test('login.php antigo, sem grupos_empresa: 503 (não dá para separar o admin da MaestriaTech do admin de um cliente)', async () => {
        fetch.mockResolvedValue(resposta(200, { login: 'success', grupos: ['admin'], empresas: [] }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
    });

    test('campos em branco não consultam o app', async () => {
        await expect(acessoRestrito.listarEmpresas('', '')).rejects.toMatchObject({ status: 401 });
        expect(fetch).not.toHaveBeenCalled();
    });

    test('app fora do ar, erro HTTP ou resposta inesperada: 503; muitas tentativas: 429', async () => {
        fetch.mockRejectedValue(new Error('ECONNREFUSED'));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
        fetch.mockResolvedValue(resposta(500, { login: 'failure', msg: 'Erro ao conectar ao banco de dados.' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
        fetch.mockResolvedValue(resposta(200, { login: 'success' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
        fetch.mockResolvedValue(resposta(429, {}));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 429 });
    });

    test('POST /auth/restrito responde a lista ou o erro com o status da conferência', async () => {
        fetch.mockResolvedValue(loginOk([ADMIN_MAESTRIA], [{ cnpj: '11111111000111', nome: 'Alfa' }]));
        let res = respostaExpress();
        await auth.restrito({ body: { usuario: 'a@b.com', senha: 'x' } }, res);
        expect(res.json).toHaveBeenCalledWith({ auth: true, empresas: [{ cnpj: '11111111000111', nome: 'Alfa', servidor_proprio: false }] });

        fetch.mockResolvedValue(loginOk([{ nome: 'admin', empresa_id: 3 }]));
        res = respostaExpress();
        await auth.restrito({ body: { usuario: 'a@b.com', senha: 'x' } }, res);
        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.json.mock.calls[0][0]).toMatchObject({ auth: false, mensagem: acessoRestrito.MSG_SEM_ACESSO });
    });
});

describe('Acesso restrito com CNPJ (POST /auth, modo admin): a mesma conferência do grupo admin da MaestriaTech', () => {
    const empresa = { cnpj: '11111111000111', prefixo: 'teste', ip: '127.0.0.1' };
    const secretAntes = process.env.SECRET;
    const buscarColaborador = Colaborador.findOne;

    beforeEach(() => {
        process.env.SECRET = 'segredo-de-teste';
        buscarColaborador.mockResolvedValue({
            codigo: 1, pag_inicial: 0,
            dataValues: { codigo: 1, nome: 'Administrador', supervisor: 'N', senha: 'hash' },
        });
    });
    afterEach(() => {
        fetch.mockReset();
        buscarColaborador.mockReset();
        process.env.SECRET = secretAntes;
    });

    test('consulta o login.php do app.maestriatech e recusa quem não é admin da MaestriaTech, sem tocar no banco', async () => {
        fetch.mockResolvedValue(loginOk([{ nome: 'admin', empresa_id: 3 }]));
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'admin@cliente.com', senha: 'x' } }, res);
        expect(fetch.mock.calls[0][0]).toMatch(/app\.maestriatech\.com\.br\/api\/login\.php$/);
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json.mock.calls[0][0]).toMatchObject({ auth: false, mensagem: expect.stringContaining('sem permissão') });
        expect(buscarColaborador).not.toHaveBeenCalled();
    });

    test('app fora do ar: 503 com a mensagem, sem entrar', async () => {
        fetch.mockRejectedValue(new Error('ECONNREFUSED'));
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@maestriatech.com.br', senha: 'x' } }, res);
        expect(res.status).toHaveBeenCalledWith(503);
        expect(res.json.mock.calls[0][0]).toMatchObject({ auth: false });
        expect(buscarColaborador).not.toHaveBeenCalled();
    });

    test('admin da MaestriaTech entra como o colaborador 1, restrito e supervisor', async () => {
        fetch.mockResolvedValue(loginOk([ADMIN_MAESTRIA]));
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@maestriatech.com.br', senha: 'certa' } }, res);
        expect(buscarColaborador).toHaveBeenCalledWith({ where: { codigo: 1 } });
        const corpo = res.json.mock.calls[0][0];
        expect(corpo).toMatchObject({ auth: true, usuario: { codigo: 1, supervisor: 'S', restrito: true }, empresa: { cnpj: empresa.cnpj } });
        expect(typeof corpo.token).toBe('string');
    });
});
