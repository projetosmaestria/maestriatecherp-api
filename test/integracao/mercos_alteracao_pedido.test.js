/*
 * Testes da alteração do pedido enviada à Mercos (etapa 5): só o que mudou no cabeçalho, itens alterados, excluídos e
 * novos, nova tentativa sem as exclusões que a Mercos recusa, gravação da última versão e as regras de envio.
 * Cliente Mercos falso e banco simulado (opcoes.dados); nunca chama a Mercos real.
 * Rodar: npx jest test/integracao/mercos_alteracao_pedido
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const ap = require('../../services/integracao/mercos/alteracao_pedido');

const conf = (valores = {}) => ({ id: 7, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: 'http://sim', applicationToken: 'a', companyToken: 'c', valores: { enviar_alteracao_pedido: 'S', ...valores } });

const ORIGINAL = {
    id: 880, cliente_id: 5551002, data_emissao: '2026-12-18', transportadora_id: 8801, condicao_pagamento_id: 202, condicao_pagamento: '30 dias', observacoes: 'Entregar pela manhã',
    itens: [
        { id: 8800, produto_id: 9100, quantidade: 10, excluido: false },
        { id: 8801, produto_id: 9110, quantidade: 5, excluido: false },
        { id: 8802, produto_id: 9120, quantidade: 1, excluido: true },
    ],
};

function clienteFalso(respostas = {}) {
    const chamadas = [];
    let put = 0;
    return {
        chamadas,
        async enviar(empresa, metodo, caminho, corpo, opcoes) {
            chamadas.push({ metodo, caminho, corpo, opcoes });
            const r = respostas[`${metodo} ${caminho}`];
            put += 1;
            if (typeof r === 'function') return r(put);
            if (r instanceof Error) throw r;
            return { json: null, id: null };
        },
        async get(empresa, caminho, opcoes) { chamadas.push({ metodo: 'GET', caminho, opcoes }); return { id: 880, ultima: true }; },
    };
}

function base(x = {}) {
    const gravado = [];
    return {
        gravado,
        dados: {
            pedido: async () => (x.pedido === null ? null : {
                codigo: 55, externo: 880, mercos: true, situacao: 'AI', cliente: 1, emissao: '2026-12-18', transportadora: 3, forma: 4, formaNome: '30 dias',
                observacoes: 'Entregar pela manhã', temJson: true, original: ORIGINAL, ...x.pedido,
            }),
            itens: async () => x.itens || [
                { seq: 1, produto: 1, quantidade: 12, precoTabela: 20.5, unitario: 20, tabela: 2, sigla: 'SC' },
                { seq: 2, produto: 4, quantidade: 3, precoTabela: 0, unitario: 7.25, tabela: 0, sigla: 'KG' },
            ],
            codigo: async (tipo) => ({ cliente: '5551002', fornecedor: '8801', forma_pagamento: '202' }[tipo] || ''),
            produtosDosCodigos: async () => new Map([['9100', 1], ['9110', 2], ['9120', 3]]),
            codigosDoProduto: async (produto) => ({ 1: [{ mercos: '9100', sigla: 'SC' }], 4: [{ mercos: '9130', sigla: 'KG' }] }[produto] || []),
            tabelaMercos: async (t) => (t === 2 ? 501 : 0),
            gravarUltimaAlteracao: async (codigo, json) => { gravado.push({ codigo, json }); },
            ...x.dados,
        },
    };
}

describe('corpo da alteração', () => {
    test('item mantido altera, item que saiu é excluído, produto novo entra; cabeçalho igual não vai', async () => {
        const b = base();
        const c = clienteFalso();
        const r = await ap.processarAlteracao(conf(), c, 55, {}, { dados: b.dados });
        expect(r.ok).toBe(true);
        const put = c.chamadas[0];
        expect(put).toMatchObject({ metodo: 'PUT', caminho: '/pedidos/880', opcoes: { v2: true } });
        expect(put.corpo).toEqual({
            itens: [
                { id: 8800, quantidade: '12.00', preco_tabela: '20.50', tabela_preco_id: '501' },
                { id: 8801, excluido: true },
                { produto_id: 9130, quantidade: '3.00' },
            ],
        });
        expect(c.chamadas[1]).toMatchObject({ metodo: 'GET', caminho: '/pedidos/880', opcoes: { v2: true } });
        expect(JSON.parse(b.gravado[0].json)).toEqual({ id: 880, ultima: true });
    });

    test('cabeçalho alterado: cliente, data, transportadora, condição e observações', () => {
        const { corpo } = ap.corpoAlteracao(ORIGINAL, { cliente: '5551003', emissao: '2026-12-19', transportadora: '8802', condicao: '203', condicaoNome: '30/60/90 dias', observacoes: 'Nova obs' }, [], new Map());
        expect(corpo).toMatchObject({ cliente_id: 5551003, data_emissao: '2026-12-19', transportadora_id: 8802, condicao_pagamento_id: 203, condicao_pagamento: '30/60/90 dias', observacoes: 'Nova obs' });
        // sem código da Mercos no SAX: o campo não vai (o desktop mandava o cliente vazio)
        const { corpo: c2 } = ap.corpoAlteracao(ORIGINAL, { cliente: '', emissao: '2026-12-18', transportadora: '', condicao: '', condicaoNome: '30 dias', observacoes: 'Entregar pela manhã' }, [], new Map());
        expect(Object.keys(c2)).toEqual(['itens']);
    });

    test('dois itens do mesmo produto casam com itens diferentes da Mercos', () => {
        const orig = { itens: [{ id: 1, produto_id: 9100 }, { id: 2, produto_id: 9100 }] };
        const itens = [{ produto: 1, quantidade: 1, precoTabela: 1 }, { produto: 1, quantidade: 2, precoTabela: 1 }];
        const { corpo } = ap.corpoAlteracao(orig, {}, itens, new Map([['9100', 1]]));
        expect(corpo.itens.map((i) => [i.id, i.quantidade])).toEqual([[1, '1.00'], [2, '2.00']]);
    });

    test('formato do número como o desktop (0.00###)', () => {
        expect([ap.numeroMercos(3), ap.numeroMercos(2.5), ap.numeroMercos(1.23456), ap.numeroMercos(0.123456)]).toEqual(['3.00', '2.50', '1.23456', '0.12346']);
    });
});

describe('envio', () => {
    test('422 "itens não existem": tenta de novo sem as exclusões citadas', async () => {
        const b = base();
        const erro = Object.assign(new Error('Mercos (empresa 1): Os itens 8801 não existem no pedido.'), { statusMercos: 422 });
        const c = clienteFalso({ 'PUT /pedidos/880': (vez) => { if (vez === 1) throw erro; return { json: null }; } });
        const r = await ap.processarAlteracao(conf(), c, 55, {}, { dados: b.dados });
        expect(r.ok).toBe(true);
        const puts = c.chamadas.filter((x) => x.metodo === 'PUT');
        expect(puts).toHaveLength(2);
        expect(puts[1].corpo.itens.some((i) => i.excluido)).toBe(false);
    });

    test('regras: parâmetro desligado, pedido que não veio da Mercos, cancelado e produto novo sem código', async () => {
        expect(await ap.processarAlteracao(conf({ enviar_alteracao_pedido: 'N' }), clienteFalso(), 55, {}, { dados: base().dados })).toMatchObject({ nada: true });
        expect(await ap.processarAlteracao(conf(), clienteFalso(), 55, {}, { dados: base({ pedido: { temJson: false } }).dados })).toMatchObject({ nada: true });
        expect(await ap.processarAlteracao(conf(), clienteFalso(), 55, {}, { dados: base({ pedido: { situacao: 'CA' } }).dados })).toMatchObject({ nada: true });
        const sem = base({ dados: { codigosDoProduto: async () => [] } });
        const r = await ap.processarAlteracao(conf(), clienteFalso(), 55, {}, { dados: sem.dados });
        expect(r).toMatchObject({ definitivo: true });
        expect(r.mensagem).toMatch(/não têm código da Mercos/);
    });

    test('pedido que não existe mais na Mercos (404) é definitivo', async () => {
        const c = clienteFalso({ 'PUT /pedidos/880': Object.assign(new Error('não encontrado'), { statusMercos: 404 }) });
        expect(await ap.processarAlteracao(conf(), c, 55, {}, { dados: base().dados })).toMatchObject({ ok: false, definitivo: true });
    });
});
