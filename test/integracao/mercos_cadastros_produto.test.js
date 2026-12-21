/*
 * Testes do envio dos cadastros de produto à Mercos (etapa 4): produto (corpo, unidades, criação x alteração,
 * exclusão pelo código em VALOR e códigos antigos), grupo, subgrupo, tabela de preço, característica de grade e a busca
 * dos códigos pelo SKU. Cliente Mercos falso e banco simulado (opcoes.dados); nunca chama a Mercos real.
 * Rodar: npx jest test/integracao/mercos_cadastros_produto
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const cp = require('../../services/integracao/mercos/cadastros_produto');

cp.config.esperaVariacaoMs = 0;

const conf = (valores = {}) => ({
    id: 7, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: 'http://sim', applicationToken: 'a', companyToken: 'c',
    valores: { somente_site: 'S', integrar_produtos: 'S', unidade_produto: 'UNIDADE_PADRAO_SAIDA', concatenar_marca: 'N', concatenar_identificacao: 'N', ...valores },
});

/** Cliente falso: registra as chamadas; respostas por "METODO caminho". */
function clienteFalso(respostas = {}) {
    const chamadas = [];
    const responder = (chave, padrao) => {
        const r = respostas[chave];
        if (r instanceof Error) throw r;
        return typeof r === 'function' ? r() : (r !== undefined ? r : padrao);
    };
    return {
        chamadas,
        async enviar(empresa, metodo, caminho, corpo) {
            chamadas.push({ metodo, caminho, corpo });
            return responder(`${metodo} ${caminho}`, { json: null, id: null });
        },
        async get(empresa, caminho) {
            chamadas.push({ metodo: 'GET', caminho });
            return responder(`GET ${caminho}`, null);
        },
        async listar(empresa, caminho, opcoes) {
            chamadas.push({ metodo: 'LISTAR', caminho, opcoes });
            return responder(`LISTAR ${caminho}`, { registros: [], incompleta: false });
        },
    };
}

const erro404 = () => Object.assign(new Error('Mercos: não encontrado'), { statusMercos: 404 });

/** Banco simulado do produto. */
function dadosProduto(x = {}) {
    const gravados = [];
    const excluidos = [];
    return {
        gravados, excluidos,
        dados: {
            produto: async () => (x.produto === null ? null : { codigo: 10, descricao: 'Parafuso "sextavado"', site: true, ativo: true, identificacao: 'REF-9', marca: 'Fix', ...x.produto }),
            unidades: async () => x.unidades || [
                { unidade: 3, sigla: 'CX', padrao: false, fatorQtde: 10, fatorValor: 9 },
                { unidade: 1, sigla: 'UN', padrao: true, fatorQtde: 1, fatorValor: 1 },
            ],
            codigos: async () => x.codigos || [],
            siglasDasUnidades: async () => new Map([[1, 'UN'], [3, 'CX']]),
            gravarCodigo: async (c) => { gravados.push(c); },
            exclusoesPendentes: async () => x.exclusoes || [],
            marcarExcluido: async (m) => { excluidos.push(m); },
            saldo: async () => (x.saldo !== undefined ? x.saldo : 25.7),
            preco: async () => (x.preco !== undefined ? x.preco : 12.5),
        },
    };
}

