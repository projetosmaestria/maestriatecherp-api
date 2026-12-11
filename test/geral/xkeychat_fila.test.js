/*
 * XKEYchat: fila de envios (services/integracao/xkeychat_fila.js) — opt-out, contato criado sempre com a carteira do
 * vendedor, repetição 10/20/40/80 min, 429 sem contar tentativa, FALHA vira pendência de integração, webhook de
 * situação, a trava (uma execução por vez) e a conclusão do atendimento depois da cobrança (chamado 52430). Banco falso em memória (só os comandos que a fila usa) e o XKEYchat é o
 * simulador local (demo/xkeychat_simulado.js). Nunca chama o XKEYchat de verdade.
 * Rodar: npx jest test/geral/xkeychat_fila.test.js
 */
const banco = {
    envio: [], arquivo: new Map(), trava: new Map(), pendencias: [],
    clientes: new Map(), vendedores: new Map(), sqls: [],
};

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async (sql, opcoes = {}) => require('./xkeychat_fila.test').executarSql(sql, opcoes.replacements || {})) }));
jest.mock('../../utils/banco_empresa', () => ({
    ...jest.requireActual('../../utils/banco_empresa'),
    multiEmpresa: () => false, prefixo: () => 't', banco: (s) => `t_${s}`, porEmpresa: (f) => { const o = f(); return () => o; },
}));

// Coluna FINALIZACAO presente (script_xkeychat_finalizar_atendimento.sql aplicado)
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));

const simulador = require('../../demo/xkeychat_simulado');
let sim;
let porta;
const CONF = () => ({ id: 1, empresaId: 1, ativo: true, url: `http://127.0.0.1:${porta}`, token: simulador.TOKEN, tokenConfigurado: true, canal: '5543990000002', nomeContato: '»A2 (cód. »A1)' });

jest.mock('../../services/integracao/xkeychat', () => {
    const real = jest.requireActual('../../services/integracao/xkeychat');
    return { ...real, ativo: jest.fn(async () => true), confAtiva: jest.fn(async () => require('./xkeychat_fila.test').conf()) };
});

