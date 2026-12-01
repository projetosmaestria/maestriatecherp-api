const crypto = require('crypto');
const http = require('../../services/marketplace/mercado_livre/http');
const estado = require('../../services/marketplace/mercado_livre/estado');
const oauth = require('../../services/marketplace/mercado_livre/oauth');
const config = require('../../services/marketplace/mercado_livre/config');
const cripto = require('../../services/marketplace/mercado_livre/cripto');
const contas = require('../../services/marketplace/mercado_livre/contas');

// Configuração fictícia (nenhum client id, segredo ou token real); nenhuma chamada sai para a rede
const env = {
    MERCADO_LIVRE_CLIENT_ID: '1234567890',
    MERCADO_LIVRE_CLIENT_SECRET: 'segredo-ficticio',
    MERCADO_LIVRE_REDIRECT_URI: 'https://api.exemplo.com.br/conciliacao_marketplace/mercado_livre/retorno',
    MARKETPLACE_CHAVE_CRIPTOGRAFIA: crypto.randomBytes(32).toString('base64'),
    MARKETPLACE_INSTALACAO: 'central',
};
const AGORA = Date.parse('2026-11-11T15:00:00Z');
const DADOS = { cnpj: '00000000000191', empresaId: 2, usuarioId: 7, apelido: 'Loja principal', retorno: 'https://saxweb.exemplo.com.br/financial/x' };

let chamadas;
function transporteFalso(respostas) {
    chamadas = [];
    http.usarTransporte(async (req) => {
        chamadas.push(req);
        const r = respostas.shift();
        if (!r) throw new Error('chamada inesperada');
        return { status: r.status, headers: r.headers || {}, corpo: Buffer.from(typeof r.corpo === 'string' ? r.corpo : JSON.stringify(r.corpo)) };
    });
}

beforeAll(() => http.usarEspera(async () => {}));
afterEach(() => http.restaurarTransporte());
afterAll(() => http.restaurarEspera());