describe('produto', () => {
    test('nome como o desktop (marca e identificação 1 pelos parâmetros)', () => {
        const p = { descricao: 'A'.repeat(120), marca: 'M', identificacao: 'ID' };
        expect(cp.nomeDoProduto(conf(), p)).toHaveLength(100);
        expect(cp.nomeDoProduto(conf({ concatenar_marca: 'S', concatenar_identificacao: 'S' }), { descricao: 'Prego', marca: 'Fix', identificacao: 'R1' })).toBe('Prego/Fix - R1');
        expect(cp.nomeDoProduto(conf({ concatenar_marca: 'S' }), { descricao: 'Prego', marca: '' })).toBe('Prego');
    });

    test('corpo: código produto-sigla, saldo truncado e × fator fora da unidade padrão', () => {
        const prod = { codigo: 10, descricao: 'Prego' };
        expect(cp.corpoProduto(conf(), prod, { sigla: 'UN', padrao: true, fatorQtde: 1, fatorValor: 1 }, 25.7, 12.5))
            .toEqual({ nome: 'Prego', codigo: '10-UN', saldo_estoque: 25, preco_tabela: 12.5 });
        expect(cp.corpoProduto(conf(), prod, { sigla: 'CX', padrao: false, fatorQtde: 10, fatorValor: 9 }, 2.55, 1.1))
            .toEqual({ nome: 'Prego', codigo: '10-CX', saldo_estoque: 25, preco_tabela: 9.9 });
        // sem clamp de negativos, como o desktop
        expect(cp.corpoProduto(conf(), prod, { sigla: 'UN', padrao: true }, -3.9, 0).saldo_estoque).toBe(-3);
    });

    test('regras do desktop: nada a enviar', async () => {
        const c = clienteFalso();
        const casos = [
            [conf({ somente_site: 'N' }), {}, /Somente sincronizar/],
            [conf({ integrar_produtos: 'N' }), {}, /Enviar os produtos/],
            [conf(), { produto: { ativo: false } }, /inativo/],
            [conf(), { produto: { site: false } }, /Site/],
            [conf(), { produto: null }, /excluído do SAX/],
        ];
        for (const [cf, x, msg] of casos) {
            const r = await cp.processarProduto(cf, c, 10, {}, { dados: dadosProduto(x).dados, pedidosEmDia: true });
            expect(r.ok).toBe(true);
            expect(r.nada).toBe(true);
            expect(r.mensagem).toMatch(msg);
        }
        expect(c.chamadas).toHaveLength(0);
    });

    test('aguarda a leitura dos pedidos (o corpo leva o saldo)', async () => {
        const r = await cp.processarProduto(conf(), clienteFalso(), 10, {}, { dados: dadosProduto().dados, pedidosEmDia: false });
        expect(r.aguardar).toBe(true);
    });

    test('sem código: cria um só, na unidade padrão de saída, e grava o código devolvido', async () => {
        const c = clienteFalso({ 'POST /produtos': { json: null, id: 770001 } });
        const d = dadosProduto();
        const r = await cp.processarProduto(conf(), c, 10, {}, { dados: d.dados, pedidosEmDia: true });
        expect(r.ok).toBe(true);
        expect(c.chamadas).toEqual([{ metodo: 'POST', caminho: '/produtos', corpo: { nome: 'Parafuso "sextavado"', codigo: '10-UN', saldo_estoque: 25, preco_tabela: 12.5 } }]);
        expect(d.gravados).toEqual([{ id: 0, produto: 10, empresa: 1, unidade: 1, mercos: 770001 }]);
    });

    test('"todas as unidades" sem código: a primeira unidade do produto', async () => {
        const c = clienteFalso({ 'POST /produtos': { id: 5 } });
        await cp.processarProduto(conf({ unidade_produto: 'TODAS_UNIDADES' }), c, 10, {}, { dados: dadosProduto().dados, pedidosEmDia: true });
        expect(c.chamadas[0].corpo.codigo).toBe('10-CX');
    });

    test('com códigos: PUT em cada um e exclui os códigos antigos (produtos_mercos_exclusao)', async () => {
        const c = clienteFalso({ 'GET /produtos/300': { id: 300, nome: 'Antigo', preco_tabela: 3 } });
        const d = dadosProduto({ codigos: [{ id: 1, mercos: '100', unidade: 1 }, { id: 2, mercos: '200', unidade: 3 }], exclusoes: [300] });
        const r = await cp.processarProduto(conf(), c, 10, {}, { dados: d.dados, pedidosEmDia: true });
        expect(r.ok).toBe(true);
        expect(c.chamadas.map((x) => `${x.metodo} ${x.caminho}`)).toEqual(['PUT /produtos/100', 'PUT /produtos/200', 'GET /produtos/300', 'PUT /produtos/300']);
        expect(c.chamadas[1].corpo).toMatchObject({ codigo: '10-CX', saldo_estoque: 257, preco_tabela: 112.5 });
        expect(c.chamadas[3].corpo).toEqual({ nome: 'Antigo', preco_tabela: 3, excluido: true });
        expect(d.excluidos).toEqual([300]);
    });

    test('erro em uma unidade vira erro da pendência', async () => {
        const c = clienteFalso({ 'PUT /produtos/200': new Error('recusado') });
        const d = dadosProduto({ codigos: [{ id: 1, mercos: '100', unidade: 1 }, { id: 2, mercos: '200', unidade: 3 }] });
        const r = await cp.processarProduto(conf(), c, 10, {}, { dados: d.dados, pedidosEmDia: true });
        expect(r.ok).toBe(false);
        expect(r.mensagem).toMatch(/10-CX: recusado/);
    });

    test('VALOR = código: exclusão daquele código, sem depender do cadastro', async () => {
        const c = clienteFalso({ 'GET /produtos/900': { id: 900, nome: 'X', preco_tabela: 1.5 } });
        const d = dadosProduto({ produto: null });
        const r = await cp.processarProduto(conf({ somente_site: 'N' }), c, 10, { valor: '900' }, { dados: d.dados });
        expect(r.ok).toBe(true);
        expect(c.chamadas[1]).toEqual({ metodo: 'PUT', caminho: '/produtos/900', corpo: { nome: 'X', preco_tabela: 1.5, excluido: true } });
        expect(d.excluidos).toEqual([900]);
        const sumiu = await cp.processarProduto(conf(), clienteFalso({ 'GET /produtos/901': erro404() }), 10, { valor: '901' }, { dados: d.dados });
        expect(sumiu.nada).toBe(true);
    });
});