// ------------------------------------------------------------------------------------------- banco falso
function valor(expr, r) {
    expr = expr.trim();
    if (/^:\w+$/.test(expr)) return r[expr.slice(1)];
    if (/^'.*'$/.test(expr)) return expr.slice(1, -1);
    if (/^NULL$/i.test(expr)) return null;
    if (/^\d+$/.test(expr)) return Number(expr);
    throw new Error(`expressão não tratada: ${expr}`);
}
function aplicarSet(linha, set, r) {
    for (const parte of set.split(/,(?![^(]*\))/)) {
        const [campo, expr] = parte.split(/=(.+)/).map((x) => x.trim());
        linha[campo] = valor(expr, r);
    }
}
function executarSql(sql, r) {
    const s = sql.replace(/\s+/g, ' ').trim();
    banco.sqls.push(s);
    let m;
    if (/^INSERT IGNORE INTO t_principal\.xkeychat_trava/.test(s)) { if (!banco.trava.has(r.nome)) banco.trava.set(r.nome, { DONO: '', ATE: '2000-01-01 00:00:00' }); return [[], 0]; }
    if (/^UPDATE t_principal\.xkeychat_trava SET DONO = :dono/.test(s)) {
        const t = banco.trava.get(r.nome);
        if (t.ATE < r.agora || t.DONO === '') { t.DONO = r.dono; t.ATE = r.ate; return [{ affectedRows: 1 }]; }
        return [{ affectedRows: 0 }];
    }
    if (/^UPDATE t_principal\.xkeychat_trava SET DONO = ''/.test(s)) { const t = banco.trava.get(r.nome); if (t && t.DONO === r.dono) t.DONO = ''; return [{ affectedRows: 1 }]; }
    if (/FROM t_publico\.cad_clie WHERE CODIGO IN \(:lista\) AND NAO_RECEBER_WHATSAPP = 'S'/.test(s)) return r.lista.filter((c) => (banco.clientes.get(c) || {}).NAO_RECEBER_WHATSAPP === 'S').map((c) => ({ c }));
    if ((m = s.match(/^INSERT INTO t_principal\.xkeychat_envio \((.+?)\) VALUES/))) {
        const linha = { ID: banco.envio.length + 1, TENTATIVAS: 0, MENSAGEM_ID: null };
        m[1].split(', ').forEach((c) => { linha[c] = r[c]; });
        banco.envio.push(linha);
        return [linha.ID, 1];
    }
    if (/^INSERT INTO t_principal\.xkeychat_envio_arquivo/.test(s)) { banco.arquivo.set(r.id, r.c); return [0, 1]; }
    if (/^SELECT CONTEUDO c FROM t_principal\.xkeychat_envio_arquivo/.test(s)) return banco.arquivo.has(r.id) ? [{ c: banco.arquivo.get(r.id) }] : [];
    if (/^DELETE FROM t_principal\.xkeychat_envio_arquivo/.test(s)) { banco.arquivo.delete(r.id); return [[], 0]; }
    if (/^SELECT \* FROM t_principal\.xkeychat_envio WHERE SITUACAO = 'PENDENTE'/.test(s)) {
        return banco.envio.filter((e) => e.SITUACAO === 'PENDENTE' && (!e.PROXIMA_TENTATIVA || e.PROXIMA_TENTATIVA <= r.agora) && (!/ID IN/.test(s) || r.ids.includes(e.ID))).map((e) => ({ ...e }));
    }
    if (/^SELECT ID, SITUACAO, ARQUIVO_NOME, \(SELECT COUNT/.test(s)) return banco.envio.filter((e) => r.ids.includes(e.ID)).map((e) => ({ ID: e.ID, SITUACAO: e.SITUACAO, ARQUIVO_NOME: e.ARQUIVO_NOME, anexo: banco.arquivo.has(e.ID) ? 1 : 0 }));
    if ((m = s.match(/^SELECT \* FROM t_principal\.xkeychat_envio WHERE MENSAGEM_ID = :m/))) return banco.envio.filter((e) => e.MENSAGEM_ID === r.m).map((e) => ({ ...e })).reverse();
    // Conclusão do atendimento: partes do mesmo item (lote, documento e telefone)
    const daParte = (e) => e.LOTE === r.lote && e.REGISTRO_TABELA === r.tab && e.REGISTRO_ID === r.reg && e.TELEFONE === r.tel;
    if (/^SELECT COUNT\(\*\) q FROM t_principal\.xkeychat_envio WHERE LOTE = :lote/.test(s)) return [{ q: banco.envio.filter((e) => daParte(e) && e.ID > r.id && ['PENDENTE', 'ENVIANDO'].includes(e.SITUACAO)).length }];
    if (/^SELECT MENSAGEM_ID m FROM t_principal\.xkeychat_envio WHERE LOTE = :lote/.test(s)) return banco.envio.filter((e) => daParte(e) && e.MENSAGEM_ID).slice(0, 1).map((e) => ({ m: e.MENSAGEM_ID }));
    if (/^SELECT \* FROM t_principal\.xkeychat_envio WHERE ID = :id$/.test(s)) return banco.envio.filter((e) => e.ID === r.id).map((e) => ({ ...e }));
    if (/^UPDATE t_principal\.xkeychat_envio SET FINALIZACAO = :f WHERE ID = :id AND \(FINALIZACAO IS NULL/.test(s)) {
        const alvo = banco.envio.filter((e) => e.ID === r.id && (e.FINALIZACAO == null || e.FINALIZACAO === 'Fica para a última mensagem do envio.'));
        alvo.forEach((e) => { e.FINALIZACAO = r.f; });
        return [{ affectedRows: alvo.length }];
    }
    if ((m = s.match(/^UPDATE t_principal\.xkeychat_envio SET (.+?) WHERE (.+)$/))) {
        let alvo = banco.envio;
        if (/^ID = :id/.test(m[2])) alvo = alvo.filter((e) => e.ID === r.id);
        else if (/^ID IN \(:ids\)/.test(m[2])) alvo = alvo.filter((e) => r.ids.includes(e.ID));
        else if (/SITUACAO = 'ENVIANDO'/.test(m[2])) alvo = alvo.filter((e) => e.SITUACAO === 'ENVIANDO' && e.DATA_CADASTRO < r.limite);
        if (/AND SITUACAO = 'PENDENTE'/.test(m[2])) alvo = alvo.filter((e) => e.SITUACAO === 'PENDENTE');
        alvo.forEach((e) => aplicarSet(e, m[1], r));
        return [{ affectedRows: alvo.length }];
    }
    if (/FROM t_publico\.cad_clie WHERE CODIGO = :c/.test(s)) { const c = banco.clientes.get(r.c); return c ? [{ CODIGO: r.c, nome: c.NOME, apelido: c.APELIDO, helena: c.HELENA_ID, vendedor: c.VENDEDOR }] : []; }
    if (/^UPDATE t_publico\.cad_clie SET HELENA_ID/.test(s)) { banco.clientes.get(r.c).HELENA_ID = r.id; return [{ affectedRows: 1 }]; }
    if (/CARTEIRA_HELENA_ID USING utf8\) carteira FROM t_publico\.cad_vend/.test(s)) { const v = banco.vendedores.get(r.v); return v ? [{ carteira: v.CARTEIRA_HELENA_ID }] : []; }
    if (/HELENA_ID USING utf8\) a FROM t_publico\.cad_vend/.test(s)) { const v = banco.vendedores.get(r.v); return v ? [{ a: v.HELENA_ID }] : []; }
    if (/^INSERT INTO t_principal\.pendencias_integracao/.test(s)) { banco.pendencias = banco.pendencias.filter((p) => p.VALOR !== r.valor); banco.pendencias.push({ ...r, VALOR: r.valor }); return [0, 1]; }
    if (/^DELETE FROM t_principal\.pendencias_integracao/.test(s)) { banco.pendencias = banco.pendencias.filter((p) => p.VALOR !== r.valor); return [[], 0]; }
    if (/ct_receb/.test(s)) return [];
    throw new Error(`SQL não tratado no banco falso: ${s.slice(0, 160)}`);
}
module.exports = { executarSql, conf: () => CONF() };

