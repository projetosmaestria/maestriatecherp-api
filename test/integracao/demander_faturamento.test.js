/*
 * Faturamento automático da Demander (etapa 3, services/integracao/demander/faturamento.js): linha da empresa do pedido,
 * faturar pelo serviço único sem liberar crédito, transmissão pelo SysNF ou pelo serviço do desktop, nota pendente não
 * reenviada, erro gravado no pedido com o aviso de fulfillment e o sino, e o gancho do importador (faturarDepois).
 * Banco, faturamento e transmissão simulados. Rodar: npx jest test/integracao/demander_faturamento
 */
const estado = { registro: null, updates: [], inserts: [], usuarios: [] };

jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', config: () => '' }));
jest.mock('../../databases/sq_principal', () => ({
    query: jest.fn(async (sql, opcoes = {}) => {
        const r = opcoes.replacements || {};
        if (/FROM demo_principal\.pedido_demander p LEFT JOIN/.test(sql)) return estado.registro ? [{ ...estado.registro }] : [];
        if (/FROM demo_principal\.permissoes/.test(sql)) return estado.usuarios.map((u) => ({ usuario: u }));
        if (/^\s*UPDATE demo_principal\.pedido_demander/.test(sql)) {
            estado.updates.push({ sql, r });
            if (estado.registro && r.FATURAMENTO) Object.assign(estado.registro, { FATURAMENTO: r.FATURAMENTO }, r.NOTA_ID ? { NOTA_ID: r.NOTA_ID } : {});
            return [[], 1];
        }
        if (/^\s*INSERT INTO demo_principal\.aviso_/.test(sql)) { estado.inserts.push({ sql, r }); return [[], 1]; }
        return [];
    }),
}));
jest.mock('../../services/integracao/demander/configuracao', () => ({ faturamentos: jest.fn() }));
jest.mock('../../services/vendas/faturar_pedido', () => {
    class ErroFaturar extends Error { constructor(status, m, erros = [], extra = {}) { super(m); this.status = status; this.erros = erros; this.extra = extra; } }
    return { faturar: jest.fn(), ErroFaturar };
});
jest.mock('../../services/fiscal/sysnf/roteador', () => ({ documento: jest.fn() }));
jest.mock('../../services/fiscal/sysnf', () => ({ nfe: { emitir: jest.fn() }, nfce: { emitir: jest.fn() } }));
jest.mock('../../services/financeiro/faturamento', () => ({ transmitir: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/integracao/demander/log', () => ({ registrar: jest.fn() }));

const configuracao = require('../../services/integracao/demander/configuracao');
const faturarPedido = require('../../services/vendas/faturar_pedido');
const roteador = require('../../services/fiscal/sysnf/roteador');
const sysnf = require('../../services/fiscal/sysnf');
const desktop = require('../../services/financeiro/faturamento');
const notificacao = require('../../utils/notificacao');
const faturamento = require('../../services/integracao/demander/faturamento');
const pedidos = require('../../services/integracao/demander/pedidos');

const CONF = { id: 7, empresaId: 2, avisoFaturamento: true };
const LINHA = { empresa_id: 2, faturar: 'FATURAR', transacao_id: 15, serie_id: 3, plano_financeiro_id: 40 };
const NOTA = { nota: 901, numero: 1234, serie: { codigo: 3, nome: '1', modelo: '55' }, avisos: [] };
const ultimo = () => estado.updates[estado.updates.length - 1].r;

beforeEach(() => {
    jest.clearAllMocks();
    estado.registro = { ID: 11, EMPRESA_ID: 2, NUMERO: 70001, PEDIDO_ID: 273, SITUACAO: 'IMPORTADO', FATURAMENTO: null, NOTA_ID: null, PEDIDO_SITUACAO: 'AI', PEDIDO_VENDEDOR: 4 };
    estado.updates = [];
    estado.inserts = [];
    estado.usuarios = [8, 9];
    configuracao.faturamentos.mockResolvedValue([{ ...LINHA, empresa_id: 1 }, LINHA]);
    faturarPedido.faturar.mockResolvedValue(NOTA);
});

describe('regras', () => {
    test('"Faturar e receber" vale como faturar; só "Faturar e transmitir" transmite', () => {
        expect(faturamento.acaoEfetiva({ faturar: 'FATURAR_RECEBER' })).toBe('FATURAR');
        expect(faturamento.acaoEfetiva({ faturar: 'FATURAR' })).toBe('FATURAR');
        expect(faturamento.acaoEfetiva({ faturar: 'FATURAR_TRANSMITIR' })).toBe('FATURAR_TRANSMITIR');
    });
    test('vale a linha da empresa do pedido, não a primeira da lista', async () => {
        expect(await faturamento.linhaDaEmpresa(CONF)).toMatchObject({ empresa_id: 2, transacao_id: 15 });
        expect(await faturamento.linhaDaEmpresa({ ...CONF, empresaId: 3 })).toBeNull();
    });
    test('texto do erro junta a mensagem e os problemas', () => {
        expect(faturamento.textoDoErro({ message: 'Venda bloqueada para este cliente.', erros: ['Cliente com atraso'] })).toBe('Venda bloqueada para este cliente. Cliente com atraso');
    });
});

describe('faturar', () => {
    test('fatura pela linha da empresa, sem liberar crédito, e grava a nota', async () => {
        const r = await faturamento.faturar(CONF, 11);
        expect(r).toMatchObject({ resultado: 'faturado', nota_id: 901, numero: 1234 });
        const [codigo, corpo, { req }] = faturarPedido.faturar.mock.calls[0];
        expect(codigo).toBe(273);
        expect(corpo).toEqual({ transacao: 15, serie: 3, plano: 40 });
        expect(corpo.liberar_credito).toBeUndefined();
        // Rotina sem usuário: a nota leva o vendedor do pedido (cad_nf.usuario_faturamento_id é obrigatório)
        expect(req).toMatchObject({ userId: 4, restrito: true });
        expect(ultimo()).toMatchObject({ FATURAMENTO: 'FATURADO', NOTA_ID: 901 });
        expect(sysnf.nfe.emitir).not.toHaveBeenCalled();
        expect(desktop.transmitir).not.toHaveBeenCalled();
    });

    test('empresa sem linha de faturamento: a rotina não fatura; a tela recebe 409', async () => {
        configuracao.faturamentos.mockResolvedValue([{ ...LINHA, empresa_id: 1 }]);
        expect(await faturamento.faturar(CONF, 11)).toMatchObject({ resultado: 'sem_faturamento' });
        await expect(faturamento.faturar(CONF, 11, { automatico: false, req: { userId: 5 } })).rejects.toMatchObject({ status: 409 });
        expect(faturarPedido.faturar).not.toHaveBeenCalled();
    });

    test('pedido não aprovado ou já faturado pela integração não é faturado', async () => {
        estado.registro.PEDIDO_SITUACAO = 'EA';
        expect(await faturamento.faturar(CONF, 11)).toMatchObject({ resultado: 'sem_faturamento' });
        estado.registro.PEDIDO_SITUACAO = 'AI';
        estado.registro.NOTA_ID = 900;
        await expect(faturamento.faturar(CONF, 11, { automatico: false, req: { userId: 5 } })).rejects.toThrow(/já foi faturado/);
        expect(faturarPedido.faturar).not.toHaveBeenCalled();
    });

    test('crédito bloqueado: erro gravado, aviso de fulfillment com o vendedor e sino para quem tem 433.94', async () => {
        faturarPedido.faturar.mockRejectedValue(new faturarPedido.ErroFaturar(409, 'Venda bloqueada para este cliente.', ['Cliente com títulos em atraso'], { codigo: 'credito' }));
        const r = await faturamento.faturar(CONF, 11);
        expect(r).toMatchObject({ resultado: 'erro_faturamento', credito: true });
        expect(ultimo()).toMatchObject({ FATURAMENTO: 'ERRO_FATURAMENTO' });
        expect(ultimo().FATURAMENTO_MENSAGEM).toMatch(/títulos em atraso/);
        expect(estado.inserts[0].sql).toMatch(/aviso_pedido_fulfillment/);
        expect(estado.inserts[0].r).toMatchObject({ pedido: 273, usuario: 4 });
        expect(notificacao.criar).toHaveBeenCalledTimes(2);
        expect(notificacao.criar.mock.calls[0][1]).toMatchObject({ tipo: 'DEMANDER', link: 'param/integracoes/demander/pedidos' });
    });

    test('sem "Avisar o faturamento", a falha não vai para o sino; na tela, nunca', async () => {
        faturarPedido.faturar.mockRejectedValue(new Error('Estoque insuficiente'));
        await faturamento.faturar({ ...CONF, avisoFaturamento: false }, 11);
        await faturamento.faturar(CONF, 11, { automatico: false, req: { userId: 5 } });
        expect(notificacao.criar).not.toHaveBeenCalled();
        expect(estado.inserts[1].r).toMatchObject({ usuario: 5 });
    });

    test('linha sem transação ou série: erro gravado sem chamar o faturamento', async () => {
        configuracao.faturamentos.mockResolvedValue([{ ...LINHA, serie_id: null }]);
        expect(await faturamento.faturar(CONF, 11)).toMatchObject({ resultado: 'erro_faturamento' });
        expect(faturarPedido.faturar).not.toHaveBeenCalled();
    });
});

describe('transmitir', () => {
    beforeEach(() => configuracao.faturamentos.mockResolvedValue([{ ...LINHA, faturar: 'FATURAR_TRANSMITIR' }]));

    test('pelo SysNF quando a empresa está habilitada', async () => {
        roteador.documento.mockResolvedValue({ tipo: 'nfe', nome: 'NF-e', usa_sysnf: true, situacao: 'N' });
        sysnf.nfe.emitir.mockResolvedValue({ situacao: 'A', numero: 1234, mensagem: 'NF-e autorizada.' });
        expect(await faturamento.faturar(CONF, 11)).toMatchObject({ resultado: 'transmitido', nota_id: 901 });
        expect(sysnf.nfe.emitir).toHaveBeenCalledWith(901);
        expect(ultimo()).toMatchObject({ FATURAMENTO: 'TRANSMITIDO' });
    });

    test('resposta inconclusiva do SysNF fica pendente (não é reenviada)', async () => {
        roteador.documento.mockResolvedValue({ tipo: 'nfe', nome: 'NF-e', usa_sysnf: true, situacao: 'N' });
        sysnf.nfe.emitir.mockRejectedValue(Object.assign(new Error('A NF-e ficou pendente'), { situacao: 'P' }));
        expect(await faturamento.faturar(CONF, 11)).toMatchObject({ resultado: 'transmissao_pendente' });
        expect(ultimo()).toMatchObject({ FATURAMENTO: 'TRANSMISSAO_PENDENTE' });
        estado.registro.FATURAMENTO = 'TRANSMISSAO_PENDENTE';
        estado.registro.NOTA_ID = 901;
        await expect(faturamento.transmitir(CONF, 11, { req: { userId: 5 } })).rejects.toThrow(/pendente/);
    });

    test('sem SysNF, pelo serviço do desktop; erro vira aviso da nota', async () => {
        roteador.documento.mockResolvedValue({ tipo: 'nfe', nome: 'NF-e', usa_sysnf: false, situacao: 'N' });
        desktop.transmitir.mockResolvedValue({ erro: true, mensagem: 'Rejeição 539: duplicidade' });
        expect(await faturamento.faturar(CONF, 11)).toMatchObject({ resultado: 'erro_transmissao', nota_id: 901 });
        expect(desktop.transmitir).toHaveBeenCalledWith({ nota_fiscal_id: 901, xml: false, pdf: false, email: false });
        expect(ultimo()).toMatchObject({ FATURAMENTO: 'ERRO_TRANSMISSAO' });
        expect(estado.inserts.find((i) => /aviso_nota_fiscal_fulfillment/.test(i.sql)).r).toMatchObject({ nota: 901, usuario: 4 });
    });

    test('série não fiscal: fatura e não transmite', async () => {
        faturarPedido.faturar.mockResolvedValue({ ...NOTA, serie: { codigo: 9, nome: 'NF', modelo: '00' } });
        expect(await faturamento.faturar(CONF, 11)).toMatchObject({ resultado: 'faturado' });
        expect(roteador.documento).not.toHaveBeenCalled();
    });
});

describe('gancho do importador', () => {
    test('orçamento não é faturado; pedido com pendência da importação fica para "Faturar agora"', async () => {
        expect(await pedidos.faturarDepois(CONF, 11, { resultado: 'importado', situacao: 'EA', pedido_id: 273 }, {})).not.toHaveProperty('faturamento');
        const r = await pedidos.faturarDepois(CONF, 11, { resultado: 'importado', situacao: 'AI', pedido_id: 273, pendencia: 'Total diferente' }, {});
        expect(r.faturamento).toMatchObject({ resultado: 'erro_faturamento' });
        expect(faturarPedido.faturar).not.toHaveBeenCalled();
    });
    test('pedido aprovado sem pendência é faturado; erro inesperado não desfaz a importação', async () => {
        const r = await pedidos.faturarDepois(CONF, 11, { resultado: 'aprovado', pedido_id: 273 }, {});
        expect(r).toMatchObject({ resultado: 'aprovado', faturamento: { resultado: 'faturado' } });
        configuracao.faturamentos.mockRejectedValue(new Error('banco fora'));
        expect(await pedidos.faturarDepois(CONF, 11, { resultado: 'aprovado', pedido_id: 273 }, {})).toMatchObject({ resultado: 'aprovado', faturamento: { resultado: 'erro_faturamento' } });
    });
});