describe('state assinado', () => {
    test('leva empresa, usuário e instalação e confere a assinatura', () => {
        const s = estado.criar({ ...DADOS, instalacao: 'central' }, { agora: AGORA, env });
        const d = estado.conferir(s, { agora: AGORA + 60000, env });
        expect(d).toMatchObject({ cnpj: '00000000000191', empresaId: 2, usuarioId: 7, instalacao: 'central', apelido: 'Loja principal', retorno: DADOS.retorno });
        expect(estado.lerSemConferir(s).i).toBe('central');
    });

    test('recusa adulterado, de outra chave e vencido', () => {
        const s = estado.criar({ ...DADOS, instalacao: 'central' }, { agora: AGORA, env });
        const [dados, assinatura] = s.split('.');
        const outro = Buffer.from(JSON.stringify({ ...estado.lerSemConferir(s), e: 99 })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        expect(() => estado.conferir(`${outro}.${assinatura}`, { agora: AGORA, env })).toThrow(/não foi emitido/);
        expect(() => estado.conferir(`${dados}.${assinatura}`, { agora: AGORA, env: { ...env, MARKETPLACE_CHAVE_CRIPTOGRAFIA: crypto.randomBytes(32).toString('hex') } })).toThrow(/não foi emitido/);
        expect(() => estado.conferir(s, { agora: AGORA + (estado.VALIDADE_S + 1) * 1000, env })).toThrow(/demorou demais/);
        expect(() => estado.conferir('lixo', { agora: AGORA, env })).toThrow();
    });

    test('PKCE: verificador derivado do state e desafio S256', () => {
        const d = estado.conferir(estado.criar({ ...DADOS, instalacao: 'central' }, { agora: AGORA, env }), { agora: AGORA, env });
        const v = estado.verificadorPkce(d.nonce, env);
        expect(v).toMatch(/^[\w-]{43}$/);
        expect(estado.desafioPkce(v)).toBe(crypto.createHash('sha256').update(v).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    });
});

describe('URL de autorização', () => {
    test('monta a URL do Mercado Livre com client id, retorno fixo, state e PKCE', () => {
        const { url, state } = oauth.urlAutorizacao(DADOS, { agora: AGORA, env });
        const u = new URL(url);
        expect(`${u.origin}${u.pathname}`).toBe('https://auth.mercadolivre.com.br/authorization');
        expect(Object.fromEntries(u.searchParams)).toMatchObject({
            response_type: 'code', client_id: '1234567890', redirect_uri: env.MERCADO_LIVRE_REDIRECT_URI, state, code_challenge_method: 'S256',
        });
        const d = estado.conferir(state, { agora: AGORA, env });
        expect(u.searchParams.get('code_challenge')).toBe(estado.desafioPkce(estado.verificadorPkce(d.nonce, env)));
        expect(url).not.toContain('segredo-ficticio');
    });

    test('sem configuração no servidor responde 503 com o que falta', () => {
        expect(() => oauth.urlAutorizacao(DADOS, { env: {} })).toThrow(expect.objectContaining({ status: 503 }));
        expect(config.pendencias({ ...env, MERCADO_LIVRE_REDIRECT_URI: 'http://api.exemplo.com.br/x' })).toEqual(['MERCADO_LIVRE_REDIRECT_URI (precisa ser HTTPS)']);
    });

    test('instalações para encaminhar o retorno: só https (ou localhost)', () => {
        expect(config.lerInstalacoes('a=https://a.com/r; b=http://b.com/r; c=http://localhost:3010/r ; ruim')).toEqual({ a: 'https://a.com/r', c: 'http://localhost:3010/r' });
    });
});

describe('troca do código e renovação', () => {
    test('troca o código com o code_verifier e normaliza o token', async () => {
        transporteFalso([{ status: 200, corpo: { access_token: 'APP_USR-acesso', refresh_token: 'TG-renova', expires_in: 21600, scope: 'offline_access read', user_id: 555 } }]);
        const { state } = oauth.urlAutorizacao(DADOS, { agora: AGORA, env });
        const d = estado.conferir(state, { agora: AGORA, env });
        const token = await oauth.trocarCodigo('TG-codigo', d, { agora: AGORA, env });
        expect(token).toEqual({ acesso: 'APP_USR-acesso', renovacao: 'TG-renova', expiraEm: new Date(AGORA + 21600 * 1000), escopos: 'offline_access read', usuarioExternoId: '555' });
        const corpo = new URLSearchParams(chamadas[0].corpo);
        expect(chamadas[0].url).toBe('https://api.mercadolibre.com/oauth/token');
        expect(Object.fromEntries(corpo)).toMatchObject({ grant_type: 'authorization_code', code: 'TG-codigo', redirect_uri: env.MERCADO_LIVRE_REDIRECT_URI, code_verifier: estado.verificadorPkce(d.nonce, env) });
    });

    test('invalid_grant pede nova autorização e não repete o refresh (uso único)', async () => {
        transporteFalso([{ status: 400, corpo: { error: 'invalid_grant', message: 'invalid refresh token' } }]);
        await expect(oauth.renovar('TG-velho', { agora: AGORA, env })).rejects.toMatchObject({ reautorizar: true, status: 409 });
        expect(chamadas).toHaveLength(1);
    });

    test('precisaRenovar: vencido ou a menos de 10 minutos', () => {
        expect(oauth.precisaRenovar(new Date(AGORA + 11 * 60000), AGORA)).toBe(false);
        expect(oauth.precisaRenovar(new Date(AGORA + 9 * 60000), AGORA)).toBe(true);
        expect(oauth.precisaRenovar(null, AGORA)).toBe(true);
    });

    const linha = (expiraLocal, extra = {}) => {
        const ctx = contas.contexto('MERCADO_LIVRE', '555');
        return {
            PLATAFORMA: 'MERCADO_LIVRE', USUARIO_EXTERNO_ID: '555', SITUACAO: 'A', TOKEN_EXPIRA_EM: expiraLocal,
            ACCESS_TOKEN: cripto.cifrar('acesso-atual', ctx, env), REFRESH_TOKEN: cripto.cifrar('renova-1', ctx, env), ...extra,
        };
    };

    test('acesso ainda válido: usa sem renovar', async () => {
        const renovar = jest.fn();
        // 15:00Z = 12:00 em Brasília; vence às 13:00 (Brasília)
        const r = await contas.renovarSeNecessario(linha('2026-11-11 13:00:00'), { agora: AGORA, renovar, env });
        expect(r).toEqual({ acesso: 'acesso-atual', gravar: null });
        expect(renovar).not.toHaveBeenCalled();
    });

    test('perto de vencer: renova com o refresh gravado e devolve o novo para gravar criptografado', async () => {
        const renovar = jest.fn(async () => ({ acesso: 'acesso-novo', renovacao: 'renova-2', expiraEm: new Date(AGORA + 6 * 3600 * 1000), escopos: 'offline_access' }));
        const r = await contas.renovarSeNecessario(linha('2026-11-11 12:05:00'), { agora: AGORA, renovar, env });
        expect(renovar).toHaveBeenCalledWith('renova-1', expect.anything());
        expect(r.acesso).toBe('acesso-novo');
        const ctx = contas.contexto('MERCADO_LIVRE', '555');
        expect(cripto.decifrar(r.gravar.REFRESH_TOKEN, ctx, env)).toBe('renova-2');
        expect(cripto.decifrar(r.gravar.ACCESS_TOKEN, ctx, env)).toBe('acesso-novo');
        expect(r.gravar).toMatchObject({ TOKEN_EXPIRA_EM: '2026-11-11 18:00:00', SITUACAO: 'A', ULTIMO_ERRO: '' });
    });

    test('renovação recusada marca para autorizar de novo; conta desconectada não renova', async () => {
        const renovar = jest.fn(async () => { throw new oauth.ErroOAuth('expirou', { status: 409, reautorizar: true }); });
        await expect(contas.renovarSeNecessario(linha('2026-11-11 11:00:00'), { agora: AGORA, renovar, env })).rejects.toMatchObject({ reautorizar: true });
        await expect(contas.renovarSeNecessario(linha('2026-11-11 13:00:00', { SITUACAO: 'D' }), { agora: AGORA, renovar, env })).rejects.toMatchObject({ status: 409 });
        await expect(contas.renovarSeNecessario(linha('2026-11-11 13:00:00'), { agora: AGORA, renovar, env: { ...env, MARKETPLACE_CHAVE_CRIPTOGRAFIA: crypto.randomBytes(32).toString('base64') } }))
            .rejects.toMatchObject({ reautorizar: true });
    });

    test('renovação de ponta a ponta pelo transporte falso', async () => {
        transporteFalso([{ status: 200, corpo: { access_token: 'acesso-3', refresh_token: 'renova-3', expires_in: 21600 } }]);
        const r = await contas.renovarSeNecessario(linha('2026-11-11 11:00:00'), { agora: AGORA, env });
        expect(r.acesso).toBe('acesso-3');
        expect(Object.fromEntries(new URLSearchParams(chamadas[0].corpo))).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'renova-1', client_id: '1234567890' });
    });
});