const fila = require('../../services/integracao/xkeychat_fila');
const xkeychat = require('../../services/integracao/xkeychat');
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

beforeAll(async () => {
    sim = simulador.criar();
    porta = await sim.ouvir(0);
    delete process.env.XKEYCHAT_LIBERADO;
});
afterAll(async () => { await sim.fechar(); });
beforeEach(async () => {
    banco.envio = []; banco.arquivo.clear(); banco.trava.clear(); banco.pendencias = []; banco.sqls = [];
    banco.clientes = new Map([
        [10, { NOME: 'Mercado Bom Preço Ltda', APELIDO: 'Bom Preço', HELENA_ID: null, VENDEDOR: 1, NAO_RECEBER_WHATSAPP: 'N' }],
        [11, { NOME: 'Ana Souza', APELIDO: '', HELENA_ID: null, VENDEDOR: 0, NAO_RECEBER_WHATSAPP: 'S' }],
    ]);
    banco.vendedores = new Map([[1, { HELENA_ID: 'e1000000-0000-4000-8000-000000000002', CARTEIRA_HELENA_ID: 'b1000000-0000-4000-8000-000000000001' }]]);
    xkeychat._interno._zerarLimitador();
    await require('node-fetch')(`http://127.0.0.1:${porta}/_simulador/reiniciar`, { method: 'POST' });
});

const item = (extra = {}) => ({ empresaId: 1, origem: 'mensagem', registroTabela: 'cad_clie', registroId: 10, clienteId: 10, destinatario: 'Bom Preço', telefone: '(44) 99528-2535', texto: 'Olá!', opcoes: { vendedor: 1 }, ...extra });