describe('grupo, subgrupo e tabela de preço', () => {
    const dados = (x = {}) => {
        const gravados = [];
        return {
            gravados,
            dados: {
                grupo: async (c) => (x.grupo === null ? null : { codigo: c, nome: 'Ferragens', site: true, mercos: 0, ...x.grupo }),
                subgrupo: async (id) => (x.subgrupo === null ? null : { id, nome: 'Parafusos', site: true, mercos: 0, grupo: 4, ...x.subgrupo }),
                tabela: async (c) => ({ codigo: c, nome: 'Atacado', site: true, mercos: 0, ...x.tabela }),
                naFila: async () => !!x.naFila,
                gravarMercosId: async (objeto, chave, mercos) => { gravados.push({ objeto, chave, mercos }); },
            },
        };
    };

    test('grupo: POST /categorias { nome } e grava o código; PUT com código; sem "Site" não vai', async () => {
        let c = clienteFalso({ 'POST /categorias': { id: 55 } });
        const d = dados();
        expect((await cp.processarGrupo(conf(), c, 4, {}, { dados: d.dados })).ok).toBe(true);
        expect(c.chamadas[0]).toEqual({ metodo: 'POST', caminho: '/categorias', corpo: { nome: 'Ferragens' } });
        expect(d.gravados).toEqual([{ objeto: 'GRUPO_PRODUTO', chave: 4, mercos: 55 }]);
        c = clienteFalso();
        await cp.processarGrupo(conf(), c, 4, {}, { dados: dados({ grupo: { mercos: 55 } }).dados });
        expect(c.chamadas[0].caminho).toBe('/categorias/55');
        expect((await cp.processarGrupo(conf(), c, 4, {}, { dados: dados({ grupo: { site: false } }).dados })).nada).toBe(true);
    });

    test('subgrupo: categoria_pai_id do grupo; grupo sem código aguarda (na fila) ou é erro definitivo', async () => {
        const c = clienteFalso({ 'POST /categorias': { id: 56 } });
        const d = dados({ grupo: { mercos: 55 } });
        await cp.processarSubgrupo(conf(), c, 9, {}, { dados: d.dados });
        expect(c.chamadas[0].corpo).toEqual({ nome: 'Parafusos', categoria_pai_id: '55' });
        expect(d.gravados).toEqual([{ objeto: 'SUBGRUPO_PRODUTO', chave: 9, mercos: 56 }]);
        expect((await cp.processarSubgrupo(conf(), c, 9, {}, { dados: dados({ naFila: true }).dados })).aguardar).toBe(true);
        expect((await cp.processarSubgrupo(conf(), c, 9, {}, { dados: dados().dados })).definitivo).toBe(true);
    });

    test('exclusão pelo código em VALOR (grupo, subgrupo e tabela)', async () => {
        const c = clienteFalso({ 'GET /categorias/55': { id: 55, nome: 'Ferragens' }, 'GET /tabelas_preco/8': { id: 8, nome: 'Atacado' } });
        await cp.processarGrupo(conf(), c, 4, { valor: '55' }, { dados: dados({ grupo: null }).dados });
        await cp.processarTabela(conf(), c, 2, { valor: '8' }, { dados: dados().dados });
        expect(c.chamadas.filter((x) => x.metodo === 'PUT')).toEqual([
            { metodo: 'PUT', caminho: '/categorias/55', corpo: { nome: 'Ferragens', excluido: true } },
            { metodo: 'PUT', caminho: '/tabelas_preco/8', corpo: { nome: 'Atacado', tipo: 'P', excluido: true } },
        ]);
        const sumiu = await cp.processarSubgrupo(conf(), clienteFalso({ 'GET /categorias/77': erro404() }), 9, { valor: '77' }, { dados: dados().dados });
        expect(sumiu.nada).toBe(true);
    });

    test('tabela de preço: POST /tabelas_preco { nome, tipo P }', async () => {
        const c = clienteFalso({ 'POST /tabelas_preco': { id: 501 } });
        const d = dados();
        await cp.processarTabela(conf(), c, 2, {}, { dados: d.dados });
        expect(c.chamadas[0]).toEqual({ metodo: 'POST', caminho: '/tabelas_preco', corpo: { nome: 'Atacado', tipo: 'P' } });
        expect(d.gravados).toEqual([{ objeto: 'TABELA_PRECO', chave: 2, mercos: 501 }]);
    });
});

