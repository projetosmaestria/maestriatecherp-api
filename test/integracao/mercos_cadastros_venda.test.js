/*
 * Testes do envio dos cadastros de venda à Mercos (etapa 4): corpos como o desktop (integrarCliente,
 * integrarTransportadora...), POST x PUT pelos códigos da empresa, exclusão pelo código em VALOR, ligações do cliente
 * (tabelas, condições e vendedor) e as regras de "nada a enviar"/"aguardar". Cliente Mercos falso e dados injetados
 * (opcoes.dados): não toca no banco nem chama a Mercos. As consultas foram conferidas no banco demo.
 * Rodar: npx jest test/integracao/mercos_cadastros_venda
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const cv = require('../../services/integracao/mercos/cadastros_venda');

const conf = (valores = {}) => ({
    empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: 'http://sim', applicationToken: 'a', companyToken: 'c',
    valores: { somente_site: 'S', bloquear_vencidos: 'N', enviar_vinculo_vendedor: 'N', ...valores },
});

/** Cliente Mercos falso: registra as chamadas; respostas por "METODO caminho". */
function clienteFalso({ ids = {}, erros = {}, lidos = {} } = {}) {
    const chamadas = [];
    const erro = (chave) => {
        const s = erros[chave];
        if (!s) return;
        const e = new Error(`Mercos: erro ${s}`); e.statusMercos = s; throw e;
    };
    return {
        chamadas,
        async get(empresa, caminho) { chamadas.push({ metodo: 'GET', caminho }); erro(`GET ${caminho}`); return lidos[caminho] || {}; },
        async enviar(empresa, metodo, caminho, corpo) {
            chamadas.push({ metodo, caminho, corpo });
            erro(`${metodo} ${caminho}`);
            return { json: null, id: metodo === 'POST' ? (caminho in ids ? ids[caminho] : 770001) : null };
        },
    };
}

/** Dados falsos: registros, códigos, marcas por empresa etc. */
function dadosFalsos(x = {}) {
    const salvos = [];
    return {
        salvos,
        dados: {
            registro: async (objeto, id) => (x.registros || {})[`${objeto}:${id}`] || null,
            codigos: async (objeto, id) => (x.codigos || {})[`${objeto}:${id}`] || [],
            filial: async (objeto, id) => ({ integrar: (x.marcados || []).includes(`${objeto}:${id}`), segmento: x.segmento || 0 }),
            salvarCodigo: async (objeto, id, empresa, m) => { salvos.push({ objeto, id, empresa, m }); },
            titulosVencidos: async () => x.vencidos || 0,
            tabelasDoCliente: async () => x.tabelas || [],
            formasDoCliente: async () => x.formas || [],
            vendedorDoCliente: async () => x.vendedor || 0,
            naFila: async (objeto, id) => (x.naFila || []).includes(`${objeto}:${id}`),
        },
    };
}

const CLIENTE = {
    CODIGO: 7, NOME: 'Heloísa "Zanella"', APELIDO: 'Heloísa', CPF: '293.337.334-34', RG: '6.310.792-1', SUFRAMA: '', OBSERVACOES: 'linha 1\r\nlinha 2', BLOQUEADO: 'N',
    EMAIL: 'a@exemplo.com.br; b@exemplo.com.br,invalido', EMAIL_FISCAL: 'A@exemplo.com.br', CELULAR: '(44) 99528-2535', TELEFONE_COM: '(00)0000-0000', TELEFONE_RES: '(44) 3177-9401',
    ENDERECO: 'Rua das Hortênsias', NUMERO: '539', COMPLEMENTO: '', BAIRRO: 'Zona 1', CEP: '87268-641', CIDADE: 'Cianorte', ESTADO: 'PR',
    ENDERECO_C: 'Av. Brasil', NUMERO_C: '10', COMPLEMENTO_C: 'Sala 2', BAIRRO_C: 'Centro', CEP_C: '87200-000', CIDADE_C: 'Cianorte', ESTADO_C: 'PR',
    ENDERECO_E: 'Rua do Depósito', NUMERO_E: '5', COMPLEMENTO_E: '', BAIRRO_E: 'Industrial', CEP_E: '87201-000', CIDADE_E: 'Cianorte', ESTADO_E: 'PR',
};

