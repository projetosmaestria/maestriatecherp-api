/*
 * Testes da fila de envio à Mercos (etapa 3): situação e esperas das pendências, filtros de estoque e preço, corpos de
 * nota e título (como o desktop) e o envio em lote contra o simulador (demo/mercos_simulado.js). Nunca chama a Mercos
 * real. A gravação no banco foi conferida no ambiente demo (fila da empresa 1 contra o simulador).
 * Rodar: npx jest test/integracao/mercos_fila
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const fila = require('../../services/integracao/mercos/fila');
const ep = require('../../services/integracao/mercos/estoque_preco');
const retorno = require('../../services/integracao/mercos/retorno');
const { criarCliente } = require('../../services/integracao/mercos/cliente');
const simulador = require('../../demo/mercos_simulado');

const conf = (valores = {}, extra = {}) => ({
    id: 1, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: '', applicationToken: simulador.TOKENS.application, companyToken: simulador.TOKENS.company,
    calculoEstoque: 'ESTOQUE_REAL', formulaEstoque: '', ultimaImportacao: null,
    valores: { somente_site: 'S', integrar_estoque: 'S', integrar_contas_receber: 'S', registros_por_requisicao: 0, importar_pedidos: 'S', importar_orcamentos: 'S', ...valores },
    ...extra,
});

describe('situação das pendências', () => {
    const linha = (x = {}) => ({ objeto: 'ESTOQUE_PRODUTO', resultado: null, conteudo: '', data_cadastro: '2026-12-19 10:00:00', data_integracao: null, ...x });
    test('aguardando, com erro, esgotada e cadastro do desktop', () => {
        expect(fila.situacao(linha())).toBe('aguardando');
        expect(fila.situacao(linha({ objeto: 'PRODUTO' }))).toBe('aguardando');
        expect(fila.situacao(linha({ objeto: 'FOTO_PRODUTO' }))).toBe('aguardando'); // etapa 5: a web envia
        expect(fila.situacao(linha({ objeto: 'PADRONIZADO' }))).toBe('desktop'); // objeto que a web não envia
        const json = (o) => JSON.stringify({ cadastro: '2026-12-19 10:00:00', ...o });
        expect(fila.situacao(linha({ resultado: 'x', conteudo: json({ tentativas: 2 }) }))).toBe('com_erro');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: json({ tentativas: 5 }) }))).toBe('esgotada');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: json({ tentativas: 5, definitivo: true }) }))).toBe('esgotada');
        expect(fila.situacao(linha({ resultado: 'x', conteudo: json({ aguardar: true }) }))).toBe('aguardando');
        // renovada pelo SAX depois do erro: volta a ter as 5 tentativas
        expect(fila.tentativasDe(linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-19 09:00:00', tentativas: 5 }) }))).toBe(0);
    });

    test('esperas entre as tentativas; manual tenta as esgotadas, nunca as do desktop', () => {
        const agora = Date.parse('2026-12-19T12:00:00');
        const erro = (tentativas, minutos) => linha({
            resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-19 10:00:00', tentativas }),
            data_integracao: (() => { const d = new Date(agora - minutos * 60000); const z = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:00`; })(),
        });
        expect(fila.podeTentar(linha(), { agora })).toBe(true);
        expect(fila.podeTentar(linha({ objeto: 'PADRONIZADO' }), { manual: true })).toBe(false);
        expect(fila.podeTentar(erro(5, 999), { agora })).toBe(false);
        expect(fila.podeTentar(erro(5, 0), { agora, manual: true })).toBe(true);
        expect(fila.podeTentar(erro(1, 3), { agora })).toBe(false); // 1ª falha: espera 5 min
        expect(fila.podeTentar(erro(1, 6), { agora })).toBe(true);
        expect(fila.podeTentar(erro(3, 30), { agora })).toBe(false); // 3ª falha: espera 60 min
    });

    test('estoque só vai com a leitura dos pedidos em dia', () => {
        const agora = Date.parse('2026-12-19T12:00:00');
        expect(fila.pedidosEmDia(conf({}, { ultimaImportacao: '2026-12-19 11:55:00' }), agora)).toBe(true);
        expect(fila.pedidosEmDia(conf({}, { ultimaImportacao: '2026-12-19 11:00:00' }), agora)).toBe(false);
        expect(fila.pedidosEmDia(conf({}, { ultimaImportacao: null }), agora)).toBe(false);
        expect(fila.pedidosEmDia(conf({ importar_pedidos: 'N', importar_orcamentos: 'N' }), agora)).toBe(true);
    });
});

describe('filtros de estoque e preço (como o desktop)', () => {
    const situacoes = new Map([[1, { ativo: true, site: true }], [2, { ativo: false, site: true }], [3, { ativo: true, site: false }], [4, { ativo: true, site: true }], [5, { ativo: true, site: true }]]);
    const codigos = new Map([[1, [{ mercos: '9100', padrao: true }]]]);
    test('sem "Somente Site" nada vai; inativo, sem Site e sem código', () => {
        const nada = ep.separar(conf({ somente_site: 'N' }), [1], situacoes, codigos, new Set(), 'o estoque');
        expect(nada.enviar).toEqual([]);
        expect(nada.resultados.get(1)).toMatchObject({ ok: true, nada: true });
        const r = ep.separar(conf(), [1, 2, 3, 4, 5, 6], situacoes, codigos, new Set([5]), 'o estoque');
        expect(r.enviar).toEqual([1]);
        expect(r.resultados.get(2).mensagem).toMatch(/inativo/);
        expect(r.resultados.get(3).mensagem).toMatch(/Site/);
        expect(r.resultados.get(4)).toMatchObject({ ok: false, definitivo: true });
        expect(r.resultados.get(5)).toMatchObject({ ok: false, aguardar: true });
        expect(r.resultados.get(6).mensagem).toMatch(/excluído/);
    });

    test('preço por tabela do site, com o fator da unidade que não é a padrão', () => {
        const ctx = { indice: 1, produto: { indexado: false }, linhas: [{ TABELA: 1, PRECO: 10 }, { TABELA: 2, PRECO: 20 }, { TABELA: 3, PRECO: 30 }] };
        const linhas = ep.linhasDePreco(ctx, [{ mercos: '9100', padrao: true }, { mercos: '9101', padrao: false, fatorValor: 12 }], new Map([[1, 501], [3, 503]]));
        expect(linhas).toEqual([
            { tabela_id: 501, produto_id: 9100, preco: 10 }, { tabela_id: 501, produto_id: 9101, preco: 120 },
            { tabela_id: 503, produto_id: 9100, preco: 30 }, { tabela_id: 503, produto_id: 9101, preco: 360 },
        ]);
    });

    test('fórmula customizada vazia é erro de configuração', () => {
        expect(() => ep.formulaDoCalculo({ calculoEstoque: 'ESTOQUE_CUSTOMIZADO', formulaEstoque: '' })).toThrow(/fórmula/);
        expect(ep.formulaDoCalculo({ calculoEstoque: 'ESTOQUE_REAL' })).toBeNull();
        expect(ep.tamanhoLote(conf({ registros_por_requisicao: 0 }))).toBe(50);
        expect(ep.tamanhoLote(conf({ registros_por_requisicao: 900 }))).toBe(500);
    });
});

describe('corpos de nota e título (como o desktop)', () => {
    test('faturamento: série-número com 9 dígitos, valor, emissão e produtos', () => {
        const c = retorno.corpoNota({ serie_nome: '1', numero: 1234, total: 150.456, emissao: '2026-12-18', externo: 5550001 },
            [{ produto: 10, descricao: 'Caneta azul', quantidade: 1500 }, { produto: 11, descricao: 'Lápis', quantidade: 2.5 }]);
        expect(c).toEqual({
            pedido_id: 5550001, valor_faturado: 150.46, data_faturamento: '2026-12-18', numero_nf: '1-000001234',
            informacoes_adicionais: 'PEDIDO FATURADO VIA INTEGRAÇÃO DO SISTEMA MaestriaTech Produto: 10 - Caneta azul Qtde: 1.500,00 Produto: 11 - Lápis Qtde: 2,50',
        });
        const longo = retorno.corpoNota({ serie_nome: '1', numero: 1, total: 1, emissao: '2026-12-18', externo: 1 }, Array.from({ length: 40 }, (_, i) => ({ produto: i, descricao: 'Produto com nome comprido', quantidade: 1 })));
        expect(longo.informacoes_adicionais.length).toBe(500);
    });

    test('título: código, observação sem quebra, valor pago quando agrupado, data de pagamento', () => {
        const t = { codigo: 77, vencimento: '2026-12-01', pagamento: null, documento: 'NF 10/1', historico: 'Venda\r\nparcela 1', valor: 100, valor_pago: 0, agrupado: 0 };
        expect(retorno.corpoTitulo(t, '5551002')).toEqual({ cliente_id: 5551002, data_vencimento: '2026-12-01', numero_documento: '77', observacao: 'Documento: NF 10/1 Vendaparcela 1', valor: 100 });
        expect(retorno.corpoTitulo({ ...t, pagamento: '2026-12-15', agrupado: 5, valor_pago: 60 }, 1)).toMatchObject({ data_pagamento: '2026-12-15', valor: 60 });
    });
});

describe('envio ao simulador', () => {
    let sim;
    let c;
    beforeAll(async () => { sim = simulador.criar(); const porta = await sim.ouvir(0); c = conf({}, { urlBase: `http://127.0.0.1:${porta}/api/v1` }); });
    afterAll(() => sim.fechar());
    const cliente = () => criarCliente({ esperar: async () => {} });

    test('estoque em lote: soma dos setores, fator da unidade e um PUT por lote', async () => {
        const r = await ep.enviarEstoque(c, cliente(), [1, 2], {
            situacoes: new Map([[1, { ativo: true, site: true }], [2, { ativo: true, site: true }]]),
            codigos: new Map([[1, [{ mercos: '9100', padrao: true }, { mercos: '9101', padrao: false, fatorQtde: 0.5 }]], [2, [{ mercos: '9110', padrao: true }]]]),
            naFila: new Set(), setoresConfigurados: [{ setor: 1 }], setores: new Map([[1, [1, 2]], [2, [1]]]),
            estoqueReal: async (produto, setor) => (produto === 1 ? (setor === 1 ? 10 : 2.5) : -3),
        });
        expect(r.get(1)).toMatchObject({ ok: true });
        expect(r.get(2)).toMatchObject({ ok: true });
        const envio = sim.recebidos.filter((x) => x.caminho === 'ajustar_estoque_em_lote');
        expect(envio).toHaveLength(1);
        expect(envio[0].corpo).toEqual([{ produto_id: 9100, novo_saldo: 12.5 }, { produto_id: 9101, novo_saldo: 6.25 }, { produto_id: 9110, novo_saldo: -3 }]);
    });

    test('estoque recusado: erro em todos os produtos do lote', async () => {
        sim.recusar.ajustar_estoque_em_lote = 400;
        const r = await ep.enviarEstoque(c, cliente(), [1], {
            situacoes: new Map([[1, { ativo: true, site: true }]]), codigos: new Map([[1, [{ mercos: '9100', padrao: true }]]]),
            naFila: new Set(), setoresConfigurados: [{ setor: 1 }], setores: new Map([[1, [1]]]), estoqueReal: async () => 1,
        });
        delete sim.recusar.ajustar_estoque_em_lote;
        expect(r.get(1)).toMatchObject({ ok: false });
    });

    test('sem setor de estoque na integração é erro de configuração', async () => {
        await expect(ep.enviarEstoque(c, cliente(), [1], {
            situacoes: new Map([[1, { ativo: true, site: true }]]), codigos: new Map([[1, [{ mercos: '9100', padrao: true }]]]), naFila: new Set(), setoresConfigurados: [],
        })).rejects.toMatchObject({ configuracao: true });
    });

    test('preço em lote nas tabelas do site', async () => {
        const r = await ep.enviarPreco(c, cliente(), [1], {
            situacoes: new Map([[1, { ativo: true, site: true }]]), codigos: new Map([[1, [{ mercos: '9100', padrao: true }]]]), naFila: new Set(),
            tabelas: new Map([[1, 501]]), contexto: async () => new Map([[1, { indice: 1, produto: { indexado: false }, linhas: [{ TABELA: 1, PRECO: 19.999 }] }]]),
        });
        expect(r.get(1)).toMatchObject({ ok: true });
        expect(sim.recebidos.filter((x) => x.caminho === 'produtos_tabela_preco_em_lote').pop().corpo).toEqual([{ tabela_id: 501, produto_id: 9100, preco: 20 }]);
    });

    test('faturamento e título: POST devolve o código; PUT do que não existe é 404', async () => {
        const e = { filial: 1, url: c.urlBase, application_token: c.applicationToken, company_token: c.companyToken };
        const f = await cliente().enviar(e, 'POST', '/faturamento', { pedido_id: 1 });
        expect(f.id).toBeGreaterThan(0);
        await expect(cliente().enviar(e, 'PUT', `/faturamento/${f.id}`, { excluido: true })).resolves.toBeTruthy();
        await expect(cliente().enviar(e, 'PUT', '/titulos_vencidos/1', {})).rejects.toMatchObject({ statusMercos: 404 });
        const [p] = sim.dados.pedidos;
        await expect(cliente().enviar(e, 'POST', `/pedidos/${p.id}/status`, { status_id: 1 })).resolves.toBeTruthy();
    });
});
