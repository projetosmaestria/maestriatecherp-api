/*
 * Pronta entrega da Demander (etapa 4, services/integracao/demander/pronta_entrega.js): Basic auth do parâmetro da API
 * (só ativo, senha exata, limite de falhas), empresa única entre as liberadas, leitura do corpo, importação com origem
 * PRONTA_ENTREGA, novo faturamento no reenvio do pedido com erro, respostas no formato do desktop (NFOK, XML só da nota
 * autorizada, codclientezada) e fila do mesmo pedido. Banco, importação e faturamento simulados.
 * Rodar: npx jest test/integracao/demander_pronta_entrega
 */
const estado = { parametros: [], empresas: [], registro: null, nota: 0, xml: '' };

jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', config: () => '' }));
jest.mock('../../databases/sq_principal', () => ({
    query: jest.fn(async (sql, opcoes = {}) => {
        const r = opcoes.replacements || {};
        if (/FROM demo_principal\.parametro_api_sax WHERE USERNAME/.test(sql)) return estado.parametros.filter((p) => p.USERNAME.toLowerCase() === String(r.usuario).toLowerCase());
        if (/FROM demo_principal\.parametro_api_sax WHERE IFNULL/.test(sql)) return estado.parametros;
        if (/FROM demo_principal\.integracao_demander d/.test(sql)) {
            const lista = /parametro_api_sax_empresas/.test(sql) ? estado.empresas.filter((e) => (estado.liberadas || []).includes(e)) : estado.empresas;
            return lista.map((e) => ({ empresa: e }));
        }
        if (/FROM demo_principal\.pedido_demander p LEFT JOIN/.test(sql)) return estado.registro ? [{ ...estado.registro }] : [];
        if (/FROM demo_principal\.cad_nf N/.test(sql)) return [{ nota: estado.nota }];
        if (/FROM demo_principal\.xml_fatur/.test(sql)) return estado.xml ? [{ XML_NFE: estado.xml }] : [];
        if (/COUNT\(\*\) AS qtd FROM demo_principal\.pedido_demander/.test(sql)) return [{ qtd: 3 }];
        if (/FROM demo_xlog\.log_demander/.test(sql)) return [{ data: '2026-12-19 10:00:00', status: 200, resumo: 'NFOK' }];
        return [];
    }),
}));
jest.mock('../../services/integracao/demander/configuracao', () => ({ configuracao: jest.fn() }));
jest.mock('../../services/integracao/demander/pedidos', () => ({ processarPedido: jest.fn() }));
jest.mock('../../services/integracao/demander/faturamento', () => ({ faturar: jest.fn(), linhaDaEmpresa: jest.fn() }));
jest.mock('../../services/fiscal/sysnf/roteador', () => ({ documento: jest.fn() }));
jest.mock('../../services/integracao/demander/log', () => ({ registrar: jest.fn() }));
jest.mock('../../services/geral/token_integracao', () => ({ ipPermitido: (lista, ip) => String(lista).split(',').map((s) => s.trim()).includes(ip) }));

const configuracao = require('../../services/integracao/demander/configuracao');
const pedidos = require('../../services/integracao/demander/pedidos');
const faturamento = require('../../services/integracao/demander/faturamento');
const roteador = require('../../services/fiscal/sysnf/roteador');
const pe = require('../../services/integracao/demander/pronta_entrega');

const basic = (u, s) => `Basic ${Buffer.from(`${u}:${s}`).toString('base64')}`;
const AUT = basic('demander', 'Senha-123');
const LINHAS = [
    '16|555|0|BOLETO|30 DIAS|5|1|900|12.345.678/0001-90|TAB|4|0|70010|0|OC1|2026-12-19 09:00:00|100.00|0|0|100.00',
    '17|555|1|PROD1|2|50.00|50.00',
];
let ip = 1;
const receber = (extra = {}) => pe.receber({ authorization: AUT, corpo: { arquivo: LINHAS }, ip: `10.0.0.${ip}`, ...extra });

