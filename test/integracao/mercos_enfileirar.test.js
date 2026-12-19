const enfileirar = require('../../services/integracao/mercos/enfileirar');
const fila = require('../../services/integracao/mercos/fila');
const retorno = require('../../services/integracao/mercos/retorno');
const produto = require('../../services/integracao/mercos/cadastros_produto');
const venda = require('../../services/integracao/mercos/cadastros_venda');

jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo' }));

describe('pendências dos cadastros gravados na web (etapa 4)', () => {
    test('prioridades iguais às do desktop e às dos envios', () => {
        for (const [o, p] of Object.entries(retorno.PRIORIDADES)) expect(enfileirar.PRIORIDADES[o]).toBe(p);
        for (const [o, p] of Object.entries(produto.PRIORIDADES || {})) expect(enfileirar.PRIORIDADES[o]).toBe(p);
        expect(enfileirar.PRIORIDADES.FORNECEDOR).toBe(1);
        expect(enfileirar.PRIORIDADES.CLIENTE).toBe(5);
        expect(enfileirar.PRIORIDADES.STATUS).toBe(19);
    });

    test('todo objeto da web tem prioridade e quem envie', () => {
        const processadores = { ...produto.PROCESSADORES, ...venda.PROCESSADORES };
        for (const o of fila.OBJETOS_WEB) {
            expect(enfileirar.PRIORIDADES[o]).toBeGreaterThan(0);
            if (!['ESTOQUE_PRODUTO', 'PRECO_PRODUTO', 'STATUS_PEDIDO', 'NOTA_FISCAL', 'CONTA_RECEBER'].includes(o)) expect(typeof processadores[o]).toBe('function');
        }
        // seguem com o desktop até a etapa 5
        for (const o of ['FOTO_PRODUTO', 'PRECO_PROMOCIONAL', 'ALTERACAO_PEDIDO_VENDA']) expect(fila.OBJETOS_WEB).not.toContain(o);
    });

    test('regras do desktop ao enfileirar', () => {
        const p = enfileirar.selecao('PRODUTO');
        expect(p).toMatch(/SINCRONIZAR_SITE_MERCOS = 'S'/);
        expect(p).toMatch(/INTEGRAR_PRODUTOS/);
        expect(p).toMatch(/DESTACAR/);
        const t = enfileirar.selecao('TABELA_PRECO');
        expect(t).toMatch(/t\.SITE/);
        expect(t).not.toMatch(/SINCRONIZAR_SITE_MERCOS/); // a tabela só olha a marca "Site"
        const c = enfileirar.selecao('CLIENTE');
        expect(c).toMatch(/demo_publico\.cliente_mercos_filial/);
        expect(c).toMatch(/INTEGRAR_MERCOS = 'S'/);
        expect(enfileirar.selecao('STATUS')).toMatch(/status_mercos_filial f ON .*f\.STATUS_ID IN \(:ids\)/s);
        expect(enfileirar.selecao('CLIENTE', { todos: true })).not.toMatch(/:ids/);
        expect(() => enfileirar.selecao('FOTO_PRODUTO')).toThrow();
    });

    test('cargas: objetos com regra e enviados pela web', () => {
        for (const c of Object.values(enfileirar.CARGAS)) {
            for (const o of c.objetos) {
                expect(fila.OBJETOS_WEB).toContain(o);
                expect(() => enfileirar.selecaoCarga(o)).not.toThrow();
                expect(enfileirar.selecaoCarga(o)).toMatch(/:empresa/);
            }
        }
        expect(enfileirar.selecaoCarga('ESTOQUE_PRODUTO')).toMatch(/GROUP BY ps\.PRODUTO/);
    });

    test('tipo da tela de vínculos → objeto da fila', () => {
        expect(enfileirar.OBJETO_DO_TIPO.forma_pagamento).toBe('CONDICAO_PAGAMENTO');
        expect(enfileirar.OBJETO_DO_TIPO.tipo_recebimento).toBe('TIPO_RECEBIMENTO');
    });
});