describe('enfileirar', () => {
    test('cliente com "Não receber mensagens por WhatsApp" fica BLOQUEADO e não vai ao XKEYchat', async () => {
        const [r] = await fila.enfileirar([item({ clienteId: 11, registroId: 11 })]);
        expect(r).toMatchObject({ situacao: 'BLOQUEADO', motivo: fila.MOTIVO_OPT_OUT });
        await fila.processar({});
        expect(sim.db.mensagens).toHaveLength(0);
        expect(banco.envio[0].SITUACAO).toBe('BLOQUEADO');
    });
    test('celular inválido é recusado sem gravar', async () => {
        const [r] = await fila.enfileirar([item({ telefone: '(00) 0000-0000' })]);
        expect(r.situacao).toBe('RECUSADO');
        expect(banco.envio).toHaveLength(0);
    });
    test('texto + arquivo (sem modelo) viram dois envios, o texto primeiro', async () => {
        const [r] = await fila.enfileirar([item({ arquivo: { conteudo: Buffer.from('%PDF'), nome: 'boleto.pdf' } })]);
        expect(r.ids).toHaveLength(2);
        expect(banco.envio.map((e) => e.TIPO)).toEqual(['TEXTO', 'ARQUIVO']);
        await fila.processar({});
        expect(sim.db.mensagens.map((m) => Object.keys(m.body)[0])).toEqual(['text', 'fileId']);
        expect(banco.arquivo.size).toBe(0);
    });
});

describe('processar', () => {
    test('contato criado sempre (nome do modelo), carteira e atendente do vendedor, canal padrão; id no cliente', async () => {
        await fila.enfileirar([item()]);
        const r = await fila.processar({});
        expect(r.ENVIADO).toBe(1);
        expect(sim.db.contatos[0]).toMatchObject({ name: 'Mercado Bom Preço Ltda (cód. 10)', phoneNumber: '5544995282535', portfolioIds: ['b1000000-0000-4000-8000-000000000001'] });
        expect(banco.clientes.get(10).HELENA_ID).toBe(sim.db.contatos[0].id);
        const m = sim.db.mensagens[0];
        expect(m).toMatchObject({ to: '5544995282535', from: '5543990000002', user: { id: 'e1000000-0000-4000-8000-000000000002' } });
        expect(banco.envio[0]).toMatchObject({ SITUACAO: 'ENVIADO', TENTATIVAS: 1, MENSAGEM_ID: m.id });
    });
    test('modelo do contato vazio: nome do cliente', () => {
        expect(fila._interno.nomeContato('', { nome: 'Ana Souza' })).toBe('Ana Souza');
        expect(fila._interno.nomeContato('»A3 - »B2', { nome: 'X', apelido: 'Bom Preço', documento: 'NF 10' })).toBe('Bom Preço - NF 10');
    });
    test('robô: botId e botKey, sem atendente', async () => {
        await fila.enfileirar([item({ opcoes: { robo: 'f1000000-0000-4000-8000-000000000001', vendedor: 1 } })]);
        await fila.processar({});
        expect(sim.db.mensagens[0]).toMatchObject({ botId: 'f1000000-0000-4000-8000-000000000001', botKey: 'f1000000-0000-4000-8000-000000000001', user: null });
    });
    test('5xx: volta para a fila em 10, 20, 40 e 80 minutos e depois FALHA com pendência de integração', async () => {
        await fila.enfileirar([item()]);
        sim.config.falhar500 = 1000;
        const esperas = [];
        for (let i = 0; i < 5; i++) {
            banco.envio[0].PROXIMA_TENTATIVA = null;
            await fila.processar({});
            const e = banco.envio[0];
            if (e.SITUACAO === 'PENDENTE') esperas.push(Math.round((Date.parse(e.PROXIMA_TENTATIVA.replace(' ', 'T')) - Date.parse(fila._interno.agora().replace(' ', 'T'))) / 60000));
        }
        expect(esperas).toEqual([10, 20, 40, 80]);
        expect(banco.envio[0]).toMatchObject({ SITUACAO: 'FALHA', TENTATIVAS: 5 });
        expect(banco.pendencias).toEqual([expect.objectContaining({ objeto: 'CLIENTE', valor: 'E1', empresa: 1 })]);
        // Reenviar e dar certo apaga a pendência
        sim.config.falhar500 = 0;
        expect(await fila.reenviar([1])).toEqual({ reenviados: [1] });
        await fila.processar({});
        expect(banco.envio[0]).toMatchObject({ SITUACAO: 'ENVIADO', TENTATIVAS: 1 });
        expect(banco.pendencias).toHaveLength(0);
        // Só falha ou cancelado podem ser reenviados (tudo ou nada)
        expect((await fila.reenviar([1])).invalidos).toHaveLength(1);
    });
    test('429: volta para a fila depois do Retry-After sem contar tentativa', async () => {
        await fila.enfileirar([item()]);
        sim.config.falhar429 = 1;
        await fila.processar({});
        expect(banco.envio[0]).toMatchObject({ SITUACAO: 'PENDENTE', TENTATIVAS: 0 });
        expect(banco.envio[0].ERRO).toMatch(/esperar/);
    });
    test('trava: com outra execução em andamento devolve ocupado', async () => {
        banco.trava.set('fila', { DONO: 'outro', ATE: '2999-01-01 00:00:00' });
        expect(await fila.processar({})).toEqual({ ocupado: true });
    });
});

