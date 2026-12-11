/*
 * XKEYchat: cobrança automática no SAX Web (services/integracao/xkeychat_cobranca.js) — trava do desktop (ATIVO = 'N'
 * com a situação em SAXWEB_ATIVO, assumindo regra reativada no desktop), período da regra (antes/depois/vencimento,
 * cadastro, dias úteis e retroativo), descrição igual à do desktop e "uma execução por vez".
 * Rodar: npx jest test/geral/xkeychat_cobranca.test.js
 */
const mockSqls = [];
const regras = [];
const mockEstado = { travaOcupada: false };

jest.mock('../../databases/sq_principal', () => ({
    query: jest.fn(async (sql, opcoes = {}) => {
        const s = sql.replace(/\s+/g, ' ').trim();
        const r = opcoes.replacements || {};
        mockSqls.push(s);
        const { aplicar } = require('./xkeychat_cobranca.test');
        if (/parametros_cobranca_automatica p JOIN/.test(s) && /^UPDATE/.test(s)) { aplicar(s, r); return [{ affectedRows: 1 }]; }
        if (/FROM t_principal\.xkeychat_configuracao WHERE EMPRESA_ID/.test(s)) return [{ EMPRESA_ID: 1, COBRANCA_AUTOMATICA: 'S', HORA_INICIO: '00:00', HORA_FIM: '23:59', ULTIMA_COBRANCA: null }];
        if (/^INSERT IGNORE INTO t_principal\.xkeychat_trava/.test(s)) return [[], 0];
        if (/^UPDATE t_principal\.xkeychat_trava SET DONO = :dono/.test(s)) return [{ affectedRows: mockEstado.travaOcupada ? 0 : 1 }];
        if (/^SELECT p\.\* FROM/.test(s)) return [];
        return [{ affectedRows: 1 }];
    }),
}));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'),
    multiEmpresa: () => false, prefixo: () => 't', banco: (s) => `t_${s}`, porEmpresa: (f) => { const o = f(); return () => o; },
}));
jest.mock('../../services/integracao/xkeychat', () => ({ ...jest.requireActual('../../services/integracao/xkeychat'), ativo: jest.fn(async () => true) }));

/** Simula os dois UPDATE da trava sobre as regras em memória (só regras de WhatsApp da empresa). */
function aplicar(s, r) {
    const daEmpresa = regras.filter((x) => x.FILIAL === r.e && (/FORMATO IN/.test(s) ? x.FORMATO !== 'EMAIL_HTML' && x.TODOS !== 'C' : true));
    if (/SET p\.SAXWEB_ATIVO = IF\(p\.SAXWEB_ATIVO IS NULL OR p\.ATIVO = 'S', p\.ATIVO, p\.SAXWEB_ATIVO\), p\.ATIVO = 'N'/.test(s)) {
        daEmpresa.forEach((x) => { x.SAXWEB_ATIVO = x.SAXWEB_ATIVO === null || x.ATIVO === 'S' ? x.ATIVO : x.SAXWEB_ATIVO; x.ATIVO = 'N'; });
    } else if (/SET p\.ATIVO = IFNULL\(p\.SAXWEB_ATIVO, p\.ATIVO\), p\.SAXWEB_ATIVO = NULL/.test(s)) {
        daEmpresa.filter((x) => x.SAXWEB_ATIVO !== null).forEach((x) => { x.ATIVO = x.SAXWEB_ATIVO; x.SAXWEB_ATIVO = null; });
    } else throw new Error(`UPDATE não tratado: ${s}`);
}
module.exports = { aplicar };

const cobranca = require('../../services/integracao/xkeychat_cobranca');

beforeEach(() => {
    mockSqls.length = 0;
    mockEstado.travaOcupada = false;
    regras.length = 0;
    regras.push(
        { ID: 1, FILIAL: 1, FORMATO: 'WHATSAPP_OFICIAL', TODOS: 'S', ATIVO: 'S', SAXWEB_ATIVO: null },
        { ID: 2, FILIAL: 1, FORMATO: 'WHATSAPP_TEXT', TODOS: 'S', ATIVO: 'N', SAXWEB_ATIVO: null },
        { ID: 3, FILIAL: 1, FORMATO: 'EMAIL_HTML', TODOS: 'S', ATIVO: 'S', SAXWEB_ATIVO: null },
        { ID: 4, FILIAL: 1, FORMATO: 'WHATSAPP_TEXT', TODOS: 'C', ATIVO: 'S', SAXWEB_ATIVO: null },
        { ID: 5, FILIAL: 2, FORMATO: 'WHATSAPP_TEXT', TODOS: 'S', ATIVO: 'S', SAXWEB_ATIVO: null },
    );
});