beforeEach(() => {
    jest.clearAllMocks();
    pe._janelas.clear();
    ip += 1;
    estado.parametros = [{ ID: 5, USERNAME: 'demander', PASSWORD: 'Senha-123', ATIVO: 'S', PERMITIR_TODAS_EMPRESAS: 'S', COLABORADOR_ID: 77, DESCRICAO: 'Demander' }];
    estado.empresas = [1];
    estado.liberadas = [];
    estado.registro = { ID: 9, NUMERO: 70010, SITUACAO: 'IMPORTADO', PEDIDO_ID: 300, NOTA_ID: 901, FATURAMENTO: 'TRANSMITIDO', PEDIDO_SITUACAO: 'FA', PEDIDO_CLIENTE: 42 };
    estado.nota = 0;
    estado.xml = '<nfeProc>ok</nfeProc>';
    configuracao.configuracao.mockResolvedValue({ id: 3, empresaId: 1, ativo: true, processadoPor: 'DESKTOP' });
    pedidos.processarPedido.mockResolvedValue({ resultado: 'importado' });
    faturamento.linhaDaEmpresa.mockResolvedValue({ faturar: 'FATURAR' });
    roteador.documento.mockResolvedValue({ situacao: 'A' });
});

describe('autenticação', () => {
    test('lê o Basic auth', () => {
        expect(pe.lerBasic(basic('a', 'b:c'))).toEqual({ usuario: 'a', senha: 'b:c' });
        expect(pe.lerBasic('Bearer x')).toBeNull();
        expect(pe.lerBasic('')).toBeNull();
    });
    test('sem Authorization, senha errada ou com outra caixa: 401', async () => {
        await expect(receber({ authorization: '' })).rejects.toMatchObject({ status: 401, pedirLogin: true });
        await expect(receber({ authorization: basic('demander', 'errada') })).rejects.toMatchObject({ status: 401 });
        await expect(receber({ authorization: basic('demander', 'senha-123') })).rejects.toMatchObject({ status: 401 });
        expect(pedidos.processarPedido).not.toHaveBeenCalled();
    });
    test('parâmetro inativo ou vencido não vale (o desktop aceitava o inativo)', async () => {
        estado.parametros[0].ATIVO = 'N';
        await expect(receber()).rejects.toMatchObject({ status: 401, message: expect.stringContaining('inativo') });
        estado.parametros[0].ATIVO = 'S';
        estado.parametros[0].VALIDADE = '2020-01-01';
        await expect(receber()).rejects.toMatchObject({ status: 401, message: expect.stringContaining('venceu') });
    });
    test('IP fora da lista do parâmetro: 403', async () => {
        estado.parametros[0].IPS_PERMITIDOS = '200.1.1.1';
        await expect(receber()).rejects.toMatchObject({ status: 403 });
    });
    test('10 falhas seguidas do mesmo IP bloqueiam por 1 minuto', async () => {
        const errado = { authorization: basic('demander', 'x'), ip: '10.9.9.9' };
        for (let i = 0; i < 10; i += 1) await expect(receber(errado)).rejects.toMatchObject({ status: 401 });
        await expect(receber({ ip: '10.9.9.9' })).rejects.toMatchObject({ status: 429 });
    });
    test(`limite de ${pe.LIMITE_MINUTO} envios por minuto por parâmetro`, async () => {
        for (let i = 0; i < pe.LIMITE_MINUTO; i += 1) await receber();
        await expect(receber()).rejects.toMatchObject({ status: 429, retryAfter: expect.any(Number) });
    });
});

describe('empresa e arquivo', () => {
    test('sem empresa ativa liberada ou com mais de uma: 422', async () => {
        estado.empresas = [];
        await expect(receber()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('Nenhuma empresa') });
        estado.empresas = [1, 2];
        await expect(receber()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('uma empresa só') });
    });
    test('parâmetro restrito: vale a empresa liberada nele', async () => {
        estado.parametros[0].PERMITIR_TODAS_EMPRESAS = 'N';
        estado.empresas = [1, 2];
        estado.liberadas = [2];
        configuracao.configuracao.mockResolvedValue({ id: 4, empresaId: 2, ativo: true });
        await receber();
        expect(configuracao.configuracao).toHaveBeenCalledWith(2);
    });
    test('corpo inválido ou sem registro 16: 422', async () => {
        await expect(receber({ corpo: {} })).rejects.toMatchObject({ status: 422 });
        await expect(receber({ corpo: { arquivo: [{}] } })).rejects.toMatchObject({ status: 422 });
        await expect(receber({ corpo: { arquivo: ['17|1|1|X|1|1|1'] } })).rejects.toMatchObject({ status: 422 });
    });
});

