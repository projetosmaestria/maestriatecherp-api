jest.mock('node-fetch', () => jest.fn());
// O model real é um proxy que exige a empresa da requisição (databases/fachada.js)
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
const fetch = require('node-fetch');
const Colaborador = require('../../models/vendas/colaborador');
const acessoRestrito = require('../../services/geral/acesso_restrito');
const auth = require('../../controllers/auth');

const respostaXkey = (status, corpo) => ({ status, ok: status >= 200 && status < 300, json: async () => corpo });

function respostaExpress() {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    return res;
}

describe('Acesso restrito: lista das empresas', () => {
    const urlAntes = process.env.XKEY_EMPRESA_URL;
    afterEach(() => {
        fetch.mockReset();
        process.env.XKEY_EMPRESA_URL = urlAntes;
        delete process.env.XKEY_EMPRESAS_URL;
    });

    test('URL: troca o /banco do XKEY_EMPRESA_URL por /empresas; XKEY_EMPRESAS_URL tem prioridade', () => {
        process.env.XKEY_EMPRESA_URL = 'https://app.xkeysti.com.br/v2/saxweb_app/banco';
        expect(acessoRestrito.urlEmpresas()).toBe('https://app.xkeysti.com.br/v2/saxweb_app/empresas');
        process.env.XKEY_EMPRESAS_URL = 'http://localhost/saxwebv2/saxweb_app/empresas';
        expect(acessoRestrito.urlEmpresas()).toBe('http://localhost/saxwebv2/saxweb_app/empresas');
    });

    test('envia e-mail e senha à Xkey e devolve as empresas ordenadas pelo nome, só com CNPJ de 14 dígitos', async () => {
        fetch.mockResolvedValue(respostaXkey(200, {
            login: 'success',
            empresas: [
                { cnpj: '22.222.222/0001-22', unidade: 'Zeta Indústria', servidor_proprio: true },
                { cnpj: '11111111000111', unidade: 'alfa comércio', servidor_proprio: false },
                { cnpj: '123', unidade: 'Inválida' },
            ],
        }));
        const lista = await acessoRestrito.listarEmpresas(' suporte@xkeysti.com.br ', 'segredo');
        expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ email: 'suporte@xkeysti.com.br', password: 'segredo' });
        expect(lista).toEqual([
            { cnpj: '11111111000111', nome: 'alfa comércio', servidor_proprio: false },
            { cnpj: '22222222000122', nome: 'Zeta Indústria', servidor_proprio: true },
        ]);
    });

    test('e-mail ou senha errados, ou usuário fora dos grupos liberados: 401 sem lista, com a mensagem da Xkey', async () => {
        fetch.mockResolvedValue(respostaXkey(401, { erro: true, login: 'failure' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 401, message: acessoRestrito.MSG_SEM_ACESSO });
        fetch.mockResolvedValue(respostaXkey(401, { erro: true, login: 'failure', msg: 'Mensagem da Xkey.' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 401, message: 'Mensagem da Xkey.' });
    });

    test('bloqueado por senha errada: 429 com o aviso da Xkey (quanto falta e quem libera)', async () => {
        fetch.mockResolvedValue(respostaXkey(429, { erro: true, msg: 'Bloqueado por mais 60 minuto(s).' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 429, message: 'Bloqueado por mais 60 minuto(s).' });
        fetch.mockResolvedValue(respostaXkey(429, { erro: true }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 429, message: expect.stringContaining('Muitas tentativas') });
    });

    test('campos em branco não consultam a Xkey', async () => {
        await expect(acessoRestrito.listarEmpresas('', '')).rejects.toMatchObject({ status: 401 });
        expect(fetch).not.toHaveBeenCalled();
    });

    test('Xkey fora do ar ou com resposta inesperada: 503', async () => {
        fetch.mockRejectedValue(new Error('ECONNREFUSED'));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
        fetch.mockResolvedValue(respostaXkey(200, { login: 'success' }));
        await expect(acessoRestrito.listarEmpresas('a@b.com', 'x')).rejects.toMatchObject({ status: 503 });
    });

    test('POST /auth/restrito responde a lista ou o erro com o status da Xkey', async () => {
        fetch.mockResolvedValue(respostaXkey(200, { login: 'success', empresas: [{ cnpj: '11111111000111', unidade: 'Alfa' }] }));
        let res = respostaExpress();
        await auth.restrito({ body: { usuario: 'a@b.com', senha: 'x' } }, res);
        expect(res.json).toHaveBeenCalledWith({ auth: true, empresas: [{ cnpj: '11111111000111', nome: 'Alfa', servidor_proprio: false }] });

        fetch.mockResolvedValue(respostaXkey(429, { erro: true }));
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

    test('consulta o saxweb_app/empresas (não o login.php) e recusa quem a Xkey recusa, sem tocar no banco', async () => {
        fetch.mockResolvedValue(respostaXkey(401, { erro: true, login: 'failure', msg: 'E-mail ou senha inválidos, ou usuário sem permissão para o acesso restrito.' }));
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'cliente@empresa.com', senha: 'x' } }, res);
        expect(fetch.mock.calls[0][0]).toMatch(/\/saxweb_app\/empresas$/);
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json.mock.calls[0][0]).toMatchObject({ auth: false, mensagem: expect.stringContaining('sem permissão') });
        expect(buscarColaborador).not.toHaveBeenCalled();
    });

    test('Xkey fora do ar: 503 com a mensagem, sem entrar', async () => {
        fetch.mockRejectedValue(new Error('ECONNREFUSED'));
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@xkeysti.com.br', senha: 'x' } }, res);
        expect(res.status).toHaveBeenCalledWith(503);
        expect(res.json.mock.calls[0][0]).toMatchObject({ auth: false });
        expect(buscarColaborador).not.toHaveBeenCalled();
    });

    test('usuário dos grupos liberados entra como o colaborador 1, restrito e supervisor', async () => {
        fetch.mockResolvedValue(respostaXkey(200, { login: 'success', empresas: [] }));
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@xkeysti.com.br', senha: 'certa' } }, res);
        expect(buscarColaborador).toHaveBeenCalledWith({ where: { codigo: 1 } });
        const corpo = res.json.mock.calls[0][0];
        expect(corpo).toMatchObject({ auth: true, usuario: { codigo: 1, supervisor: 'S', restrito: true }, empresa: { cnpj: empresa.cnpj } });
        expect(typeof corpo.token).toBe('string');
    });

    test('sem colaborador 1, busca apelido com XKEY (ex.: XKEYSTI) e entra como restrito e supervisor', async () => {
        fetch.mockResolvedValue(respostaXkey(200, { login: 'success', empresas: [] }));
        buscarColaborador
            .mockResolvedValueOnce(null) // codigo = 1 não existe
            .mockResolvedValueOnce({
                codigo: 12, pag_inicial: 0,
                dataValues: { codigo: 12, nome: 'XKEY SOLUÇÕES', apelido: 'XKEYSTI', supervisor: 'N', senha: 'hash' },
            });
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@xkeysti.com.br', senha: 'certa' } }, res);
        expect(buscarColaborador).toHaveBeenCalledTimes(2);
        expect(buscarColaborador.mock.calls[0][0]).toEqual({ where: { codigo: 1 } });
        expect(buscarColaborador.mock.calls[1][0]).toMatchObject({ order: [['ativo', 'DESC'], ['codigo', 'ASC']] });
        const corpo = res.json.mock.calls[0][0];
        expect(corpo).toMatchObject({ auth: true, usuario: { codigo: 12, apelido: 'XKEYSTI', supervisor: 'S', restrito: true } });
    });

    test('sem colaborador 1 e sem XKEY, cai no primeiro supervisor ativo', async () => {
        fetch.mockResolvedValue(respostaXkey(200, { login: 'success', empresas: [] }));
        buscarColaborador
            .mockResolvedValueOnce(null) // codigo = 1
            .mockResolvedValueOnce(null) // apelido LIKE '%XKEY%'
            .mockResolvedValueOnce(null) // nome LIKE '%XKEY%'
            .mockResolvedValueOnce({
                codigo: 2, pag_inicial: 0,
                dataValues: { codigo: 2, nome: 'SEBASTIÃO', apelido: 'SEBASTIÃO', supervisor: 'S', senha: 'hash' },
            });
        const res = respostaExpress();
        await auth.auth({ empresa, body: { modo: 'admin', usuario: 'suporte@xkeysti.com.br', senha: 'certa' } }, res);
        expect(buscarColaborador).toHaveBeenCalledTimes(4);
        const corpo = res.json.mock.calls[0][0];
        expect(corpo).toMatchObject({ auth: true, usuario: { codigo: 2, supervisor: 'S', restrito: true } });
    });
});