describe('trava do desktop', () => {
    test('ligar na web: regras de WhatsApp da empresa ficam ATIVO = N (o serviço do desktop pula) e a situação vai para SAXWEB_ATIVO', async () => {
        await cobranca.gravarConfiguracao(1, { ligada: true, hora_inicio: '08:00', hora_fim: '18:00' }, 1);
        expect(regras.map((x) => [x.ID, x.ATIVO, x.SAXWEB_ATIVO])).toEqual([[1, 'N', 'S'], [2, 'N', 'N'], [3, 'S', null], [4, 'S', null], [5, 'S', null]]);
    });
    test('regra reativada no desktop é assumida de novo na execução seguinte', async () => {
        await cobranca.gravarConfiguracao(1, { ligada: true }, 1);
        regras[1].ATIVO = 'S'; // alguém reativou a regra 2 no desktop
        await cobranca.assumirRegras(1);
        expect([regras[1].ATIVO, regras[1].SAXWEB_ATIVO]).toEqual(['N', 'S']);
    });
    test('desligar devolve ao desktop como estava', async () => {
        await cobranca.gravarConfiguracao(1, { ligada: true }, 1);
        await cobranca.gravarConfiguracao(1, { ligada: false }, 1);
        expect(regras.map((x) => [x.ID, x.ATIVO, x.SAXWEB_ATIVO])).toEqual([[1, 'S', null], [2, 'N', null], [3, 'S', null], [4, 'S', null], [5, 'S', null]]);
    });
});

describe('regra', () => {
    test('finalizar o atendimento: só com a opção ligada e sem robô (chamado 52430)', () => {
        expect(cobranca.finalizaAtendimento({ FINALIZAR_ATENDIMENTO: 'S', CHATBOT_HELENA_ID: '' })).toBe(true);
        expect(cobranca.finalizaAtendimento({ FINALIZAR_ATENDIMENTO: 'S', CHATBOT_HELENA_ID: 'f1000000-0000-4000-8000-000000000001' })).toBe(false);
        expect(cobranca.finalizaAtendimento({ FINALIZAR_ATENDIMENTO: 'N' })).toBe(false);
        expect(cobranca.finalizaAtendimento({})).toBe(false);
    });
    test('descrição igual à do desktop (conferida em cobranca_conta_receber)', () => {
        expect(cobranca.descricaoRegra({ QUANTIDADE_DIAS: 3, CONDICAO: 'DEPOIS', CARTA_COBRANCA_ID: 7 })).toBe('Dias: 3 DEPOIS Carta de Cobrança: 7');
    });
    test('período: depois, antes, no vencimento e por cadastro', () => {
        const dia = '2026-11-18'; // quarta-feira
        expect(cobranca.periodoDaRegra({ PARAMETRO: 'VENCIMENTO', CONDICAO: 'DEPOIS', QUANTIDADE_DIAS: 3 }, dia)).toEqual({ inicio: '2026-11-15', fim: '2026-11-15' });
        expect(cobranca.periodoDaRegra({ PARAMETRO: 'VENCIMENTO', CONDICAO: 'ANTES', QUANTIDADE_DIAS: 2 }, dia)).toEqual({ inicio: '2026-11-20', fim: '2026-11-20' });
        expect(cobranca.periodoDaRegra({ PARAMETRO: 'VENCIMENTO', CONDICAO: 'VENCIMENTO', QUANTIDADE_DIAS: 9 }, dia)).toEqual({ inicio: dia, fim: dia });
        expect(cobranca.periodoDaRegra({ PARAMETRO: 'CADASTRO', CONDICAO: 'ANTES', QUANTIDADE_DIAS: 1 }, dia)).toEqual({ inicio: '2026-11-17', fim: '2026-11-17' });
    });
    test('dias úteis: não roda no sábado; na segunda com retroativo cobre o feriado de sexta (20/11) e o fim de semana', () => {
        const r = { PARAMETRO: 'VENCIMENTO', CONDICAO: 'DEPOIS', QUANTIDADE_DIAS: 1, ENVIO_EM_DIAS: 'UTEIS', ENVIO_RETROATIVO: 'S' };
        expect(cobranca.periodoDaRegra(r, '2026-11-21')).toBeNull();
        expect(cobranca.periodoDaRegra(r, '2026-11-23')).toEqual({ inicio: '2026-11-19', fim: '2026-11-22' });
        expect(cobranca.periodoDaRegra({ ...r, ENVIO_RETROATIVO: 'N' }, '2026-11-23')).toEqual({ inicio: '2026-11-22', fim: '2026-11-22' });
    });
});

describe('execução', () => {
    test('uma por vez: com a trava da empresa ocupada devolve ocupado', async () => {
        mockEstado.travaOcupada = true;
        expect(await cobranca.executarEmpresa(1, { manual: true })).toEqual({ ocupado: true });
    });
    test('sem regras ativas na web: executa, grava a última cobrança e reaplica a trava', async () => {
        const r = await cobranca.executarEmpresa(1, { manual: true });
        expect(r).toMatchObject({ regras: 0, enfileirados: 0 });
        expect(mockSqls.some((s) => /UPDATE t_principal\.xkeychat_configuracao SET ULTIMA_COBRANCA/.test(s))).toBe(true);
        expect(mockSqls.some((s) => /p\.ATIVO = 'N'/.test(s))).toBe(true);
    });
});
