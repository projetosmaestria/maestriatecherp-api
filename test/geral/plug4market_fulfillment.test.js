/*
 * Xkey Marketplace — etapa 5: pedidos já faturados no marketplace (fulfillment) e faturamento automático pelo "Faturamento por
 * canal" (sem banco; o marketplace é o simulador demo/plug4market_simulado.js, com a nota e o XML fictícios):
 *   nota do marketplace (chave, número, CNPJ emitente, protocolo, ambiente, data local), leituras dos faturados/enviados/
 *   entregues, linha do canal (fulfillment, CNPJ do emitente), faturamento em modo integração (aceita o fulfillment, número do
 *   marketplace, separação completa), "Faturar e receber" (chave, protocolo e XML na nota; a nota não volta ao marketplace),
 *   falhas como aviso (tabelas do desktop + sino com a opção ligada), pedido que chega faturado sem linha do canal (fica
 *   aprovado, com aviso), "Reprocessar" refaz o faturamento e o fulfillment do Mercado Livre que volta faturado.
 * Rodar: npx jest test/geral/plug4market_fulfillment.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, o = {}) => {
    executadas.push({ sql, repl: o.replacements || {} });
    const r = regras.find(([p]) => p.test(sql));
    if (!r) return [];
    return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
    transaction: jest.fn(async (fn) => (typeof fn === 'function' ? fn('TX') : { commit: async () => {} })),
    query: jest.fn(async (sql, o = {}) => responder(sql, o)),
    // models carregados pelo faturamento (não usados: o faturar é injetado nos testes)
    define: jest.fn(() => new Proxy({}, { get: (alvo, k) => (k === 'rawAttributes' ? {} : jest.fn()) })),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/integracao/plug4market/log', () => ({ registrar: jest.fn() }));

const auditoria = require('../../utils/auditoria');
const pedidos = require('../../services/integracao/plug4market/pedidos');
const fat = require('../../services/integracao/plug4market/faturamento');
const configuracao = require('../../services/integracao/plug4market/configuracao');
const gravacaoFaturar = require('../../services/vendas/faturar_pedido/gravacao');
const simulador = require('../../demo/plug4market_simulado');

const conf = (extra = {}) => ({
    id: 10, empresaId: 1, ativo: true, processadoPor: 'WEB', gravarComo: 'PEDIDO', enderecoPedido: 'ENTREGA', modalidadeFrete: 'C',
    flags: { sincronizar_pedidos: true, sincronizar_fulfillment: true, aviso_faturamento_fulfillment: true, ...(extra.flags || {}) },
    codigos: { vendedor_padrao_id: 0, tipo_recebimento_pedido_id: 1, transportador_padrao_id: 3, status_pedido_fulfillment_id: 8, ...(extra.codigos || {}) },
});
const faturado = (extra = {}) => ({ ...simulador.montarPedido(14, { status: 'INVOICED', fulfillment: true, canal: { id: '4', nome: 'Magalu' } }), ...extra });
const REGRA = { id: 3, empresa: 1, transacao: 50, serie: 7, plano: 0, faturar: 'FATURAR_RECEBER', buscar_cnpj: 'S', canal_nome: 'Magalu' };

beforeEach(() => {
    jest.clearAllMocks();
    regras.length = 0;
    executadas.length = 0;
    // A base de teste tem a coluna BUSCAR_CNPJ_EMPRESA
    regras.push([/information_schema\.COLUMNS WHERE TABLE_SCHEMA = :banco\s+AND TABLE_NAME = 'faturamento_pedido_plug4market'/, [{ qtd: 1 }]]);
});

// ------------------------------------------------------------------------------------------------ nota e leituras

describe('Nota do marketplace e leituras', () => {
    test('nota do simulador: chave de 44 dígitos, número, CNPJ emitente, protocolo, homologação e data local do XML', () => {
        const nf = fat.notaDoMarketplace(faturado());
        expect(nf.chave).toMatch(/^\d{44}$/);
        expect(nf.chave.slice(6, 20)).toBe(simulador.LOJAS[0]);
        expect(nf).toMatchObject({ numero: 880014, serie: '1', cnpjEmitente: simulador.LOJAS[0], ambiente: 2 });
        expect(nf.protocolo).toMatch(/^\d{15}$/);
        expect(nf.emissao.hora).toMatch(/^\d{2}:\d{2}:\d{2}$/);
        expect(fat.notaDoMarketplace({ invoices: [] })).toBeNull();
        // nfeDate em UTC vira horário de Brasília
        expect(fat.dataHora('2026-12-19T12:30:00Z')).toEqual({ data: '2026-12-19', hora: '09:30:00' });
        expect(fat.dataHora('2026-12-19T12:30:00-03:00')).toEqual({ data: '2026-12-19', hora: '12:30:00' });
    });

    test('com "Importar pedidos fulfillment faturados": lê faturados, enviados e entregues ainda não integrados, antes dos cancelados', () => {
        const l = pedidos.leituras({ ...conf(), flags: { sincronizar_pedidos: true, sincronizar_fulfillment: true, sincronizar_cancelados: true } }, new Date('2026-12-19T12:00:00Z'));
        expect(l.map((x) => x.status)).toEqual(['APPROVED', 'INVOICED', 'SHIPPED', 'COMPLETED', 'CANCELED']);
        expect(l[1].query).toEqual({ integratedStore: 'False' });
        expect(pedidos.leituras({ ...conf(), flags: { sincronizar_pedidos: true } }).map((x) => x.status)).toEqual(['APPROVED']);
        expect(pedidos.situacaoNova(conf(), 'INVOICED')).toBe('AI');
        expect(pedidos.situacaoNova({ ...conf(), gravarComo: 'ORCAMENTO' }, 'SHIPPED')).toBe('AI');
    });

    test('fulfillment: só OrderType 1 com a opção ligada; Magalu, B2W e Mercado Livre marcam a coluna do pedido', () => {
        expect(fat.ehFulfillment(conf(), { OrderType: 1 })).toBe(true);
        expect(fat.ehFulfillment(conf(), { OrderType: 0 })).toBe(false);
        expect(fat.ehFulfillment({ ...conf(), flags: { sincronizar_fulfillment: false } }, { OrderType: 1 })).toBe(false);
        expect(fat.FULFILLMENT_DO_CANAL).toEqual({ 4: 'MAGALU_FULFILLMENT', 6: 'B2W_FULFILLMENT', 7: 'MERCADOLIVRE_FULFILLMENT' });
    });

    test('nota do marketplace: o número dela em qualquer série, sem mexer no último número; número repetido na série → 409', async () => {
        const nucleo = require('../../services/financeiro/nota_nucleo');
        regras.push([/FROM teste_principal\.series WHERE CODIGO = :serie FOR UPDATE/, [{ CODIGO: 7, NOME: 'NF', NUM_AUTO: '0', ULT_NF: 21, REPETIR: 'NAO' }]]);
        expect(await nucleo.numeroDaSerie({ serie: 7, informado: 5014, forcarInformado: true }, { transaction: 'TX' })).toMatchObject({ numero: 5014 });
        expect(executadas.some((e) => /UPDATE teste_principal\.series SET ULT_NF/.test(e.sql))).toBe(false);
        // sem forçar, a série automática segue o próximo número
        expect((await nucleo.numeroDaSerie({ serie: 7, informado: 5014 }, { transaction: 'TX' })).numero).toBe(22);
        regras.unshift([/FROM teste_principal\.cad_nf WHERE SERIE = :serie AND NUMERO_NF = :numero/, [{ CODIGO: 1 }]]);
        await expect(nucleo.numeroDaSerie({ serie: 7, informado: 5014, forcarInformado: true }, { transaction: 'TX' })).rejects.toThrow(/Já existe um faturamento na série NF com o número 5014/);
    });

    test('faturamento em modo integração aceita o pedido fulfillment; o faturamento da tela continua recusando', () => {
        const p = { TIPO: '1', SITUACAO: 'AI', MAGALU_FULFILLMENT: 'S' };
        expect(gravacaoFaturar.conferirSituacao(p, '')).toEqual([expect.stringMatching(/fulfillment/)]);
        expect(gravacaoFaturar.conferirSituacao(p, '', { integracao: true })).toEqual([]);
    });
});

// ------------------------------------------------------------------------------------------------ linha do canal

describe('Faturamento por canal', () => {
    test('linha pelo canal do marketplace, fulfillment e CNPJ do emitente (a da empresa do CNPJ primeiro)', async () => {
        regras.push([/FROM teste_principal\.faturamento_pedido_plug4market f\s+JOIN teste_principal\.canais_vendas_plug4market/, [REGRA]]);
        const r = await fat.regraDoCanal(conf(), { canal: 4, fulfillment: true, empresaEmitente: 2, filialPedido: 1 });
        expect(r).toMatchObject({ id: 3, empresa: 1, transacao: 50, serie: 7, faturar: 'FATURAR_RECEBER', buscarCnpj: true });
        const q = executadas.find((e) => /faturamento_pedido_plug4market f\s+JOIN/.test(e.sql));
        expect(q.sql).toMatch(/BUSCAR_CNPJ_EMPRESA/);
        expect(q.repl).toMatchObject({ integracao: 10, canal: 4, fulfillment: 'S', emitente: 2, filial: 1 });
    });

    test('empresa pelo CNPJ sem formatação; CNPJ inválido nem consulta', async () => {
        regras.push([/FROM teste_principal\.empresas/, (r) => (r.cnpj === '11222333000181' ? [{ filial: 1 }] : [])]);
        expect(await fat.empresaDoCnpj('11.222.333/0001-81')).toBe(1);
        expect(await fat.empresaDoCnpj('123')).toBe(0);
    });
});

// ------------------------------------------------------------------------------------------------ faturar

describe('Faturar o pedido importado', () => {
    function banco({ situacao = 'AI', regra = REGRA, destinatarios = [{ usuario: 5 }] } = {}) {
        regras.push([/FROM teste_principal\.cad_orca WHERE CODIGO = :codigo/, [{ codigo: 700, situacao, filial: 1, canal: 4 }]]);
        regras.push([/FROM teste_principal\.faturamento_pedido_plug4market f\s+JOIN/, regra ? [regra] : []]);
        regras.push([/FROM teste_publico\.cad_vend v/, destinatarios]);
    }
    const notaFaturada = { nota: 900, numero: 5014, serie: { codigo: 7, nome: 'Marketplace' }, avisos: [] };

    test('"Faturar e receber": modo integração com o número do marketplace, separação completa, chave/protocolo/XML na nota e sem reenviar a nota', async () => {
        banco();
        const faturar = jest.fn(async () => notaFaturada);
        const nf = fat.notaDoMarketplace(faturado());
        const r = await fat.faturarPedido(conf(), 700, { nota: nf, fulfillment: true, empresaEmitente: 1, numero: '900014', faturar });
        expect(r).toMatchObject({ resultado: 'faturado', nota: 900, numero: 5014, pendencias: [] });
        expect(faturar).toHaveBeenCalledWith([700], expect.objectContaining({ transacao: 50, serie: 7, numero_nf_externo: 880014, atualizar_situacao: true }), expect.objectContaining({ integracao: true }));
        expect(executadas.some((e) => /UPDATE teste_principal\.pro_orca SET QTDE_SEPARADA = GREATEST/.test(e.sql))).toBe(true);
        expect(executadas.some((e) => /UPDATE teste_principal\.cad_orca SET SIT_SEPAR = 'I'/.test(e.sql))).toBe(true);
        const cab = executadas.find((e) => /UPDATE teste_principal\.cad_nf SET/.test(e.sql));
        expect(cab.repl).toMatchObject({ CHAVE_NFE: nf.chave, SITUACAO_NFE: 'A', PROTOCOLO_NFE: Number(nf.protocolo), AMBIENTE_NFE: 2, DATA_EMISSAO: nf.emissao.data, DATA_SAIDA_ENTRADA: nf.emissao.data, HORA_SAIDA_ENTRADA: nf.emissao.hora, __nota: 900 });
        expect(executadas.find((e) => /INSERT INTO teste_principal\.xml_fatur/.test(e.sql)).repl.xml).toMatch(/<nfeProc/);
        expect(executadas.find((e) => /SET RETORNO_NOTA_ID = GREATEST/.test(e.sql)).repl).toEqual({ nota: 900, pedido: 700 });
        expect(executadas.some((e) => /aviso_(pedido|nota_fiscal)_fulfillment/.test(e.sql))).toBe(false);
    });

    test('a linha é de outra empresa: o pedido passa para a empresa da linha antes de faturar', async () => {
        banco({ regra: { ...REGRA, empresa: 2, buscar_cnpj: 'N', faturar: 'FATURAR' } });
        await fat.faturarPedido(conf(), 700, { nota: null, faturar: jest.fn(async () => notaFaturada) });
        expect(executadas.find((e) => /SET SIT_SEPAR = 'I', FILIAL = :empresa/.test(e.sql)).repl).toEqual({ codigo: 700, empresa: 2 });
    });

    test('"somente faturar" e "faturar e transmitir" usam o número da própria série, não o da nota do marketplace', async () => {
        for (const modo of ['FATURAR', 'FATURAR_TRANSMITIR']) {
            regras.length = 0;
            banco({ regra: { ...REGRA, faturar: modo } });
            const faturar = jest.fn(async () => notaFaturada);
            await fat.faturarPedido(conf(), 700, { nota: fat.notaDoMarketplace(faturado()), fulfillment: true, empresaEmitente: 1, faturar, transmitir: async () => ({}) }).catch(() => {});
            expect(faturar.mock.calls[0][1]).not.toHaveProperty('numero_nf_externo');
        }
    });

    test('sem XML: grava a chave e avisa "XML pendente" (tabela de avisos da nota e sino)', async () => {
        banco();
        const criar = jest.fn(async () => 1);
        const nf = { ...fat.notaDoMarketplace(faturado()), xml: '' };
        const r = await fat.faturarPedido(conf(), 700, { nota: nf, numero: '900014', faturar: jest.fn(async () => notaFaturada), criarNotificacao: criar });
        expect(r.resultado).toBe('faturado');
        expect(r.pendencias).toEqual([expect.stringMatching(/^XML pendente/)]);
        expect(executadas.some((e) => /INSERT INTO teste_principal\.xml_fatur/.test(e.sql))).toBe(false);
        const aviso = executadas.find((e) => /INSERT INTO teste_principal\.aviso_nota_fiscal_fulfillment/.test(e.sql));
        expect(aviso.sql).toMatch(/'PLUG4MARKET'/);
        expect(aviso.repl).toMatchObject({ nota: 900 });
        expect(criar).toHaveBeenCalledWith(5, expect.objectContaining({ tipo: 'PLUG4MARKET_FATURAMENTO', link: expect.stringMatching(/xkey-marketplace\/pedidos\?empresa=1&pendencia=1/) }));
    });

    test('falha no faturamento: o pedido fica, aviso do pedido (tabela do desktop) e pendência "Faturamento não feito"', async () => {
        banco();
        const criar = jest.fn(async () => 1);
        const erro = Object.assign(new Error('x'), { erros: ['A série Marketplace é de outra empresa.'] });
        const r = await fat.faturarPedido(conf(), 700, { nota: null, faturar: jest.fn(async () => { throw erro; }), criarNotificacao: criar });
        expect(r.resultado).toBe('erro');
        expect(r.pendencias[0]).toMatch(/^Faturamento não feito .*série Marketplace é de outra empresa/);
        expect(executadas.find((e) => /INSERT INTO teste_principal\.aviso_pedido_fulfillment/.test(e.sql)).repl).toMatchObject({ pedido: 700 });
        expect(criar).toHaveBeenCalledTimes(1);
    });

    test('sem "Avisar o faturamento fulfillment": grava o aviso do desktop, sem sino', async () => {
        banco();
        const criar = jest.fn(async () => 1);
        const c = { ...conf(), flags: { ...conf().flags, aviso_faturamento_fulfillment: false } };
        await fat.faturarPedido(c, 700, { nota: null, faturar: jest.fn(async () => { throw new Error('falhou'); }), criarNotificacao: criar });
        expect(executadas.some((e) => /aviso_pedido_fulfillment/.test(e.sql))).toBe(true);
        expect(criar).not.toHaveBeenCalled();
    });

    test('"Faturar e transmitir" que não transmite: a nota fica gravada e o aviso vai para a nota', async () => {
        banco({ regra: { ...REGRA, faturar: 'FATURAR_TRANSMITIR', buscar_cnpj: 'N' } });
        const roteador = require('../../services/fiscal/sysnf/roteador');
        const sysnf = require('../../services/fiscal/sysnf');
        jest.spyOn(roteador, 'documento').mockResolvedValue({ usa_sysnf: true, tipo: 'nfe', nome: 'NF-e' });
        jest.spyOn(sysnf.nfe, 'emitir').mockRejectedValue(new Error('Rejeição 539: duplicidade'));
        const r = await fat.faturarPedido(conf(), 700, { nota: null, faturar: jest.fn(async () => notaFaturada), criarNotificacao: jest.fn() });
        expect(r.resultado).toBe('faturado');
        expect(r.pendencias).toEqual([expect.stringMatching(/Não foi possível transmitir na nota Marketplace-5014: Rejeição 539/)]);
        expect(r.descricao).toBe('faturado na nota Marketplace-5014');
        expect(executadas.find((e) => /aviso_nota_fiscal_fulfillment/.test(e.sql)).repl).toMatchObject({ nota: 900 });
        jest.restoreAllMocks();
    });

    test('sem linha do canal ou pedido que não está aprovado: nada é faturado', async () => {
        banco({ regra: null });
        const faturar = jest.fn();
        expect((await fat.faturarPedido(conf(), 700, { faturar })).resultado).toBe('sem_regra');
        regras.length = 0;
        banco({ situacao: 'EA' });
        expect((await fat.faturarPedido(conf(), 700, { faturar })).resultado).toBe('sem_regra');
        expect(faturar).not.toHaveBeenCalled();
    });
});

// ------------------------------------------------------------------------------------------------ pedido a pedido

describe('Pedido que chega faturado', () => {
    let registro;
    function banco({ existente = null, reg = null, regra = REGRA } = {}) {
        registro = reg;
        regras.push([/FROM teste_principal\.cad_orca WHERE PLUG4MARKET_ID = :id/, () => (existente ? [existente] : [])]);
        regras.push([/INSERT INTO teste_principal\.pedido_plug4market/, (r) => { registro = registro || { ID: 1, SITUACAO: 'P', TENTATIVAS: 0, PEDIDO_ID: null, NUMERO_PEDIDO: r.numero }; return [1]; }]);
        regras.push([/FROM teste_principal\.pedido_plug4market WHERE EMPRESA_ID = :empresa AND PLUG4MARKET_ID = :id/, () => (registro ? [registro] : [])]);
        regras.push([/UPDATE teste_principal\.pedido_plug4market SET (?!RETORNO_NOTA_ID)/, (r) => { Object.assign(registro, r); return [1]; }]);
        regras.push([/FROM teste_principal\.cad_orca WHERE CODIGO = :codigo/, () => [{ codigo: existente ? existente.codigo : 700, situacao: 'AI', filial: 1, canal: 4 }]]);
        regras.push([/FROM teste_principal\.faturamento_pedido_plug4market f\s+JOIN/, regra ? [regra] : []]);
        regras.push([/FROM teste_principal\.empresas/, [{ filial: 1 }]]);
        regras.push([/FROM teste_publico\.cad_vend v/, [{ usuario: 5 }]]);
    }
    const notaFaturada = { nota: 901, numero: 5014, serie: { codigo: 7, nome: 'Marketplace' }, avisos: [] };

    test('pedido aprovado no MaestriaTech que chega faturado no marketplace é faturado pela linha do canal', async () => {
        banco({ existente: { codigo: 321, situacao: 'AI', atualizacao: null } });
        const faturar = jest.fn(async () => notaFaturada);
        const r = await pedidos.processarPedido(conf(), faturado(), { faturar, criarNotificacao: jest.fn() });
        expect(r).toMatchObject({ resultado: 'faturado', pedido_id: 321, nota_id: 901 });
        expect(faturar).toHaveBeenCalledWith([321], expect.anything(), expect.objectContaining({ integracao: true }));
        expect(registro).toMatchObject({ SITUACAO: 'I', PEDIDO_ID: 321 });
        expect(registro.MENSAGEM).toMatch(/faturado com a nota do marketplace na nota Marketplace-5014/);
    });

    test('sem linha do canal: fica aprovado (o desktop o marcava faturado sem nota), com aviso e pendência', async () => {
        banco({ existente: { codigo: 322, situacao: 'AI', atualizacao: null }, regra: null });
        const criar = jest.fn(async () => 1);
        const r = await pedidos.processarPedido(conf(), faturado(), { faturar: jest.fn(), criarNotificacao: criar });
        expect(r.resultado).toBe('pendencia');
        expect(r.pendencia).toMatch(/sem linha no "Faturamento por canal" .*ficou aprovado no SAX, sem nota/);
        expect(executadas.some((e) => /UPDATE teste_principal\.cad_orca SET SITUACAO = 'FI'/.test(e.sql))).toBe(false);
        expect(executadas.find((e) => /aviso_pedido_fulfillment/.test(e.sql)).repl).toMatchObject({ pedido: 322 });
        expect(criar).toHaveBeenCalled();
        expect(pedidos.faturamentoPendente(registro)).toBe(true);
    });

    test('linha do canal só para a empresa do CNPJ emitente: o aviso diz o motivo e o "Reprocessar" reconhece a pendência', async () => {
        regras.push([/BUSCAR_CNPJ_EMPRESA = 'S' LIMIT 1/, [{ x: 1 }]]);
        banco({ existente: { codigo: 324, situacao: 'AI', atualizacao: null }, regra: null });
        const r = await pedidos.processarPedido(conf(), faturado(), { faturar: jest.fn(), criarNotificacao: jest.fn(async () => 1) });
        expect(r.pendencia).toMatch(/só para a empresa do CNPJ emitente e a nota é da empresa 1: ficou aprovado no SAX, sem nota$/);
        expect(pedidos.faturamentoPendente(registro)).toBe(true);
        regras.length = 0;
        regras.push([/BUSCAR_CNPJ_EMPRESA = 'S' LIMIT 1/, [{ x: 1 }]]);
        banco({ existente: { codigo: 325, situacao: 'AI', atualizacao: null }, regra: null });
        const semXml = await pedidos.processarPedido(conf(), faturado({ invoices: [] }), { faturar: jest.fn(), criarNotificacao: jest.fn(async () => 1) });
        expect(semXml.pendencia).toMatch(/só para a empresa do CNPJ emitente e o marketplace não mandou o XML da nota: ficou aprovado/);
    });

    test('sem "Importar pedidos fulfillment faturados": o pedido do MaestriaTech continua como já importado', async () => {
        banco({ existente: { codigo: 323, situacao: 'AI', atualizacao: null } });
        const faturar = jest.fn();
        const c = { ...conf(), flags: { sincronizar_pedidos: true, sincronizar_fulfillment: false } };
        expect((await pedidos.processarPedido(c, faturado(), { faturar })).resultado).toBe('ja_importado');
        expect(faturar).not.toHaveBeenCalled();
    });

    test('"Reprocessar" do pedido com o faturamento pendente tenta de novo; sem pendência, não fatura', async () => {
        banco({
            existente: { codigo: 324, situacao: 'AI', atualizacao: '2026-12-19 10:00:00' },
            reg: { ID: 1, SITUACAO: 'I', PEDIDO_ID: 324, TENTATIVAS: 0, PENDENCIA: 'Faturamento não feito (Faturamento por canal Magalu...)', MENSAGEM: '' },
        });
        const faturar = jest.fn(async () => notaFaturada);
        const aprovado = simulador.montarPedido(5, { status: 'APPROVED' });
        const r = await pedidos.processarPedido(conf(), aprovado, { forcar: true, faturar, criarNotificacao: jest.fn() });
        expect(r.resultado).toBe('faturado');
        expect(faturar).toHaveBeenCalledTimes(1);
        // já faturado, sem pendência: "Reprocessar" não fatura de novo
        registro.PENDENCIA = null;
        registro.MENSAGEM = 'Pedido faturado na nota Marketplace-5014';
        faturar.mockClear();
        await pedidos.processarPedido(conf(), aprovado, { forcar: true, faturar });
        expect(faturar).not.toHaveBeenCalled();
    });

    test('fulfillment do Mercado Livre antes de faturado é descartado e volta quando chega faturado', async () => {
        banco();
        const ml = (status) => ({ ...simulador.montarPedido(8, { status, fulfillment: true, canal: { id: '7', nome: 'Mercado Livre' } }) });
        const r = await pedidos.processarPedido(conf(), ml('APPROVED'), {});
        expect(r.resultado).toBe('ignorado');
        expect(registro).toMatchObject({ SITUACAO: 'G', PENDENCIA: 'Fulfillment do Mercado Livre: importado só depois de faturado no marketplace' });
        // chega faturado: não é mais ignorado (segue para a montagem, que aqui para no SKU)
        const r2 = await pedidos.processarPedido(conf(), ml('INVOICED'), {});
        expect(r2.resultado).not.toBe('ignorado');
        expect(auditoria.registrar).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'I' }));
    });
});

describe('Configuração', () => {
    test('base sem a coluna BUSCAR_CNPJ_EMPRESA: a linha vale para qualquer empresa (sem a condição do CNPJ)', async () => {
        jest.resetModules();
        regras.length = 0;
        regras.push([/information_schema\.COLUMNS/, [{ qtd: 0 }]]);
        const cfg = require('../../services/integracao/plug4market/configuracao');
        expect(await cfg.temBuscarCnpj()).toBe(false);
        regras.push([/faturamento_pedido_plug4market f/, [{ id: 1, buscar_cnpj: 'N' }]]);
        await cfg.faturamento(10);
        expect(executadas.filter((e) => /faturamento_pedido_plug4market f/.test(e.sql)).pop().sql).not.toMatch(/BUSCAR_CNPJ_EMPRESA/);
        expect(typeof configuracao.temBuscarCnpj).toBe('function');
    });
});

describe('Retorno ao marketplace só com nota de venda', () => {
    test('nota de entrada com o mesmo código de pedido (pedido de compra) não vai ao marketplace', async () => {
        const retorno = require('../../services/integracao/plug4market/retorno');
        const sqls = [];
        regras.push([/./, (r, sql) => { sqls.push(sql); return []; }]);
        await retorno.varrer({ empresaId: 1 });
        const notas = sqls.filter((x) => /JOIN teste_principal\.cad_nf n ON n\.PEDIDO = p\.PEDIDO_ID/.test(x));
        expect(notas.length).toBeGreaterThan(0);
        notas.forEach((x) => expect(x).toMatch(/n\.PEDIDO = p\.PEDIDO_ID AND n\.CLI_FOR = 'C'/));
        sqls.filter((x) => /cad_nf n WHERE n\.PEDIDO = p\.PEDIDO_ID/.test(x)).forEach((x) => expect(x).toMatch(/AND n\.CLI_FOR = 'C'/));
        sqls.length = 0;
        await retorno.processarNota({ empresaId: 1 }, {}, 55);
        expect(sqls.find((x) => /FROM teste_principal\.cad_nf n LEFT JOIN/.test(x))).toMatch(/IF\(n\.CLI_FOR = 'C', n\.PEDIDO, 0\) AS pedido/);
    });
});

// ------------------------------------------------------------------------------------------------ comissão marketplace

describe('Comissão marketplace do pedido (decisão 11 da etapa 5)', () => {
    let registro;
    // O teste de configuração faz jest.resetModules(): o require tardio do serviço pega outra instância do mock
    const aud = () => require('../../utils/auditoria');
    beforeEach(() => { aud().logDesktop.mockImplementation(async () => {}); aud().registrar.mockImplementation(async () => {}); aud().logDesktop.mockClear(); });
    function banco({ existente, regra = null }) {
        registro = { ID: 9, SITUACAO: 'I', TENTATIVAS: 0, PEDIDO_ID: existente.codigo, MENSAGEM: null };
        regras.push([/FROM teste_principal\.cad_orca WHERE PLUG4MARKET_ID = :id/, () => [existente]]);
        regras.push([/FROM teste_principal\.pedido_plug4market WHERE EMPRESA_ID = :empresa AND PLUG4MARKET_ID = :id/, () => [registro]]);
        regras.push([/UPDATE teste_principal\.pedido_plug4market SET (?!MENSAGEM = CONCAT_WS)/, (r) => { Object.assign(registro, r); return [1]; }]);
        regras.push([/SELECT c\.CODIGO AS codigo, c\.TIPO AS tipo/, () => [{ codigo: existente.codigo, situacao: existente.situacao, faturado: 0 }]]);
        regras.push([/FROM teste_principal\.cad_orca WHERE CODIGO = :codigo/, () => [{ codigo: existente.codigo, situacao: 'AI', filial: 1, canal: 4 }]]);
        regras.push([/FROM teste_principal\.faturamento_pedido_plug4market f\s+JOIN/, regra ? [regra] : []]);
    }
    const aprovado = (extra = {}) => ({ ...simulador.montarPedido(5, { status: 'APPROVED', canal: { id: '4', nome: 'Magalu' } }), ...extra });
    const mensagemAcrescentada = () => executadas.filter((e) => /SET MENSAGEM = CONCAT_WS/.test(e.sql)).map((e) => e.repl.linha);

    test('orçamento aprovado no marketplace vira pedido e ganha a comissão antes do faturamento', async () => {
        banco({ existente: { codigo: 330, situacao: 'EA', atualizacao: null } });
        const ordem = [];
        const recalcularComissao = jest.fn(async () => { ordem.push('comissao'); return { resultado: 'calculada', total: 15, lancamentos: 1 }; });
        const r = await pedidos.processarPedido(conf(), aprovado(), { recalcularComissao, faturar: jest.fn(async () => { ordem.push('faturar'); }) });
        expect(r.resultado).toBe('aprovado');
        expect(recalcularComissao).toHaveBeenCalledWith(330);
        expect(aud().logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/PEDIDO 330: COMISSAO MARKETPLACE CALCULADA NA APROVACAO .*R\$ 15,00 EM 1 LANCAMENTO/));
        expect(mensagemAcrescentada()).toEqual([]);
    });

    test('cancelado no marketplace: o pedido tem a comissão recalculada; o orçamento não (nunca teve comissão)', async () => {
        const recalcularComissao = jest.fn(async () => ({ resultado: 'calculada', total: 0, lancamentos: 0 }));
        banco({ existente: { codigo: 331, situacao: 'AI', atualizacao: null } });
        expect((await pedidos.processarPedido(conf(), aprovado({ status: 'CANCELED' }), { recalcularComissao })).resultado).toBe('cancelado');
        expect(recalcularComissao).toHaveBeenCalledWith(331);
        expect(aud().logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/RECALCULADA NO CANCELAMENTO/));
        regras.length = 0;
        recalcularComissao.mockClear();
        banco({ existente: { codigo: 332, situacao: 'EA', atualizacao: null } });
        expect((await pedidos.processarPedido(conf(), aprovado({ status: 'CANCELED' }), { recalcularComissao })).resultado).toBe('cancelado');
        expect(recalcularComissao).not.toHaveBeenCalled();
    });

    test('orçamento que chega faturado vira pedido, ganha a comissão e é faturado', async () => {
        banco({ existente: { codigo: 333, situacao: 'EA', atualizacao: null }, regra: REGRA });
        const recalcularComissao = jest.fn(async () => ({ resultado: 'igual', total: 15, lancamentos: 1 }));
        const r = await pedidos.processarPedido(conf(), faturado(), { recalcularComissao, faturar: jest.fn(async () => ({ nota: 902, numero: 5014, serie: { codigo: 7, nome: 'Marketplace' }, avisos: [] })), criarNotificacao: jest.fn() });
        expect(r.resultado).toBe('faturado');
        expect(recalcularComissao).toHaveBeenCalledWith(333);
        expect(aud().logDesktop).not.toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/COMISSAO/));
    });

    test('falha no cálculo não impede a importação: fica a mensagem no pedido (sem pendência); base sem as tabelas, nada', async () => {
        banco({ existente: { codigo: 334, situacao: 'EA', atualizacao: null } });
        const falha = jest.fn(async () => { throw new Error('Deadlock found'); });
        expect((await pedidos.processarPedido(conf(), aprovado(), { recalcularComissao: falha, faturar: jest.fn() })).resultado).toBe('aprovado');
        expect(mensagemAcrescentada()).toEqual([expect.stringMatching(/^Comissão marketplace não calculada: Deadlock found \(use o recálculo do Gerenciador/)]);
        expect(registro.PENDENCIA || null).toBeNull();
        const semTabela = Object.assign(new Error('Este banco ainda não tem as tabelas de comissão marketplace.'), { status: 422 });
        expect(await pedidos.comissaoDepois(1, { recalcularComissao: async () => { throw semTabela; } }, 'X')).toBeNull();
        expect(await pedidos.comissaoDepois(1, { recalcularComissao: async () => { throw Object.assign(new Error("Table 'x.regra_comis_marketplace' doesn't exist"), { code: 'ER_NO_SUCH_TABLE' }); } }, 'X')).toBeNull();
    });
});
