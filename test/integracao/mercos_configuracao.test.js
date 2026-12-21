/*
 * Testes da Integração Mercos, etapa 1 (parâmetros e vínculos): conversões da configuração (cor do Delphi, fórmula do
 * estoque, "pedidos entram como", tokens cifrados e o que vai para a tela), validação dos vínculos e o simulador da
 * Mercos do demo com o cliente HTTP (tokens, páginas e 429). Nenhuma chamada sai da máquina.
 *
 * Rodar: npx jest test/integracao/mercos_configuracao
 */

const crypto = require('crypto');
const configuracao = require('../../services/integracao/mercos/configuracao');
const vinculos = require('../../services/integracao/mercos/vinculos');
const { criarCliente } = require('../../services/integracao/mercos/cliente');
const simulador = require('../../demo/mercos_simulado');

const ENV = { MERCOS_CHAVE_CRIPTOGRAFIA: crypto.createHash('sha256').update('teste-mercos').digest('hex') };

describe('configuração da Mercos', () => {
    test('cor do Delphi (BGR) ↔ #rrggbb', () => {
        expect(configuracao.corParaHex(255)).toBe('#ff0000');
        expect(configuracao.corParaHex(0)).toBe('');
        expect(configuracao.hexParaCor('#00ff00')).toBe(0x00FF00);
        expect(configuracao.hexParaCor('')).toBe(0);
        expect(configuracao.hexParaCor('azul')).toBeNull();
        expect(configuracao.corParaHex(configuracao.hexParaCor('#12ab34'))).toBe('#12ab34');
    });

    test('fórmula do estoque: lida como o desktop e gravada no formato dele', () => {
        expect(configuracao.componentesDaFormula('+funEstoqueGeral-funProdVenda-funProdOrcamentoVenda')).toEqual(['estoque_geral', 'pedido_venda', 'orcamento_venda']);
        expect(configuracao.componentesDaFormula('+funEstoqueAtual')).toEqual(['estoque_geral']);
        expect(configuracao.componentesDaFormula('')).toEqual([]);
        expect(configuracao.formulaDosComponentes(['pedido_venda', 'estoque_geral', 'transferencia']))
            .toBe('+funEstoqueGeral-funProdVenda+funMvtoTransferenciaEnt-funMvtoTransferenciaSai');
    });

    test('pedidos entram como orçamento quando qualquer coluna do desktop diz orçamento', () => {
        expect(configuracao.pedidosComo({ TIPO_PEDIDO_MERCOS: 'ORCAMENTOS', SINCRONIZAR_PEDIDOS_ORCAMENTOS: 'PEDIDO' })).toBe('ORCAMENTO');
        expect(configuracao.pedidosComo({ TIPO_PEDIDO_MERCOS: 'PEDIDOS', SINCRONIZAR_PEDIDOS_ORCAMENTOS: 'ORCAMENTO' })).toBe('ORCAMENTO');
        expect(configuracao.pedidosComo({ TIPO_PEDIDO_MERCOS: 'PEDIDOS', SINCRONIZAR_PEDIDOS_ORCAMENTOS: 'PEDIDO' })).toBe('PEDIDO');
    });

    test('tokens: os da web (cifrados) valem sobre os do desktop e nunca vão para a tela', () => {
        const cifradas = configuracao.cifrarCredenciais(1, { application_token: 'app-web', company_token: 'comp-web' }, ENV);
        expect(cifradas).not.toContain('app-web');
        const linha = {
            ID: 3, EMPRESA_ID: 1, INTEGRACAO_MERCOS: 'ATIVO', URL_MERCOS: '', APPLICATION_TOKEN_MERCOS: 'app-desk', COMPANY_TOKEN_MERCOS: 'comp-desk',
            CREDENCIAIS_WEB: cifradas, SINCRONIZAR_ESTOQUE: 'ESTOQUE_ATUAL', FORMULA_ESTOQUE: '+funEstoqueGeral', COR_PEDIDO: 255, STATUS_PEDIDO: 0,
            DATA_HORA_PEDIDO_MERCOS: '1899-12-30 00:00:00',
        };
        const conf = configuracao.montar(linha, ENV);
        expect(conf.applicationToken).toBe('app-web');
        expect(conf.tokensDoDesktop).toBe(false);
        expect(conf.urlBase).toBe(configuracao.URL_PADRAO);
        const tela = configuracao.paraTela(conf);
        expect(JSON.stringify(tela)).not.toMatch(/app-web|app-desk|comp-/);
        expect(tela).toMatchObject({ ativo: 'S', possui_application_token: true, cor_pedido: '#ff0000', status_pedido_id: null, ler_pedidos_desde: null, calculo_estoque: 'ESTOQUE_CUSTOMIZADO' });
        // Outra empresa não decifra (contexto autenticado)
        expect(() => configuracao.decifrarCredenciais(2, cifradas, ENV)).toThrow(configuracao.ErroConfiguracao);
        // Sem os da web, valem os do desktop
        const doDesktop = configuracao.montar({ ...linha, CREDENCIAIS_WEB: null }, ENV);
        expect(doDesktop).toMatchObject({ applicationToken: 'app-desk', tokensDoDesktop: true });
    });

    test('padrões da tela cobrem todos os campos do catálogo', () => {
        const p = configuracao.padraoTela(7);
        configuracao.CAMPOS.forEach((c) => expect(p).toHaveProperty(c.campo));
        expect(p).toMatchObject({ configurado: false, empresa_id: 7, ativo: 'N', processado_por: 'DESKTOP' });
    });
});