describe('cliente HTTP', () => {
    test('429 e 500: tenta de novo; o token vai só no header', async () => {
        transporteFalso([{ status: 429, headers: { 'retry-after': '1' }, corpo: {} }, { status: 500, corpo: {} }, { status: 200, corpo: { ok: 1 } }]);
        const r = await http.requisitar({ url: 'https://api.mercadopago.com/v1/account/release_report/list', token: 'tok-ficticio' });
        expect(r.dados).toEqual({ ok: 1 });
        expect(chamadas).toHaveLength(3);
        expect(chamadas[0].headers.Authorization).toBe('Bearer tok-ficticio');
        expect(chamadas[0].url).not.toContain('tok-ficticio');
    });

    test('erro sem o token na mensagem', async () => {
        transporteFalso([{ status: 403, corpo: { message: 'PA_UNAUTHORIZED_RESULT_FROM_POLICIES' } }]);
        const erro = await http.requisitar({ url: 'https://api.mercadolibre.com/x', token: 'tok-ficticio' }).catch((e) => e);
        expect(erro).toBeInstanceOf(http.ErroMarketplace);
        expect(erro.status).toBe(403);
        expect(erro.message).toMatch(/PA_UNAUTHORIZED/);
        expect(erro.message).not.toContain('tok-ficticio');
    });
});