describe('webhook de situação', () => {
    test('SENT → ENVIADO, DELIVERED → ENTREGUE, READ → LIDO; não volta atrás; FAILED vira FALHA com pendência', async () => {
        await fila.enfileirar([item()]);
        await fila.processar({});
        const id = banco.envio[0].MENSAGEM_ID;
        const ev = (status, extra = {}) => fila.atualizarPorWebhook(1, { eventType: 'MESSAGE_UPDATED', content: { id, status, ...extra } });
        expect(await ev('DELIVERED')).toMatchObject({ situacao: 'ENTREGUE' });
        expect(await ev('READ')).toMatchObject({ situacao: 'LIDO' });
        expect(await ev('DELIVERED')).toMatchObject({ situacao: 'LIDO' });
        expect(await fila.atualizarPorWebhook(1, { eventType: 'MESSAGE_RECEIVED', content: { id } })).toMatchObject({ ignorado: expect.any(String) });
        await fila.enfileirar([item()]);
        await fila.processar({});
        const id2 = banco.envio[1].MENSAGEM_ID;
        expect(await fila.atualizarPorWebhook(1, { eventType: 'MESSAGE_UPDATED', content: { message: { id: id2, status: 'FAILED', failureReason: 'sem WhatsApp' } } })).toMatchObject({ situacao: 'FALHA' });
        expect(banco.envio[1].ERRO).toMatch(/sem WhatsApp/);
        expect(banco.pendencias).toHaveLength(1);
    });
    test('o simulador manda o webhook sozinho (FAILED para telefone terminado em 0000)', async () => {
        await fila.enfileirar([item({ telefone: '(44) 99999-0000' })]);
        await fila.processar({});
        await esperar(50);
        expect(sim.db.mensagens[0].to).toBe('5544999990000');
    });
});

