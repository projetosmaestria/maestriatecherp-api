/*
 * Magento 2 — rotas de configuração (controllers/integracao/magento2.js), sem banco e sem rede:
 *   GET/PUT /integracao/magento2/empresa/:id     403 (1014.01/1014.03), 404 filial não liberada, 422 com a lista,
 *                                                segredos nunca voltam e vão cifrados ao banco, auditoria, ativação na Loja
 *   POST    /integracao/magento2/testar          403 (1014.06), 404, 422 de URL
 *   PUT     /integracao/magento2/empresa/:id/pagamentos  403, 422 (repetido, sem tipo, tipo/forma inexistente),
 *                                                inclusão/alteração/exclusão com auditoria
 * Rodar: npx jest test/geral/magento2_controller.test.js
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
    verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../controllers/parametro/integracoes', () => ({ registrarAtivacao: jest.fn(async () => true) }));

process.env.MAGENTO2_CHAVE_CRIPTOGRAFIA = 'b'.repeat(64);
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const integracoes = require('../../controllers/parametro/integracoes');
const configuracao = require('../../services/integracao/magento2/configuracao');
const magento2 = require('../../controllers/integracao/magento2');

function pedir(fn, req) {
    return new Promise((ok) => {
        const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
        Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
    });
}
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const gravou = (re) => executadas.some((e) => re.test(e.sql) && /^\s*(INSERT|UPDATE|DELETE)/i.test(e.sql));

let linha = null;
let depara = [];
beforeEach(() => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    linha = null;
    depara = [];
    helper.verificarPermissao.mockImplementation(async () => true);
    regras.push(
        [/FROM teste_principal\.integracao_magento2\s+WHERE EMPRESA_ID/, () => (linha ? [linha] : [])],
        [/FROM teste_financeiro\.tip_rece WHERE CODIGO IN/, (r) => (r.t || []).filter((x) => [5, 6].includes(x)).map((c) => ({ c }))],
        [/FROM teste_publico\.cad_fpgt WHERE CODIGO IN/, (r) => (r.f || []).filter((x) => x === 20).map((c) => ({ c }))],
        [/^\s*INSERT INTO teste_principal\.integracao_magento2_pagamento/, () => [77, 1]],
        [/^\s*INSERT INTO teste_principal\.integracao_magento2 /, (r) => {
            linha = { ID: 9, EMPRESA_ID: r.empresa, ATIVO: r.ativo, URL: r.url, AUTENTICACAO: r.autenticacao, CREDENCIAIS_WEB: r.credenciais, WEBSITE_ID: r.website, TIPO_RECEBIMENTO_PEDIDO_ID: r.tipo };
            return [9, 1];
        }],
        [/FROM teste_principal\.integracao_magento2_pagamento WHERE EMPRESA_ID/, () => depara],
        [/COUNT\(\*\) qtd/, [{ qtd: 0 }]],
    );
});

describe('Configuração da empresa', () => {
    test('consultar sem 1014.01 nem 315.01: 403 com o caminho da liberação', async () => {
        negar('1014.01', '315.01');
        const r = await pedir(magento2.obter, { params: { id: '1' } });
        expect(r.status).toBe(403);
        expect(r.corpo.message).toContain('1014 - Parâmetros das integrações');
    });

    test('empresa não liberada ao usuário: 404 ao ler, gravar e testar', async () => {
        expect((await pedir(magento2.obter, { params: { id: '2' } })).status).toBe(404);
        expect((await pedir(magento2.salvar, { params: { id: '2' }, body: { ativo: 'N' } })).status).toBe(404);
        expect((await pedir(magento2.testar, { body: { empresa_id: 2 } })).status).toBe(404);
        expect(gravou(/integracao_magento2/)).toBe(false);
    });

    test('o token nunca volta para a tela (só possui_token)', async () => {
        linha = { ID: 3, EMPRESA_ID: 1, ATIVO: 'S', URL: 'https://loja.exemplo', AUTENTICACAO: 'BEARER', CREDENCIAIS_WEB: configuracao.cifrarCredenciais(1, { token: 'tok-secreto' }) };
        const r = await pedir(magento2.obter, { params: { id: '1' } });
        expect(r.status).toBe(200);
        expect(JSON.stringify(r.corpo)).not.toContain('tok-secreto');
        expect(r.corpo).toMatchObject({ possui_token: true, acesso_completo: true, url_rest: 'https://loja.exemplo/rest/V1' });
    });

    test('gravar sem 1014.03 nem 315.03: 403, nada gravado e sem auditoria', async () => {
        negar('1014.03', '315.03');
        const r = await pedir(magento2.salvar, { params: { id: '1' }, body: { ativo: 'S', url: 'https://loja.exemplo', token: 'x' } });
        expect(r.status).toBe(403);
        expect(r.corpo.permissao).toBe('1014.03');
        expect(gravou(/integracao_magento2/)).toBe(false);
        expect(auditoria.registrar).not.toHaveBeenCalled();
    });

    test('campos inválidos: 422 com todos os problemas de uma vez', async () => {
        const r = await pedir(magento2.salvar, {
            params: { id: '1' },
            body: { ativo: 'S', url: 'loja sem http', autenticacao: 'SENHA', modo_estoque: 'MSI', tipo_recebimento_padrao_id: 999, forma_pagamento_padrao_id: 'abc' },
        });
        expect(r.status).toBe(422);
        const campos = r.corpo.campos.join(' | ');
        expect(campos).toMatch(/URL da loja inválida/);
        expect(campos).toMatch(/Autenticação inválida/);
        expect(campos).toMatch(/informe a fonte/);
        expect(campos).toMatch(/Tipo de recebimento 999 não existe/);
        expect(campos).toMatch(/Forma de pagamento padrão inválida/);
        expect(gravou(/integracao_magento2/)).toBe(false);
    });

    test('ligar com OAuth sem as 4 chaves: 422 dizendo quais faltam', async () => {
        const r = await pedir(magento2.salvar, { params: { id: '1' }, body: { ativo: 'S', url: 'https://loja.exemplo', autenticacao: 'OAUTH', consumer_key: 'ck' } });
        expect(r.status).toBe(422);
        expect(r.corpo.message).toMatch(/Consumer secret, Access token, Access token secret/);
    });

    test('incluir: grava o token cifrado, audita sem o segredo e registra a ativação na Loja de integrações', async () => {
        const r = await pedir(magento2.salvar, { params: { id: '1' }, body: { ativo: 'S', url: 'https://loja.exemplo', autenticacao: 'BEARER', token: 'tok-novo', website_id: 1, tipo_recebimento_padrao_id: 5 } });
        expect(r.status).toBe(200);
        const insert = executadas.find((e) => /^\s*INSERT INTO teste_principal\.integracao_magento2 /.test(e.sql));
        expect(insert.repl.credenciais).toMatch(/^v1\./);
        expect(JSON.stringify(insert.repl)).not.toContain('tok-novo');
        expect(configuracao.decifrarCredenciais(1, insert.repl.credenciais)).toEqual({ token: 'tok-novo' });
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'integracao_magento2', acao: 'I', registroId: 1 }));
        expect(JSON.stringify(auditoria.registrar.mock.calls.map((c) => c[1]))).not.toContain('tok-novo');
        expect(auditoria.registrar.mock.calls[0][1].depois.token).toBe('configurado');
        expect(integracoes.registrarAtivacao).toHaveBeenCalledWith(expect.anything(), 1, 'magento2');
    });

    test('alterar com o token vazio mantém o gravado', async () => {
        linha = { ID: 3, EMPRESA_ID: 1, ATIVO: 'N', URL: 'https://loja.exemplo', AUTENTICACAO: 'BEARER', CREDENCIAIS_WEB: configuracao.cifrarCredenciais(1, { token: 'tok-antigo' }) };
        const r = await pedir(magento2.salvar, { params: { id: '1' }, body: { ativo: 'S', token: '' } });
        expect(r.status).toBe(200);
        const update = executadas.find((e) => /^\s*UPDATE teste_principal\.integracao_magento2 SET ATIVO/.test(e.sql));
        expect(configuracao.decifrarCredenciais(1, update.repl.credenciais)).toEqual({ token: 'tok-antigo' });
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A' }));
    });
});

describe('Testar conexão', () => {
    test('sem 1014.06 nem 315.03: 403', async () => {
        negar('1014.06', '315.03');
        const r = await pedir(magento2.testar, { body: { empresa_id: 1 } });
        expect(r.status).toBe(403);
        expect(r.corpo.permissao).toBe('1014.06');
    });

    test('URL digitada inválida: 422; loja fora da máquina sem liberação: não chama', async () => {
        expect((await pedir(magento2.testar, { body: { empresa_id: 1, url: 'loja' } })).status).toBe(422);
        const r = await pedir(magento2.testar, { body: { empresa_id: 1, url: 'https://loja.exemplo', token: 't' } });
        expect(r.corpo).toMatchObject({ ok: false, etapa: 'servidor' });
    });
});

describe('De-para de pagamento', () => {
    test('gravar sem 1014.03: 403 e nada gravado', async () => {
        negar('1014.03', '315.03');
        const r = await pedir(magento2.salvarPagamentos, { params: { id: '1' }, body: { metodos: [{ metodo: 'pix', tipo_recebimento_id: 5 }] } });
        expect(r.status).toBe(403);
        expect(gravou(/integracao_magento2_pagamento/)).toBe(false);
    });

    test('422 com a lista: método repetido (sem diferenciar maiúsculas), sem tipo, tipo e forma inexistentes', async () => {
        const r = await pedir(magento2.salvarPagamentos, {
            params: { id: '1' },
            body: { metodos: [{ metodo: 'pagarme_pix', tipo_recebimento_id: 5 }, { metodo: 'PAGARME_PIX', tipo_recebimento_id: 5 }, { metodo: 'checkmo' }, { metodo: 'boleto', tipo_recebimento_id: 999, forma_pagamento_id: 55 }] },
        });
        expect(r.status).toBe(422);
        const campos = r.corpo.campos.join(' | ');
        expect(campos).toMatch(/PAGARME_PIX: método repetido \(linhas 1 e 2\)/);
        expect(campos).toMatch(/checkmo: informe o tipo de recebimento/);
        expect(campos).toMatch(/boleto: tipo de recebimento 999 não existe/);
        expect(campos).toMatch(/boleto: forma de pagamento 55 não existe/);
        expect(gravou(/integracao_magento2_pagamento/)).toBe(false);
    });

    test('inclui, altera e exclui em uma transação, com auditoria de cada mudança', async () => {
        linha = { ID: 3, EMPRESA_ID: 1, ATIVO: 'S', URL: 'https://loja.exemplo', TIPO_RECEBIMENTO_PEDIDO_ID: 5 };
        depara = [
            { id: 1, metodo: 'pagarme_pix', descricao: 'PIX', tipo_recebimento_id: 5, forma_pagamento_id: null },
            { id: 2, metodo: 'checkmo', descricao: 'Cheque', tipo_recebimento_id: 5, forma_pagamento_id: null },
            { id: 4, metodo: 'pagarme_billet', descricao: 'Boleto', tipo_recebimento_id: 6, forma_pagamento_id: null },
        ];
        const r = await pedir(magento2.salvarPagamentos, {
            params: { id: '1' },
            body: {
                tipo_recebimento_padrao_id: 6,
                metodos: [
                    { metodo: 'pagarme_pix', descricao: 'PIX', tipo_recebimento_id: 5 }, // sem mudança
                    { metodo: 'pagarme_billet', descricao: 'Boleto', tipo_recebimento_id: 5 }, // alterado
                    { metodo: 'pagarme_creditcard', descricao: 'Cartão', tipo_recebimento_id: 6, forma_pagamento_id: 20 }, // novo
                ],
            },
        });
        expect(r.status).toBe(200);
        const acoes = auditoria.registrar.mock.calls.map(([, l]) => `${l.tabela}:${l.acao}:${l.registroId}`);
        expect(acoes).toEqual(expect.arrayContaining([
            'integracao_magento2_pagamento:A:4', 'integracao_magento2_pagamento:I:77', 'integracao_magento2_pagamento:E:2', 'integracao_magento2:A:1',
        ]));
        expect(acoes).toHaveLength(4);
        expect(executadas.filter((e) => /^\s*(INSERT|UPDATE|DELETE)/.test(e.sql))).toHaveLength(4);
        const sqlPadrao = executadas.find((e) => /SET TIPO_RECEBIMENTO_PEDIDO_ID = :tipo/.test(e.sql));
        expect(sqlPadrao.repl.tipo).toBe(6);
    });
});

describe('Configuração dos pedidos (etapa 2)', () => {
    test('vendedor, setor, transportadora e tabela inexistentes, frete e data inválidos: 422 com todos os problemas, nada gravado', async () => {
        const r = await pedir(magento2.salvar, {
            params: { id: '1' },
            body: { vendedor_padrao_id: 99, setor_pedido_id: 98, transportadora_padrao_id: 97, tabela_preco_pedido_id: 96, frete_pedido: 'X', ultima_leitura_pedidos: '31/12/2026', atributo_documento: 'c p f' },
        });
        expect(r.status).toBe(422);
        expect(r.corpo.campos).toEqual(expect.arrayContaining([
            'Vendedor 99 não existe', 'Setor de estoque 98 não existe', 'Transportadora 97 não existe', 'Tabela de preços 96 não existe',
            'Modalidade do frete inválida (C, F, T, R, D ou S)', 'Data "ler pedidos a partir de" inválida', 'Atributo do CPF/CNPJ: use letras, números e _ (até 60)',
        ]));
        expect(gravou(/integracao_magento2/)).toBe(false);
    });
    test('grava os campos dos pedidos e a data da última leitura (só a data vira 00:00:00)', async () => {
        regras.push([/FROM teste_publico\.cad_vend WHERE CODIGO|FROM teste_principal\.setores WHERE CODIGO/, [{ x: 1 }]]);
        const r = await pedir(magento2.salvar, { params: { id: '1' }, body: { vendedor_padrao_id: 2, setor_pedido_id: 1, frete_pedido: 'f', ultima_leitura_pedidos: '2026-11-01', processado_por: 'WEB' } });
        expect(r.status).toBe(200);
        const ins = executadas.find((e) => /^\s*INSERT INTO teste_principal\.integracao_magento2 /.test(e.sql));
        expect(ins.repl).toMatchObject({ vendedorPadrao: 2, setorPedido: 1, fretePedido: 'F', ultimaLeitura: '2026-11-01 00:00:00', processado: 'WEB' });
    });
});

describe('Estoque, preço e retorno à loja (etapas 3 a 5)', () => {
    test('422 com todos os problemas: fórmula vazia no customizado, status inválido, setor e tabela inexistentes, duas tabelas sem grupo', async () => {
        regras.unshift([/FROM teste_principal\.setores WHERE CODIGO = :c/, (r) => (r.c === 1 ? [{ x: 1 }] : [])], [/FROM teste_publico\.tab_precos WHERE CODIGO = :c/, (r) => (r.c === 1 ? [{ x: 1 }] : [])]);
        const r = await pedir(magento2.salvar, {
            params: { id: '1' },
            body: {
                calculo_estoque: 'ESTOQUE_CUSTOMIZADO', formula_estoque: '', status_faturado: 'Faturado!', setores_estoque: [1, 8],
                tabelas_preco: [{ tabela: 1, grupo: '' }, { tabela: 7, grupo: '' }],
            },
        });
        expect(r.status).toBe(422);
        const c = r.corpo.campos.join(' | ');
        expect(c).toMatch(/informe a fórmula/);
        expect(c).toMatch(/Status na loja ao faturar/);
        expect(c).toMatch(/Setor de estoque 8 não existe/);
        expect(c).toMatch(/Tabela de preços 7 não existe/);
        expect(c).toMatch(/Só uma tabela de preços pode ficar sem grupo/);
        expect(gravou(/integracao_magento2/)).toBe(false);
    });

    test('grava as opções e troca as listas de setores e tabelas (do desktop) na mesma transação, com auditoria', async () => {
        linha = { ID: 3, EMPRESA_ID: 1, ATIVO: 'N', URL: 'https://loja.exemplo', AUTENTICACAO: 'BEARER', SINCRONIZAR_ESTOQUE: 'ESTOQUE_ATUAL' };
        regras.unshift([/FROM teste_principal\.setores WHERE CODIGO = :c/, [{ x: 1 }]], [/FROM teste_publico\.tab_precos WHERE CODIGO = :c/, [{ x: 1 }]]);
        const r = await pedir(magento2.salvar, {
            params: { id: '1' },
            body: { calculo_estoque: 'ESTOQUE_REAL', enviar_fatura: 'S', status_faturado: 'faturado', enviar_cancelamento: 'N', conferencia_noturna: 'S', setores_estoque: [1, 2], tabelas_preco: [{ tabela: 1, grupo: '' }, { tabela: 2, grupo: 'Wholesale' }] },
        });
        expect(r.status).toBe(200);
        const upd = executadas.find((e) => /UPDATE teste_principal\.integracao_magento2 SET/.test(e.sql));
        expect(upd.repl).toMatchObject({ calculoEstoque: 'ESTOQUE_REAL', enviarFatura: 'S', statusFaturado: 'faturado', cancelamento: 'N', conferencia: 'S' });
        expect(upd.sql).toMatch(/SINCRONIZAR_ESTOQUE = :calculoEstoque/);
        const setores = executadas.filter((e) => /INSERT INTO teste_principal\.integracao_magento2_setor_est/.test(e.sql));
        expect(setores.map((e) => e.repl.setor)).toEqual([1, 2]);
        const tabelas = executadas.filter((e) => /INSERT INTO teste_principal\.integracao_magento2_tabela_preco/.test(e.sql));
        expect(tabelas.map((e) => [e.repl.tabela, e.repl.grupo])).toEqual([[1, ''], [2, 'Wholesale']]);
        expect(executadas.find((e) => /DELETE FROM teste_principal\.integracao_magento2_setor_est/.test(e.sql)).repl.id).toBe(3);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'integracao_magento2', acao: 'A' }));
    });
});

describe('Catálogo (etapa 6)', () => {
    test('422 com todos os problemas: atributo com código inválido, conjunto zero, fator de peso negativo, característica e atributo de grade inexistentes', async () => {
        regras.unshift([/FROM teste_publico\.caracteristicas WHERE CODIGO = :c/, []], [/FROM teste_publico\.carac_grade WHERE CODIGO = :c/, (r) => (r.c === 1 ? [{ x: 1 }] : [])]);
        const r = await pedir(magento2.salvar, {
            params: { id: '1' },
            body: {
                conjunto_atributos_id: 0, atributo_altura: 'Altura Correios', fator_peso: '-1', caracteristica_altura_id: 50,
                atributos_grade: [{ caracteristica_id: 1, atributo: 'color' }, { caracteristica_id: 9, atributo: 'size' }, { caracteristica_id: 1, atributo: 'Cor!' }],
            },
        });
        expect(r.status).toBe(422);
        const c = r.corpo.campos.join(' | ');
        expect(c).toMatch(/Conjunto de atributos inválido/);
        expect(c).toMatch(/Atributo da altura: use o código/);
        expect(c).toMatch(/Fator de peso inválido/);
        expect(c).toMatch(/Característica do produto 50 não existe/);
        expect(c).toMatch(/Característica da grade 9 não existe/);
        expect(c).toMatch(/característica 1 repetida/);
        expect(gravou(/integracao_magento2/)).toBe(false);
    });

    test('grava as opções do catálogo e troca o de-para de atributos da grade, com auditoria', async () => {
        linha = { ID: 3, EMPRESA_ID: 1, ATIVO: 'N', URL: 'https://loja.exemplo', AUTENTICACAO: 'BEARER' };
        regras.unshift([/FROM teste_publico\.carac_grade WHERE CODIGO = :c/, [{ x: 1 }]], [/FROM teste_publico\.caracteristicas WHERE CODIGO = :c/, [{ x: 1 }]]);
        const r = await pedir(magento2.salvar, {
            params: { id: '1' },
            body: { conjunto_atributos_id: 9, categoria_raiz_id: 2, enviar_fotos: 'N', atributo_altura: '', atributo_marca: 'marca_loja', caracteristica_altura_id: 4, fator_peso: '0,001',
                atributos_grade: [{ caracteristica_id: 1, atributo: 'color' }] },
        });
        expect(r.status).toBe(200);
        const upd = executadas.find((e) => /UPDATE teste_principal\.integracao_magento2 SET/.test(e.sql));
        expect(upd.repl).toMatchObject({ conjunto: 9, categoriaRaiz: 2, enviarFotos: 'N', atributoAltura: '', atributoMarca: 'marca_loja', caracAltura: 4, fatorPeso: 0.001 });
        expect(upd.sql).toMatch(/CONJUNTO_ATRIBUTOS_ID = :conjunto/);
        expect(executadas.some((e) => /DELETE FROM teste_principal\.integracao_magento2_atributo WHERE EMPRESA_ID = :empresa/.test(e.sql))).toBe(true);
        const ins = executadas.filter((e) => /INSERT INTO teste_principal\.integracao_magento2_atributo/.test(e.sql));
        expect(ins.map((e) => [e.repl.carac, e.repl.atributo])).toEqual([[1, 'color']]);
        expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'integracao_magento2', acao: 'A' }));
    });

    test('montar: atributo NULL = código do desktop, vazio = não envia; conjunto sem 4 fixo', () => {
        const c = configuracao.montar({ EMPRESA_ID: 1, ATIVO: 'S', ATRIBUTO_ALTURA: '', CONJUNTO_ATRIBUTOS_ID: null });
        expect(c).toMatchObject({ atributoAltura: '', atributoLargura: 'correios_width', atributoMarca: 'manufacturer', conjuntoAtributos: null, categoriaRaiz: 2, enviarFotos: true });
    });
});