describe('corpos (como o desktop)', () => {
    test('cliente: dados, endereço principal e adicionais, e-mails e telefones válidos', () => {
        const c = cv.corpoCliente(CLIENTE, { segmento: 301, bloqueado: true });
        expect(c).toMatchObject({
            razao_social: 'Heloísa "Zanella"', nome_fantasia: 'Heloísa', tipo: 'F', cnpj: '29333733434', inscricao_estadual: '6.310.792-1',
            observacao: 'linha 1 linha 2', bloqueado_b2b: 'true', segmento_id: 301, rua: 'Rua das Hortênsias', numero: '539', cep: '87268-641', cidade: 'Cianorte', estado: 'PR',
        });
        expect(c.emails).toEqual([{ email: 'a@exemplo.com.br' }, { email: 'b@exemplo.com.br' }]);
        expect(c.telefones).toEqual([{ numero: '(44) 99528-2535' }, { numero: '(44) 3177-9401' }]);
        expect(c.enderecos_adicionais.map((e) => e.endereco)).toEqual(['Av. Brasil', 'Rua do Depósito']);
        // o JSON sai válido mesmo com aspas no nome (o desktop concatenava texto)
        expect(JSON.parse(JSON.stringify(c)).razao_social).toBe('Heloísa "Zanella"');
    });

    test('cliente sem endereço principal usa o de cobrança; pessoa jurídica; sem segmento', () => {
        const c = cv.corpoCliente({ ...CLIENTE, CPF: '12.345.678/0001-90', ENDERECO: '', ENDERECO_E: '' }, {});
        expect(c.tipo).toBe('J');
        expect(c.rua).toBe('Av. Brasil');
        expect(c.segmento_id).toBeUndefined();
        expect(c.enderecos_adicionais).toBeUndefined();
        expect(c.bloqueado_b2b).toBe('false');
    });

    test('transportadora, nomes e exclusão', () => {
        expect(cv.corpoTransportadora({ NOME_FANTASIA: 'Rápido Sul', CIDADE: 'Maringá', ESTADO: 'PR', OBSERVACOES: '', TELEFONE: '(44) 3016-9110', FAX: '', CELULAR: '', TOLL_FREE: '0800 123' }))
            .toEqual({ nome: 'Rápido Sul', cidade: 'Maringá', estado: 'PR', informacoes_adicionais: '', telefones: [{ numero: '(44) 3016-9110' }, { numero: '0800 123' }] });
        expect(cv.corpoNome('CONDICAO_PAGAMENTO', { DESCRICAO: '30/60 dias' })).toEqual({ nome: '30/60 dias', valor_minimo: '0' });
        expect(cv.corpoNome('STATUS', { DESCRICAO: 'Separado' })).toEqual({ nome: 'Separado' });
        expect(cv.corpoExclusao('CONDICAO_PAGAMENTO', { nome: 'X', valor_minimo: 50.5, id: 1 })).toEqual({ nome: 'X', valor_minimo: '50.5', excluido: true });
        expect(cv.corpoExclusao('CLIENTE', { razao_social: 'R', nome_fantasia: 'F', tipo: 'J' })).toEqual({ nome_fantasia: 'F', razao_social: 'R', tipo: 'J', excluido: true });
    });
});

