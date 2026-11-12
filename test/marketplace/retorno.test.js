const crypto = require('crypto');
const estado = require('../../services/marketplace/mercado_livre/estado');
const controller = require('../../controllers/financeiro/conciliacao_marketplace');

// Retorno do OAuth: só os caminhos que não chegam ao banco (encaminhar, state inválido, autorização recusada)
const CHAVE = crypto.randomBytes(32).toString('base64');
const ORIGINAL = { ...process.env };

function resposta() {
    const r = { statusCode: 200, corpo: '', destino: null };
    r.status = (s) => { r.statusCode = s; return r; };
    r.type = () => r;
    r.send = (c) => { r.corpo = c; return r; };
    r.redirect = (s, u) => { r.statusCode = s; r.destino = u; return r; };
    r.json = (j) => { r.corpo = j; return r; };
    return r;
}

beforeEach(() => {
    process.env.MARKETPLACE_CHAVE_CRIPTOGRAFIA = CHAVE;
    process.env.MARKETPLACE_INSTALACAO = 'central';
    process.env.MARKETPLACE_INSTALACOES = 'cliente1=https://api.cliente1.exemplo.com.br/conciliacao_marketplace/mercado_livre/retorno';
});
afterAll(() => { process.env = ORIGINAL; });

const state = (instalacao, retorno = '') => estado.criar({ cnpj: '00000000000191', empresaId: 1, usuarioId: 7, instalacao, retorno });

test('retorno de outra instalação cadastrada é encaminhado com code e state', async () => {
    const s = state('cliente1');
    const res = resposta();
    await controller.retornoMercadoLivre({ query: { code: 'TG-1', state: s } }, res);
    expect(res.statusCode).toBe(302);
    const u = new URL(res.destino);
    expect(u.origin).toBe('https://api.cliente1.exemplo.com.br');
    expect(u.searchParams.get('code')).toBe('TG-1');
    expect(u.searchParams.get('state')).toBe(s);
});

test('instalação não cadastrada não é encaminhada (sem redirecionamento aberto)', async () => {
    const res = resposta();
    await controller.retornoMercadoLivre({ query: { code: 'TG-1', state: state('desconhecida') } }, res);
    expect(res.statusCode).toBe(400);
    expect(res.destino).toBeNull();
    expect(res.corpo).toMatch(/não está cadastrada/);
});

test('state inválido mostra a página de erro', async () => {
    const res = resposta();
    await controller.retornoMercadoLivre({ query: { code: 'TG-1', state: 'xx.yy' } }, res);
    expect(res.statusCode).toBe(400);
    expect(res.corpo).toMatch(/Não foi possível conectar/);
});

test('autorização recusada volta para a tela com o aviso', async () => {
    const res = resposta();
    await controller.retornoMercadoLivre({ query: { error: 'access_denied', state: state('central', 'https://saxweb.exemplo.com.br/financial/x') } }, res);
    expect(res.statusCode).toBe(302);
    const u = new URL(res.destino);
    expect(u.searchParams.get('marketplace_conexao')).toBe('erro');
    expect(u.searchParams.get('mensagem')).toMatch(/recusada/);
});