describe('recebimento', () => {
    test('importa com origem PRONTA_ENTREGA e o colaborador do parâmetro, e responde NFOK com o XML', async () => {
        const r = await receber();
        const [conf, p, ctx] = pedidos.processarPedido.mock.calls[0];
        expect(conf.empresaId).toBe(1);
        expect(p.numero).toBe(70010);
        expect(ctx).toMatchObject({ origem: 'PRONTA_ENTREGA', req: { userId: 77, restrito: true } });
        expect(r).toEqual({ status: 200, empresaId: 1, corpo: { retorno: 'NFOK', xmlnfe: '<nfeProc>ok</nfeProc>', codclientezada: 42 } });
    });
    test('vale também com "Quem processa" = MaestriaTech desktop', async () => {
        configuracao.configuracao.mockResolvedValue({ id: 3, empresaId: 1, ativo: true, processadoPor: 'DESKTOP' });
        expect((await receber()).status).toBe(200);
    });
    test('nota não autorizada: sem XML, com a mensagem', async () => {
        roteador.documento.mockResolvedValue({ situacao: 'P' });
        const r = await receber();
        expect(r.corpo.retorno).toBe('NFOK');
        expect(r.corpo.xmlnfe).toBeUndefined();
        expect(r.corpo.mensagem).toMatch(/não está autorizada/);
    });
    test('orçamento: importado e não faturado, com o motivo', async () => {
        Object.assign(estado.registro, { NOTA_ID: null, FATURAMENTO: null, PEDIDO_SITUACAO: 'EA' });
        const r = await receber();
        expect(r.corpo).toMatchObject({ retorno: 'PEDIDO 70010 IMPORTADO E NÃO FATURADO', codclientezada: 42, mensagem: expect.stringContaining('orçamento') });
    });
    test('pedido faturado fora da integração: acha a nota do pedido (como o desktop)', async () => {
        Object.assign(estado.registro, { NOTA_ID: null, FATURAMENTO: null });
        estado.nota = 950;
        expect((await receber()).corpo.retorno).toBe('NFOK');
        expect(roteador.documento).toHaveBeenCalledWith(950);
    });
    test('reenvio do pedido com erro no faturamento: fatura de novo', async () => {
        Object.assign(estado.registro, { NOTA_ID: null, FATURAMENTO: 'ERRO_FATURAMENTO', FATURAMENTO_MENSAGEM: 'Crédito', PEDIDO_SITUACAO: 'AI' });
        faturamento.faturar.mockImplementation(async () => { Object.assign(estado.registro, { NOTA_ID: 999, FATURAMENTO: 'FATURADO' }); return { resultado: 'faturado' }; });
        const r = await receber();
        expect(faturamento.faturar).toHaveBeenCalledWith(expect.objectContaining({ empresaId: 1 }), 9, expect.objectContaining({ automatico: true }));
        expect(r.corpo.retorno).toBe('NFOK');
    });
    test('pedido que não entrou: 422 com a pendência', async () => {
        Object.assign(estado.registro, { PEDIDO_ID: null, NOTA_ID: null, SITUACAO: 'COM_ERRO', PENDENCIA: 'Produto PROD1 não cadastrado' });
        const r = await receber();
        expect(r).toMatchObject({ status: 422, corpo: { retorno: 'pedido 70010 não encontrado/integrado', mensagem: 'Produto PROD1 não cadastrado' } });
    });
    test('dois envios do mesmo pedido esperam um pelo outro', async () => {
        const ordem = [];
        const fila = (rotulo, ms) => pe.naFila('demo:1:70010', async () => { ordem.push(`${rotulo}+`); await new Promise((r) => setTimeout(r, ms)); ordem.push(`${rotulo}-`); });
        await Promise.all([fila('a', 30), fila('b', 1), fila('c', 1)]);
        expect(ordem).toEqual(['a+', 'a-', 'b+', 'b-', 'c+', 'c-']);
    });
});

describe('situação para a tela', () => {
    test('lista os parâmetros ativos com usuário que liberam a empresa e o último recebimento', async () => {
        estado.parametros.push({ ID: 6, USERNAME: 'outro', PASSWORD: 'x', ATIVO: 'N', PERMITIR_TODAS_EMPRESAS: 'S', DESCRICAO: 'Inativo' });
        const s = await pe.situacaoDaEmpresa(1);
        expect(s.parametros).toEqual([{ id: 5, descricao: 'Demander', usuario: 'demander', empresas_ativas: 1 }]);
        expect(s.ultimo_recebimento).toMatchObject({ status: 200 });
        expect(s.pedidos_recebidos).toBe(3);
        expect(JSON.stringify(s)).not.toContain('Senha-123');
    });
});
