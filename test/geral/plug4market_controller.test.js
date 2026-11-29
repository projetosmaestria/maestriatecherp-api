/*
 * Xkey Marketplace — rotas de configuração (controllers/integracao/plug4market.js), sem banco e sem rede:
 *   GET/PUT /integracao/plug4market/empresa/:id   403 (1014.01/1014.03) com o caminho, 404 filial não liberada, 422 com a
 *                                                 lista, senha cifrada e nunca devolvida, auditoria sem a senha,
 *                                                 só as colunas que existem, ativação na Loja, volta ao desktop leva o token
 *   POST    /integracao/plug4market/testar        403 (1014.06), 404, 422 de URL
 *   canais (489)                                  403, 422 repetido, 409 em uso
 * Rodar: npx jest test/geral/plug4market_controller.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, repl) => {
    executadas.push({ sql, repl });
    const r = regras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => fn('TX')),
    query: jest.fn(async (sql, o = {}) => responder(sql, o.replacements || {})),
}));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async ({ where }) => (where.codigo <= 2 ? { codigo: where.codigo } : null)) }));
jest.mock('../../utils/helper.util', () => ({
    ...jest.requireActual('../../utils/helper.util'),
    verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../controllers/parametro/integracoes', () => ({ registrarAtivacao: jest.fn(async () => true) }));
jest.mock('../../services/integracao/plug4market/log', () => ({ registrar: jest.fn() }));

process.env.PLUG4MARKET_CHAVE_CRIPTOGRAFIA = 'e'.repeat(64);
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const integracoes = require('../../controllers/parametro/integracoes');
const configuracao = require('../../services/integracao/plug4market/configuracao');
const p4m = require('../../controllers/integracao/plug4market');

function pedir(fn, req) {
    return new Promise((ok) => {
        const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
        Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
    });
}
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const COLUNAS = ['ID', 'EMPRESA_ID', 'ATIVO', 'TOKEN', 'REFRESH_TOKEN', 'VALIDADE_TOKEN', 'URL', 'SKU_PRODUTO', 'CAMPO_DESCRICAO_PRODUTO', 'SINCRONIZAR_ESTOQUE',
    'FORMULA_ESTOQUE', 'SINCRONIZAR_PEDIDOS_ORCAMENTOS', 'MODALIDADE_FRETE_PEDIDO', 'ENDERECO_PEDIDO', 'FATOR_PESO_PRODUTO', 'SELLER_ID_MERCADO_LIVRE',
    'DATA_INTEGRACAO_CANCELADOS', 'USUARIO', 'SENHA', 'PROCESSADO_POR', 'CREDENCIAIS_WEB', 'TOKEN_WEB', 'VALIDADE_TOKEN_WEB', 'FOTOS_ORIGEM', 'DATA_ALTERACAO_WEB',
    ...Object.values(configuracao.FLAGS).map(([c]) => c), ...Object.values(configuracao.CODIGOS)].filter((c) => c !== 'CALCULAR_IPI_PEDIDO'); // coluna ausente nesta "base"

let linha = null;
let existentes = {};
let canalEmUso = 0;
beforeEach(() => {
    jest.clearAllMocks();
    configuracao.esquecerColunas();
    regras.length = 0;
    executadas.length = 0;
    linha = null;
    canalEmUso = 0;
    existentes = { tip_rece: [5], setores: [3], cad_vend: [9], tab_precos: [1], canais_vendas_plug4market: [21], transacoes: ['1:50'], series: [8] };
    helper.verificarPermissao.mockImplementation(async () => true);
    regras.push(
        [/information_schema\.COLUMNS/, COLUNAS.map((c) => ({ c }))],
        [/FROM teste_principal\.integracao_plug4market i\s+LEFT JOIN/, () => (linha ? [{ ...linha, CNPJ_EMPRESA: '11.222.333/0001-81' }] : [])],
        [/^\s*INSERT INTO teste_principal\.integracao_plug4market /, (r) => { linha = { ID: 9, EMPRESA_ID: r.empresa, ATIVO: 'N' }; return [9, 1]; }],
        [/SELECT ID FROM teste_principal\.integracao_plug4market WHERE EMPRESA_ID/, () => [{ ID: 9 }]],
        [/^\s*UPDATE teste_principal\.integracao_plug4market SET/, (r) => { const { ID_LINHA, ...resto } = r; linha = { ...linha, ...resto }; return [0, 1]; }],
        [/FROM teste_financeiro\.tip_rece WHERE CODIGO = :c/, (r) => (existentes.tip_rece.includes(r.c) ? [{ x: 1 }] : [])],
        [/FROM teste_principal\.setores WHERE CODIGO = :c/, (r) => (existentes.setores.includes(r.c) ? [{ x: 1 }] : [])],
        [/FROM teste_publico\.cad_vend WHERE CODIGO = :c/, (r) => (existentes.cad_vend.includes(r.c) ? [{ x: 1, nome: 'Vendedor' }] : [])],
        [/FROM teste_publico\.tab_precos WHERE CODIGO = :c/, (r) => (existentes.tab_precos.includes(r.c) ? [{ x: 1 }] : [])],
        [/FROM teste_principal\.canais_vendas_plug4market WHERE ID = :c/, (r) => (existentes.canais_vendas_plug4market.includes(r.c) ? [{ x: 1 }] : [])],
        [/FROM teste_principal\.transacoes WHERE FILIAL = :e AND CODIGO = :t/, (r) => (existentes.transacoes.includes(`${r.e}:${r.t}`) ? [{ x: 1 }] : [])],
        [/FROM teste_principal\.series WHERE CODIGO = :c/, (r) => (existentes.series.includes(r.c) ? [{ x: 1 }] : [])],
        [/SELECT \* FROM teste_principal\.canais_vendas_plug4market WHERE ID = :id/, (r) => (r.id === 21 ? [{ ID: 21, CANAL_VENDA_ID: 101, DESCRICAO: 'Mercado Livre', ATIVO: 'S' }] : [])],
        [/FROM teste_principal\.canais_vendas_plug4market WHERE CANAL_VENDA_ID = :c AND ID <> :id/, (r) => (r.c === 101 && r.id !== 21 ? [{ ID: 21 }] : [])],
        [/FROM teste_principal\.integracao_plug4market_canais WHERE CANAL_VENDA_ID = :id/, () => [{ qtd: canalEmUso }]],
        [/COUNT\(\*\) qtd/, [{ qtd: 0 }]],
    );
});

const base = {
    ativo: 'S', processado_por: 'WEB', url: 'http://127.0.0.1:3093', usuario: 'loja@exemplo.ficticio', senha: 'Senha-Secreta-1',
    sku_produto: 'CODIGO', campo_descricao_produto: 'INFORMACAO_HTML', sincronizar_estoque: 'ESTOQUE_ATUAL', sincronizar_pedidos_orcamentos: 'PEDIDO',
    modalidade_frete_pedido: 'C', endereco_pedido: 'ENTREGA', sincronizar_pedidos: 'S', tipo_recebimento_pedido_id: 5, integrar_estoque: 'S', setores_estoque: [3],
};

describe('Configuração da empresa', () => {
    test('consultar sem 1014.01: 403 com o caminho da liberação', async () => {
        negar('1014.01');
        const r = await pedir(p4m.obter, { params: { id: '1' } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('1014 - Parâmetros das integrações');
        expect(r.corpo.permissao).toBe('1014.01');
    });
    test('empresa não liberada: 404', async () => {
        const r = await pedir(p4m.obter, { params: { id: '2' } });
        expect(r.status).toBe(404);
    });
    test('empresa sem linha: padrões do desktop, não configurada', async () => {
        const r = await pedir(p4m.obter, { params: { id: '1' } });
        expect(r.status).toBe(200);
        expect(r.corpo).toMatchObject({ configurado: false, processado_por: 'DESKTOP', sku_produto: 'CODIGO', integrar_estoque: 'S', possui_senha: false });
    });
    test('alterar sem 1014.03: 403 e nada gravado', async () => {
        negar('1014.03');
        const r = await pedir(p4m.salvar, { params: { id: '1' }, body: base });
        expect(r.status).toBe(403);
        expect(executadas.some((e) => /^\s*(INSERT|UPDATE)/.test(e.sql))).toBe(false);
    });
    test('422 lista todos os problemas', async () => {
        const r = await pedir(p4m.salvar, {
            params: { id: '1' },
            body: {
                ...base, url: 'ftp:/x', sku_produto: 'OUTRO', tipo_recebimento_pedido_id: 77, setores_estoque: [], fator_peso: '-1', sincronizar_estoque: 'ESTOQUE_CUSTOMIZADO',
                formula_parcelas: [], vendedores: [{ canal: '101', vendedor_id: 9, tipo_recebimento_id: 5 }, { canal: '101', vendedor_id: 99 }],
                faturamento: [{ canal_id: 21, empresa_id: 1, transacao_id: 51, serie_id: 8 }],
            },
        });
        expect(r.status).toBe(422);
        const c = r.corpo.campos.join(' | ');
        expect(c).toContain('Endereço da Xkey Marketplace inválido');
        expect(c).toContain('SKU do produto inválido');
        expect(c).toContain('Tipo de recebimento padrão: o código 77 não existe');
        expect(c).toContain('Fator de multiplicação do peso inválido');
        expect(c).toContain('marque ao menos uma parcela da fórmula');
        expect(c).toContain('o canal 101 aparece duas vezes');
        expect(c).toContain('o vendedor 99 não existe');
        expect(c).toContain('escolha o tipo de recebimento');
        expect(c).toContain('a transação 51 não existe na empresa 1');
        expect(c).toContain('marque ao menos um setor de estoque');
        expect(executadas.some((e) => /^\s*(INSERT|UPDATE)/.test(e.sql))).toBe(false);
    });
    test('grava: senha cifrada, nunca devolvida nem no log; só colunas que existem; ativação na Loja', async () => {
        const r = await pedir(p4m.salvar, {
            params: { id: '1' },
            body: { ...base, formula_parcelas: ['estoque_geral', 'pedido_venda'], sincronizar_estoque: 'ESTOQUE_CUSTOMIZADO', vendedores: [{ canal: '101', vendedor_id: 9, tipo_recebimento_id: 5 }], canais: [21],
                faturamento: [{ canal_id: 21, empresa_id: 1, transacao_id: 50, serie_id: 8, faturar: 'FATURAR_TRANSMITIR', fulfillment: 'N' }] },
        });
        expect(r.status).toBe(200);
        const update = executadas.find((e) => /^\s*UPDATE teste_principal\.integracao_plug4market SET/.test(e.sql));
        expect(update.sql).not.toContain('CALCULAR_IPI_PEDIDO');
        expect(update.repl.CREDENCIAIS_WEB).toBeTruthy();
        expect(update.repl.CREDENCIAIS_WEB).not.toContain('Senha-Secreta-1');
        expect(update.repl).not.toHaveProperty('SENHA');
        expect(update.repl).not.toHaveProperty('USUARIO');
        expect(update.repl.FORMULA_ESTOQUE).toBe('+funEstoqueGeral-funProdVenda');
        expect(update.repl.PROCESSADO_POR).toBe('WEB');
        expect(configuracao.decifrarCredenciais(1, update.repl.CREDENCIAIS_WEB)).toEqual({ usuario: 'loja@exemplo.ficticio', senha: 'Senha-Secreta-1' });
        expect(JSON.stringify(r.corpo)).not.toContain('Senha-Secreta-1');
        expect(r.corpo.data.possui_senha).toBe(true);
        const log = auditoria.registrar.mock.calls[0][1];
        expect(JSON.stringify(log)).not.toContain('Senha-Secreta-1');
        expect(log.depois.senha).toBe('configurada');
        expect(executadas.some((e) => /INSERT INTO teste_principal\.vendedores_sax_plug4market/.test(e.sql))).toBe(true);
        expect(executadas.some((e) => /INSERT INTO teste_principal\.faturamento_pedido_plug4market/.test(e.sql))).toBe(true);
        expect(integracoes.registrarAtivacao).toHaveBeenCalledWith(expect.anything(), 1, 'plug4market');
    });
    test('senha em branco mantém a atual', async () => {
        await pedir(p4m.salvar, { params: { id: '1' }, body: base });
        const r = await pedir(p4m.salvar, { params: { id: '1' }, body: { ...base, senha: '', modalidade_frete_pedido: 'F' } });
        expect(r.status).toBe(200);
        expect(configuracao.decifrarCredenciais(1, linha.CREDENCIAIS_WEB).senha).toBe('Senha-Secreta-1');
        expect(auditoria.registrar.mock.calls[1][1].depois.senha).toBe('configurada');
    });
    test('volta para o desktop: o token da web vai para as colunas do desktop', async () => {
        await pedir(p4m.salvar, { params: { id: '1' }, body: base });
        linha.TOKEN_WEB = configuracao.cifrarToken(1, { accessToken: 'tok-web', refreshToken: 'ref-web' });
        linha.VALIDADE_TOKEN_WEB = '2099-01-01 00:00:00';
        const r = await pedir(p4m.salvar, { params: { id: '1' }, body: { ...base, senha: '', processado_por: 'DESKTOP' } });
        expect(r.status).toBe(200);
        expect(linha).toMatchObject({ TOKEN: 'tok-web', REFRESH_TOKEN: 'ref-web', PROCESSADO_POR: 'DESKTOP' });
    });
    test('para ligar sem usuário e senha: 422', async () => {
        const r = await pedir(p4m.salvar, { params: { id: '1' }, body: { ...base, usuario: '', senha: '' } });
        expect(r.status).toBe(422);
        expect(r.corpo.campos).toContain('Para ligar, informe o usuário e a senha da Xkey Marketplace');
    });
});

describe('Testar conexão', () => {
    test('sem 1014.06: 403', async () => {
        negar('1014.06');
        const r = await pedir(p4m.testar, { body: { empresa_id: 1 } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('Testar conexão (1014.06)');
    });
    test('empresa não liberada: 404; URL inválida: 422', async () => {
        expect((await pedir(p4m.testar, { body: { empresa_id: 2 } })).status).toBe(404);
        expect((await pedir(p4m.testar, { body: { empresa_id: 1, url: 'x' } })).status).toBe(422);
    });
});

describe('Canais de venda (489)', () => {
    test('novo sem 489.02: 403 com o caminho', async () => {
        negar('489.02');
        const r = await pedir(p4m.criarCanal, { body: { canal_venda_id: 102, descricao: 'Amazon' } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('489 - Canais de vendas Plug4Market');
    });
    test('canal repetido: 422', async () => {
        const r = await pedir(p4m.criarCanal, { body: { canal_venda_id: 101, descricao: 'Outro' } });
        expect(r.status).toBe(422);
        expect(r.corpo.campos).toContain('O canal 101 já está cadastrado');
    });
    test('excluir canal em uso: 409 e nada excluído', async () => {
        canalEmUso = 2;
        const r = await pedir(p4m.excluirCanal, { params: { id: '21' } });
        expect(r.status).toBe(409);
        expect(r.corpo.message).toContain('integrações das empresas (2)');
        expect(executadas.some((e) => /^\s*DELETE/.test(e.sql))).toBe(false);
    });
    test('excluir canal sem uso: auditoria E', async () => {
        const r = await pedir(p4m.excluirCanal, { params: { id: '21' } });
        expect(r.status).toBe(200);
        expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ acao: 'E', tabela: 'canais_vendas_plug4market' });
    });
});