describe('envio dos cadastros', () => {
    const P = cv.PROCESSADORES;

    test('sem código na empresa: POST e grava o código devolvido', async () => {
        const f = dadosFalsos({ registros: { 'CLIENTE:7': CLIENTE }, marcados: ['CLIENTE:7'], segmento: 301 });
        const http = clienteFalso({ ids: { '/clientes': 990001 } });
        const r = await P.CLIENTE(conf(), http, 7, {}, f);
        expect(r.ok).toBe(true);
        expect(http.chamadas).toHaveLength(1);
        expect(http.chamadas[0]).toMatchObject({ metodo: 'POST', caminho: '/clientes' });
        expect(http.chamadas[0].corpo.segmento_id).toBe(301);
        expect(f.salvos).toEqual([{ objeto: 'CLIENTE', id: 7, empresa: 1, m: '990001' }]);
    });

    test('com códigos: PUT em cada um, sem gravar', async () => {
        const f = dadosFalsos({ registros: { 'STATUS:3': { CODIGO: 3, DESCRICAO: 'Separado' } }, marcados: ['STATUS:3'], codigos: { 'STATUS:3': ['7001', '7002'] } });
        const http = clienteFalso();
        const r = await P.STATUS(conf(), http, 3, {}, f);
        expect(r.ok).toBe(true);
        expect(http.chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual(['PUT /pedidos/status/7001', 'PUT /pedidos/status/7002']);
        expect(f.salvos).toEqual([]);
    });

    test('recursos de cada tipo', async () => {
        const casos = [['FORNECEDOR', '/transportadoras', { NOME_FANTASIA: 'T' }], ['CONDICAO_PAGAMENTO', '/condicoes_pagamento', { DESCRICAO: 'À vista' }],
            ['TIPO_RECEBIMENTO', '/formas_pagamento', { DESCRICAO: 'Boleto' }], ['TIPO_PEDIDO', '/pedidos/tipo', { DESCRICAO: 'Venda' }]];
        for (const [objeto, caminho, reg] of casos) {
            const f = dadosFalsos({ registros: { [`${objeto}:1`]: reg }, marcados: [`${objeto}:1`] });
            const http = clienteFalso();
            expect((await P[objeto](conf(), http, 1, {}, f)).ok).toBe(true);
            expect(http.chamadas[0]).toMatchObject({ metodo: 'POST', caminho });
        }
    });

    test('nada a enviar: somente "Site" desligado, não marcado na empresa, registro excluído', async () => {
        const f = dadosFalsos({ registros: { 'CLIENTE:7': CLIENTE }, marcados: ['CLIENTE:7'] });
        const http = clienteFalso();
        expect((await P.CLIENTE(conf({ somente_site: 'N' }), http, 7, {}, f)).nada).toBe(true);
        expect((await P.CLIENTE(conf(), http, 7, {}, dadosFalsos({ registros: { 'CLIENTE:7': CLIENTE } }))).nada).toBe(true);
        expect((await P.CLIENTE(conf(), http, 8, {}, f)).nada).toBe(true);
        expect(http.chamadas).toHaveLength(0);
    });

    test('cliente bloqueado na Mercos pelos títulos vencidos (com o parâmetro)', async () => {
        const f = dadosFalsos({ registros: { 'CLIENTE:7': CLIENTE }, marcados: ['CLIENTE:7'], vencidos: 2 });
        const http = clienteFalso();
        await P.CLIENTE(conf({ bloquear_vencidos: 'S' }), http, 7, {}, f);
        await P.CLIENTE(conf({ bloquear_vencidos: 'N' }), http, 7, {}, f);
        expect(http.chamadas.map((c) => c.corpo.bloqueado_b2b)).toEqual(['true', 'false']);
    });

    test('criado sem o código devolvido: erro definitivo (nova tentativa duplicaria lá)', async () => {
        const f = dadosFalsos({ registros: { 'STATUS:3': { DESCRICAO: 'X' } }, marcados: ['STATUS:3'] });
        const r = await P.STATUS(conf(), clienteFalso({ ids: { '/pedidos/status': null } }), 3, {}, f);
        expect(r).toMatchObject({ ok: false, definitivo: true });
        expect(f.salvos).toEqual([]);
    });

    test('erro da Mercos: nova tentativa; 404 no PUT: definitivo', async () => {
        const f = dadosFalsos({ registros: { 'STATUS:3': { DESCRICAO: 'X' } }, marcados: ['STATUS:3'], codigos: { 'STATUS:3': ['7001'] } });
        const r500 = await P.STATUS(conf(), clienteFalso({ erros: { 'PUT /pedidos/status/7001': 500 } }), 3, {}, f);
        expect(r500.ok).toBe(false);
        expect(r500.definitivo).toBeUndefined();
        const r404 = await P.STATUS(conf(), clienteFalso({ erros: { 'PUT /pedidos/status/7001': 404 } }), 3, {}, f);
        expect(r404).toMatchObject({ ok: false, definitivo: true });
    });
});

describe('exclusão (VALOR = código da Mercos)', () => {
    const P = cv.PROCESSADORES;

    test('lê o registro na Mercos e devolve com excluido, sem depender do MaestriaTech', async () => {
        const http = clienteFalso({ lidos: { '/transportadoras/8801': { id: 8801, nome: 'Rápido', cidade: 'Maringá', estado: 'PR', informacoes_adicionais: '' } } });
        const r = await P.FORNECEDOR(conf({ somente_site: 'N' }), http, 99, { valor: '8801' }, dadosFalsos());
        expect(r.ok).toBe(true);
        expect(http.chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual(['GET /transportadoras/8801', 'PUT /transportadoras/8801']);
        expect(http.chamadas[1].corpo).toEqual({ nome: 'Rápido', cidade: 'Maringá', estado: 'PR', informacoes_adicionais: '', excluido: true });
    });

    test('já excluído ou inexistente na Mercos: nada a fazer', async () => {
        const ja = clienteFalso({ lidos: { '/clientes/5': { excluido: true } } });
        expect((await P.CLIENTE(conf(), ja, 1, { valor: '5' }, dadosFalsos())).nada).toBe(true);
        const sem = clienteFalso({ erros: { 'GET /clientes/5': 404 } });
        expect((await P.CLIENTE(conf(), sem, 1, { valor: '5' }, dadosFalsos())).nada).toBe(true);
        expect([...ja.chamadas, ...sem.chamadas].filter((c) => c.metodo === 'PUT')).toHaveLength(0);
    });
});

describe('ligações do cliente', () => {
    const P = cv.PROCESSADORES;
    const base = (x = {}) => dadosFalsos({ registros: { 'CLIENTE:7': CLIENTE }, marcados: ['CLIENTE:7'], codigos: { 'CLIENTE:7': ['5551000'] }, ...x });

    test('tabelas de preço: as do cliente com código; sem tabela, liberar todas', async () => {
        let http = clienteFalso();
        await P.TABELA_PRECO_CLIENTE(conf(), http, 7, {}, base({ tabelas: [{ tabela: 1, mercos: 501 }, { tabela: 2, mercos: 0 }] }));
        expect(http.chamadas[0]).toEqual({ metodo: 'POST', caminho: '/clientes_tabela_preco', corpo: { cliente_id: 5551000, tabelas_liberadas: [501] } });
        http = clienteFalso();
        await P.TABELA_PRECO_CLIENTE(conf(), http, 7, {}, base());
        expect(http.chamadas[0]).toEqual({ metodo: 'POST', caminho: '/clientes_tabela_preco/liberar_todas', corpo: { cliente_id: 5551000 } });
    });

    test('condições de pagamento: só as formas com código; nenhuma, liberar todas', async () => {
        let http = clienteFalso();
        await P.CONDICAO_PAGAMENTO_CLIENTE(conf(), http, 7, {}, base({ formas: [{ forma: 1, mercos: 201 }, { forma: 3, mercos: 0 }] }));
        expect(http.chamadas[0]).toEqual({ metodo: 'POST', caminho: '/clientes_condicoes_pagamento', corpo: { cliente_id: 5551000, condicoes_pagamento_liberadas: [201] } });
        http = clienteFalso();
        await P.CONDICAO_PAGAMENTO_CLIENTE(conf(), http, 7, {}, base({ formas: [{ forma: 3, mercos: 0 }] }));
        expect(http.chamadas[0].caminho).toBe('/clientes_condicoes_pagamento/liberar_todas');
    });

    test('vendedor: retira o anterior e libera o atual; parâmetro "não limitar" marcado: nada', async () => {
        const http = clienteFalso();
        const r = await P.VENDEDOR_USUARIO_CLIENTE(conf(), http, 7, { valor: '40' }, base({ vendedor: 41 }));
        expect(r.ok).toBe(true);
        expect(http.chamadas.map((c) => c.corpo)).toEqual([
            { cliente_id: 5551000, usuario_id: 40, liberado: false }, { cliente_id: 5551000, usuario_id: 41, liberado: true },
        ]);
        const sem = clienteFalso();
        expect((await P.VENDEDOR_USUARIO_CLIENTE(conf({ enviar_vinculo_vendedor: 'S' }), sem, 7, {}, base({ vendedor: 41 }))).nada).toBe(true);
        expect(sem.chamadas).toHaveLength(0);
    });

    test('cliente ainda sem código: aguarda o CLIENTE na fila; fora da fila não vai', async () => {
        const semCodigo = (x) => base({ codigos: {}, ...x });
        const aguarda = await P.TABELA_PRECO_CLIENTE(conf(), clienteFalso(), 7, {}, semCodigo({ naFila: ['CLIENTE:7'] }));
        expect(aguarda).toMatchObject({ ok: false, aguardar: true });
        expect(await P.CONDICAO_PAGAMENTO_CLIENTE(conf(), clienteFalso(), 7, {}, semCodigo())).toMatchObject({ ok: false, definitivo: true });
        // vendedor sem cliente na Mercos: o desktop não envia nada
        expect((await P.VENDEDOR_USUARIO_CLIENTE(conf(), clienteFalso(), 7, {}, semCodigo({ vendedor: 41 }))).nada).toBe(true);
    });
});