describe('vínculos com a Mercos', () => {
    test('valida empresas, marca, segmento e códigos', () => {
        const { empresas, erros } = vinculos.validar('cliente', {
            empresas: [
                { empresa_id: 1, integrar: 'S', segmento: '302', codigos: ['123', { codigo: '456' }] },
                { empresa_id: 1, integrar: 'S' },
                { empresa_id: 9, integrar: 'S' },
                { empresa_id: 2, integrar: 'X', segmento: 'abc', codigos: ['12a', '0', '77', '77'] },
            ],
        }, [1, 2]);
        expect(empresas[0]).toEqual({ empresa: 1, integrar: 'S', segmento: 302, codigos: [{ codigo: '123', unidade_id: null }, { codigo: '456', unidade_id: null }] });
        expect(erros).toEqual(expect.arrayContaining([
            'Empresa 1: repetida na lista.',
            'Empresa 9: sem a integração Mercos ou não liberada para você.',
            'Empresa 2: informe se integra (S ou N).',
            'Empresa 2: o segmento da Mercos deve ser o número do segmento.',
            'Empresa 2: o código 12a não é um código da Mercos (só números, até 20).',
            'Empresa 2: o código 0 não é um código da Mercos (só números, até 20).',
            'Empresa 2: o código 77 está repetido na lista.',
        ]));
    });

    test('produto: um código por unidade, só unidades do produto, sem marca por empresa', () => {
        const ok = vinculos.validar('produto', { empresas: [{ empresa_id: 1, codigos: [{ codigo: '10', unidade_id: 13 }, { codigo: '11', unidade_id: 14 }] }] }, [1], [13, 14]);
        expect(ok.erros).toEqual([]);
        expect(ok.empresas[0]).toMatchObject({ integrar: 'N', codigos: [{ codigo: '10', unidade_id: 13 }, { codigo: '11', unidade_id: 14 }] });
        const ruim = vinculos.validar('produto', { empresas: [{ empresa_id: 1, codigos: [{ codigo: '10', unidade_id: 13 }, { codigo: '11', unidade_id: 13 }, { codigo: '12' }, { codigo: '13', unidade_id: 99 }] }] }, [1], [13]);
        expect(ruim.erros).toEqual([
            'Empresa 1: mais de um código para a mesma unidade de medida (um código da Mercos por unidade).',
            'Empresa 1: escolha a unidade de medida do código 12.',
            'Empresa 1: a unidade do código 13 não é uma unidade do produto.',
        ]);
    });

    test('lista de empresas obrigatória', () => {
        expect(vinculos.validar('status', {}, [1]).erros).toHaveLength(1);
    });

    test('log: rótulos por empresa e código com a sigla da unidade', () => {
        const mapa = new Map([[1, { integrar: 'N', segmento: null, codigos: [{ codigo: '10', unidade_id: 13 }] }]]);
        const { valores, rotulos } = vinculos.paraLog('produto', mapa, new Map([[1, 'Matriz']]), new Map([[13, 'SC']]));
        expect(valores).toEqual({ e1_codigos: '10 (SC)' });
        expect(rotulos).toEqual({ e1_codigos: 'Mercos (Matriz): códigos na Mercos' });
    });
});

describe('simulador da Mercos (demo) com o cliente HTTP', () => {
    let sim;
    let empresa;
    beforeAll(async () => {
        sim = simulador.criar();
        const porta = await sim.ouvir(0);
        empresa = { filial: 1, url: `http://127.0.0.1:${porta}/api/v1`, application_token: simulador.TOKENS.application, company_token: simulador.TOKENS.company };
    });
    afterAll(() => sim.fechar());

    test('lê as formas de pagamento com os tokens', async () => {
        const lista = await criarCliente({ esperar: async () => {} }).get(empresa, '/formas_pagamento');
        expect(lista.map((x) => x.nome)).toContain('PIX');
    });

    test('tokens errados → 401 com a mensagem dos tokens', async () => {
        await expect(criarCliente({ esperar: async () => {} }).get({ ...empresa, company_token: 'outro' }, '/segmentos'))
            .rejects.toMatchObject({ message: expect.stringContaining('tokens de acesso') });
    });

    test('paginação: lê todas as páginas pelo alterado_apos', async () => {
        sim.dados.produtos = Array.from({ length: 120 }, (_, i) => ({ id: i + 1, nome: `P${i}`, excluido: false, ultima_alteracao: `2026-12-01 10:${String(Math.floor(i / 2)).padStart(2, '0')}:00` }));
        const { registros, incompleta } = await criarCliente({ esperar: async () => {} }).listar(empresa, '/produtos');
        expect(incompleta).toBe(false);
        expect(registros).toHaveLength(120);
    });
});