describe('característica de grade (variação)', () => {
    const carac = (x = {}) => ({
        codigo: 1, nome: 'Cor', site: true, mercos: '', ordem: 1, cor: true,
        itens: [{ codigo: 82, valor: 'Branco', reduzido: 'BR', mercos: '' }, { codigo: 83, valor: 'Preto', reduzido: 'PT', mercos: '901' }], ...x,
    });
    const dados = (x = {}) => {
        const gravados = [];
        const itens = [];
        return {
            gravados, itens,
            dados: {
                caracteristica: async () => (x === null ? null : carac(x)),
                gravarMercosId: async (objeto, chave, mercos) => { gravados.push({ objeto, chave, mercos }); },
                gravarItemCaracteristica: async (c, mercos, nome) => { itens.push({ c, mercos, nome }); return true; },
            },
        };
    };

    test('POST /variacoes, código do corpo da resposta e itens lidos de volta', async () => {
        const c = clienteFalso({
            'POST /variacoes': { json: { id: 40 }, id: null },
            'GET /variacoes/40': [{ id: 40, itens_variacao: [{ id: 900, nome: 'Branco' }, { id: 901, nome: 'Preto' }] }],
        });
        const d = dados();
        const r = await cp.processarCaracteristica(conf(), c, 1, {}, { dados: d.dados });
        expect(r.ok).toBe(true);
        expect(c.chamadas[0].corpo).toEqual({ nome: 'Cor', ordem: 1, itens_variacao: [{ nome: 'Branco' }, { nome: 'Preto' }] });
        expect(d.gravados).toEqual([{ objeto: 'CARACTERISTICA_GRADE', chave: 1, mercos: '40' }]);
        expect(d.itens).toEqual([{ c: 1, mercos: 900, nome: 'Branco' }, { c: 1, mercos: 901, nome: 'Preto' }]);
    });

    test('PUT /variacoes/{id} com os itens (cor na característica COR; item novo sem id)', async () => {
        const c = clienteFalso({ 'GET /variacoes/40': { id: 40, itens_variacao: [] } });
        await cp.processarCaracteristica(conf(), c, 1, {}, { dados: dados({ mercos: '40' }).dados });
        expect(c.chamadas[0]).toEqual({
            metodo: 'PUT', caminho: '/variacoes/40',
            corpo: { id: 40, nome: 'Cor', ordem: 1, itens_variacao: [{ nome: 'Branco', cor: 'BR' }, { id: 901, nome: 'Preto', cor: 'PT' }] },
        });
    });

    test('sem "Site" não vai', async () => {
        expect((await cp.processarCaracteristica(conf(), clienteFalso(), 1, {}, { dados: dados({ site: false }).dados })).nada).toBe(true);
    });
});

describe('códigos dos produtos pelo SKU', () => {
    test('liga produto-sigla, ignora inativo/excluído e conta o que não achou', async () => {
        const registros = [
            { id: 1, codigo: '10-UN', ativo: true, excluido: false },
            { id: 2, codigo: '10-CX', ativo: true, excluido: false },
            { id: 3, codigo: '11-UN', ativo: false, excluido: false },
            { id: 4, codigo: '12-UN', ativo: true, excluido: true },
            { id: 5, codigo: 'ABC', ativo: true, excluido: false },
            { id: 6, codigo: '99-KG', ativo: true, excluido: false },
        ];
        const c = clienteFalso({ 'LISTAR /produtos': { registros, incompleta: false } });
        const gravados = [];
        const r = await cp.buscarCodigosPorSku(conf(), c, {
            dados: {
                unidadePelaSigla: async (p, s) => ({ '10:UN': 1, '10:CX': 3 }[`${p}:${s}`] || 0),
                codigoJaExiste: async (e, m) => m === 2,
                gravarCodigo: async (x) => { gravados.push(x); },
            },
        });
        expect(c.chamadas[0].opcoes).toEqual({ alteradoApos: '2020-01-01 00:00:00' });
        expect(r).toMatchObject({ lidos: 6, vinculados: 1, ja_existiam: 1, sem_produto: 2, ignorados: 2 });
        expect(gravados).toEqual([{ produto: 10, empresa: 1, unidade: 1, mercos: 1 }]);
    });
});

describe('interface com a fila', () => {
    test('processadores e prioridades do desktop', () => {
        expect(Object.keys(cp.PROCESSADORES).sort()).toEqual(['CARACTERISTICA_GRADE', 'GRUPO_PRODUTO', 'PRODUTO', 'SUBGRUPO_PRODUTO', 'TABELA_PRECO']);
        expect(cp.PRIORIDADES).toEqual({ TABELA_PRECO: 2, CARACTERISTICA_GRADE: 10, GRUPO_PRODUTO: 11, SUBGRUPO_PRODUTO: 12, PRODUTO: 13 });
    });
});
