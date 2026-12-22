jest.mock('node-fetch', () => jest.fn());
// O model real é um proxy que exige a empresa da requisição (databases/fachada.js)
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
const fetch = require('node-fetch');
const Colaborador = require('../../models/vendas/colaborador');
const acessoRestrito = require('../../services/geral/acesso_restrito');
const auth = require('../../controllers/auth');

const resposta = (status, corpo) => ({ status, ok: status >= 200 && status < 300, json: async () => corpo });

function respostaExpress() {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    return res;
}

describe('Acesso restrito: lista das empresas (app.maestriatech.com.br/maestriaerp_app/empresas)', () => {
    const envAntes = {
        XKEY_EMPRESA_URL: process.env.XKEY_EMPRESA_URL,
        XKEY_EMPRESAS_URL: process.env.XKEY_EMPRESAS_URL,
        MAESTRIA_EMPRESA_URL: process.env.MAESTRIA_EMPRESA_URL,
        MAESTRIA_EMPRESAS_URL: process.env.MAESTRIA_EMPRESAS_URL,
    };
    afterEach(() => {
        fetch.mockReset();
        for (const [k, v] of Object.entries(envAntes)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    });

    test('URL: padrão app.maestriatech.com.br/maestriaerp_app/empresas; ignora xkeysti.com.br; MAESTRIA_EMPRESAS_URL tem prioridade', () => {
        delete process.env.MAESTRIA_EMPRESA_URL;
        delete process.env.MAESTRIA_EMPRESAS_URL;
        delete process.env.XKEY_EMPRESAS_URL;
        process.env.XKEY_EMPRESA_URL = 'https://app.xkeysti.com.br/v2/saxweb_app/banco';
        expect(acessoRestrito.urlEmpresas()).toBe('https://app.maestriatech.com.br/maestriaerp_app/empresas');
        process.env.XKEY_EMPRESA_URL = 'https://app.maestriatech.com.br/maestriaerp_app/banco';
        expect(acessoRestrito.urlEmpresas()).toBe('https://app.maestriatech.com.br/maestriaerp_app/empresas');
        process.env.MAESTRIA_EMPRESAS_URL = 'http://localhost/maestriatech/maestriaerp_app/empresas';
        expect(acessoRestrito.urlEmpresas()).toBe('http://localhost/maestriatech/maestriaerp_app/empresas');
    });

    test('envia e-mail e senha à MaestriaTech e devolve as empresas ordenadas pelo nome, só com CNPJ de 14 dígitos', async () => {
        fetch.mockResolvedValue(resposta(200, {
            login: 'success',
            empresas: [
                { cnpj: '22.222.222/0001-22', unidade: 'Zeta Indústria', servidor_proprio: true },
                { cnpj: '11111111000111', unidade: 'alfa comércio', servidor_proprio: false },
                { cnpj: '123', unidade: 'Inválida' },
            ],
        }));
        const lista = await acessoRestrito.listarEmpresas(' suporte@maestriatech.com.br ', 'segredo');
        expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ email: 'suporte@maestriatech.com.br', password: 'segredo' });
        expect(lista).toEqual([
            { cnpj: '11111111000111', nome: 'alfa comércio', servidor_proprio: false },
            { cnpj: '22222222000122', nome: 'Zeta Indústria', servidor_proprio: true },
        ]);
    });

    test('e-mail ou senha errados, ou usuário fora dos grupos liberados: 401 sem lista, com a mensagem do servidor', async () => {
        fetch.mockResolvedValue(resposta(401, { erro: true, login: 'failure' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 401, message: acessoRestrito.MSG_SEM_ACESSO });
        fetch.mockResolvedValue(resposta(401, { erro: true, login: 'failure', msg: 'Mensagem do servidor.' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 401, message: 'Mensagem do servidor.' });
    });

    test('bloqueado por senha errada: 429 com o aviso da MaestriaTech (quanto falta e quem libera)', async () => {
        fetch.mockResolvedValue(respostaXkey(429, { erro: true, msg: 'Bloqueado por mais 60 minuto(s).' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 429, message: 'Bloqueado por mais 60 minuto(s).' });
        fetch.mockResolvedValue(respostaXkey(429, { erro: true }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 429, message: expect.stringContaining('Muitas tentativas') });
    });

    test('campos em branco não consultam a MaestriaTech', async () => {
        await expect(acessoRestrito.listarEmpresas('', '')).rejects.toMatchObject({ status: 401 });
        expect(fetch).not.toHaveBeenCalled();
    });

    test('MaestriaTech fora do ar ou com resposta inesperada: 503', async () => {
        fetch.mockRejectedValue(new Error('ECONNREFUSED'));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
        fetch.mockResolvedValue(resposta(200, { login: 'success' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
    });

    test('POST /auth/restrito responde a lista ou o erro com o status da MaestriaTech', async () => {
        fetch.mockResolvedValue(resposta(200, { login: 'success', empresas: [{ cnpj: '11111111000111', unidade: 'Alfa' }] }));
        let res = respostaExpress();
        await auth.restrito({ body: { usuario: 'a@b.com', senha: 'x' } }, res);
        expect(res.json).toHaveBeenCalledWith({ auth: true, empresas: [{ cnpj: '11111111000111', nome: 'Alfa', servidor_proprio: false }] });

        fetch.mockResolvedValue(resposta(429, { erro: true }));
        res = respostaExpress();
        await auth.restrito({ body: { usuario: 'a@b.com', senha: 'x' } }, res);
        expect(res.status).toHaveBeenCalledWith(429);
        expect(res.json.mock.calls[0][0]).toMatchObject({ auth: false });
    });
});

describe('Acesso restrito com CNPJ (POST /auth, modo admin): a mesma conferência dos grupos', () => {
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

    test('consulta o maestriaerp_app/empresas no app.maestriatech e recusa quem não tem permissão, sem tocar no banco', async () => {
        fetch.mockResolvedValue(resposta(401, { erro: true, login: 'failure', msg: 'E-mail ou senha inválidos, ou usuário sem permissão para o acesso restrito.' }));
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'cliente@empresa.com', senha: 'x' } }, res);
        expect(fetch.mock.calls[0][0]).toMatch(/app\.maestriatech\.com\.br\/maestriaerp_app\/empresas$/);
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

    test('usuário dos grupos liberados entra como o colaborador 1, restrito e supervisor', async () => {
        fetch.mockResolvedValue(resposta(200, { login: 'success', empresas: [] }));
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@maestriatech.com.br', senha: 'certa' } }, res);
        expect(buscarColaborador).toHaveBeenCalledWith({ where: { codigo: 1 } });
        const corpo = res.json.mock.calls[0][0];
        expect(corpo).toMatchObject({ auth: true, usuario: { codigo: 1, supervisor: 'S', restrito: true }, empresa: { cnpj: empresa.cnpj } });
        expect(typeof corpo.token).toBe('string');
    });

    test('sem colaborador 1, busca apelido com MaestriaTech (ex.: XKEYSTI) e entra como restrito e supervisor', async () => {
        fetch.mockResolvedValue(resposta(200, { login: 'success', empresas: [] }));
        buscarColaborador
            .mockResolvedValueOnce(null) // codigo = 1 não existe
            .mockResolvedValueOnce({
                codigo: 12, pag_inicial: 0,
                dataValues: { codigo: 12, nome: 'MaestriaTech SOLUÇÕES', apelido: 'XKEYSTI', supervisor: 'N', senha: 'hash' },
            });
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@maestriatech.com.br', senha: 'certa' } }, res);
        expect(buscarColaborador).toHaveBeenCalledTimes(2);
        expect(buscarColaborador.mock.calls[0][0]).toEqual({ where: { codigo: 1 } });
        expect(buscarColaborador.mock.calls[1][0]).toMatchObject({ order: [['ativo', 'DESC'], ['codigo', 'ASC']] });
        const corpo = res.json.mock.calls[0][0];
        expect(corpo).toMatchObject({ auth: true, usuario: { codigo: 12, apelido: 'XKEYSTI', supervisor: 'S', restrito: true } });
    });

    test('sem colaborador 1 e sem MaestriaTech, cai no primeiro supervisor ativo', async () => {
        fetch.mockResolvedValue(resposta(200, { login: 'success', empresas: [] }));
        buscarColaborador
            .mockResolvedValueOnce(null) // codigo = 1
            .mockResolvedValueOnce(null) // apelido LIKE '%XKEY%'
            .mockResolvedValueOnce(null) // nome LIKE '%XKEY%'
            .mockResolvedValueOnce({
                codigo: 2, pag_inicial: 0,
                dataValues: { codigo: 2, nome: 'SEBASTIÃO', apelido: 'SEBASTIÃO', supervisor: 'S', senha: 'hash' },
            });
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@maestriatech.com.br', senha: 'certa' } }, res);
        expect(buscarColaborador).toHaveBeenCalledTimes(4);
        const corpo = res.json.mock.calls[0][0];
        expect(corpo).toMatchObject({ auth: true, usuario: { codigo: 2, supervisor: 'S', restrito: true } });
    });
});