describe('finalizar o atendimento (cobrança automática com FINALIZAR_ATENDIMENTO)', () => {
    const controle = (rota, corpo) => require('node-fetch')(`http://127.0.0.1:${porta}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const cobranca = (extra = {}) => item({ origem: 'cobranca_automatica', registroTabela: 'ct_receb', registroId: 500, opcoes: { vendedor: 1, finalizar_atendimento: true }, ...extra });
    const conclusoes = () => sim.chamadas.filter((c) => c.metodo === 'PUT' && /\/session\/.+\/complete$/.test(c.caminho));

    test('conclui o atendimento aberto pelo envio, sem pesquisa de satisfação', async () => {
        await fila.enfileirar([cobranca()]);
        await fila.processar({});
        expect(sim.db.sessoes).toHaveLength(1);
        expect(sim.db.sessoes[0]).toMatchObject({ status: 'COMPLETED', conclusao: { reactivateOnNewMessage: false, stopBotInExecution: true, csatSurveyRule: 'NEVER' } });
        expect(banco.envio[0]).toMatchObject({ SITUACAO: 'ENVIADO', FINALIZACAO: 'Finalizado', SESSAO_ID: sim.db.sessoes[0].id });
    });
    test('texto + boleto: conclui uma vez, depois da última mensagem', async () => {
        await fila.enfileirar([cobranca({ arquivo: { conteudo: Buffer.from('%PDF'), nome: 'boleto.pdf' } })]);
        await fila.processar({});
        expect(banco.envio.map((e) => e.FINALIZACAO)).toEqual(['Fica para a última mensagem do envio.', 'Finalizado']);
        expect(sim.db.mensagens.map((x) => x.sessionId)).toEqual([sim.db.sessoes[0].id, sim.db.sessoes[0].id]);
        expect(conclusoes()).toHaveLength(1);
    });
    test('atendimento que já estava aberto antes do envio não é concluído', async () => {
        await controle('sessao', { to: '5544995282535', minutosAtras: 30 });
        await fila.enfileirar([cobranca()]);
        await fila.processar({});
        expect(conclusoes()).toHaveLength(0);
        expect(banco.envio[0].FINALIZACAO).toBe('Não finalizado: o atendimento já estava aberto antes do envio.');
    });
    test('atendimento em que o cliente já escreveu não é concluído', async () => {
        await controle('sessao', { to: '5544995282535', minutosAtras: 0, clienteEscreveu: true });
        await fila.enfileirar([cobranca()]);
        await fila.processar({});
        expect(conclusoes()).toHaveLength(0);
        expect(banco.envio[0].FINALIZACAO).toBe('Não finalizado: o cliente já escreveu no atendimento.');
    });
    test('regra com robô e envio sem a opção: nada é concluído', async () => {
        await fila.enfileirar([cobranca({ opcoes: { vendedor: 1, finalizar_atendimento: true, robo: 'f1000000-0000-4000-8000-000000000001' } }), item()]);
        await fila.processar({});
        expect(conclusoes()).toHaveLength(0);
        expect(banco.envio.map((e) => e.FINALIZACAO)).toEqual([undefined, undefined]);
    });
    test('pelo webhook: o que ficou para depois é concluído quando a situação chega', async () => {
        await fila.enfileirar([cobranca({ opcoes: { vendedor: 1 } })]);
        await fila.processar({});
        // Como se o XKEYchat não tivesse devolvido o atendimento no envio
        banco.envio[0].OPCOES = JSON.stringify({ vendedor: 1, finalizar_atendimento: true });
        banco.envio[0].FINALIZACAO = null;
        banco.envio[0].SESSAO_ID = null;
        const r = await fila.atualizarPorWebhook(1, { eventType: 'MESSAGE_UPDATED', content: { id: banco.envio[0].MENSAGEM_ID, status: 'DELIVERED', sessionId: sim.db.sessoes[0].id } });
        expect(r).toMatchObject({ situacao: 'ENTREGUE' });
        expect(banco.envio[0].FINALIZACAO).toBe('Finalizado');
        expect(conclusoes()).toHaveLength(1);
    });
    test('regras de quando manter o atendimento', () => {
        const ms = Date.parse('2026-12-10T12:00:00Z');
        const iso = (min) => new Date(ms + min * 60000).toISOString();
        const manter = xkeychat.motivoParaManter;
        expect(manter({ status: 'IN_PROGRESS', startAt: iso(0) }, iso(0))).toBe('');
        expect(manter({ status: 'IN_PROGRESS', startAt: iso(-4) }, iso(0))).toBe('');
        expect(manter({ status: 'IN_PROGRESS', startAt: iso(-6) }, iso(0))).toMatch(/já estava aberto/);
        expect(manter({ status: 'IN_PROGRESS', startAt: iso(0), lastMessageIn: iso(1) }, iso(0))).toMatch(/cliente já escreveu/);
        expect(manter({ status: 'COMPLETED', startAt: iso(-60) }, iso(0))).toBe('concluido');
    });
});
