/*
 * Testes do envio das fotos e do preço promocional à Mercos (etapa 5): só as fotos novas ou alteradas, por código da
 * Mercos; promoção criada, atualizada, encerrada e recriada; corpo da promoção como o desktop. Cliente Mercos falso e
 * banco simulado (opcoes.dados); nunca chama a Mercos real.
 * Rodar: npx jest test/integracao/mercos_fotos_promocao
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const fp = require('../../services/integracao/mercos/fotos_promocao');

const conf = (valores = {}) => ({ id: 7, empresaId: 1, ativo: true, processadoPor: 'WEB', urlBase: 'http://sim', applicationToken: 'a', companyToken: 'c', valores: { somente_site: 'S', integrar_produtos: 'S', ...valores } });

function clienteFalso(respostas = {}) {
    const chamadas = [];
    return {
        chamadas,
        async enviar(empresa, metodo, caminho, corpo) {
            chamadas.push({ metodo, caminho, corpo });
            const r = respostas[`${metodo} ${caminho}`];
            if (r instanceof Error) throw r;
            return typeof r === 'function' ? r(corpo) : (r !== undefined ? r : { json: null, id: null });
        },
        async get() { return null; },
    };
}
const erro404 = () => Object.assign(new Error('não encontrado'), { statusMercos: 404 });

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const JPG2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9, 9, 9, 9, 9]);

function base(x = {}) {
    const enviadas = new Map(x.enviadas || []);
    const gravadas = [];
    const promocoes = (x.promocoes || []).slice();
    const apagadas = [];
    return {
        gravadas, promocoes, apagadas,
        dados: {
            produto: async () => (x.produto === null ? null : { codigo: 10, descricao: 'Parafuso', site: true, ativo: true, ...x.produto }),
            unidades: async () => [{ unidade: 1, sigla: 'UN', padrao: true, fatorQtde: 1, fatorValor: 1 }, { unidade: 3, sigla: 'CX', padrao: false, fatorQtde: 10, fatorValor: 9 }],
            siglasDasUnidades: async () => new Map([[1, 'UN'], [3, 'CX']]),
            codigos: async () => x.codigos || [{ id: 1, mercos: '9100', unidade: 1 }],
            naFila: async () => !!x.naFila,
            fotos: async () => x.fotos || [{ codigo: 501, seq: 1, foto: 'a' }, { codigo: 502, seq: 2, foto: 'b' }],
            conteudo: async (f) => (x.conteudo ? x.conteudo(f) : { buffer: f.codigo === 502 ? JPG2 : JPG, mime: 'image/jpeg' }),
            fotosEnviadas: async (empresa, mercos) => enviadas.get(mercos) || new Map(),
            gravarFotoEnviada: async (g) => { gravadas.push(g); },
            precoNaTabela: async () => (x.linha === null ? null : { preco: 100, promocao: 80, validade: '', marcada: true, ...x.linha }),
            tabela: async () => (x.tabela === null ? null : { codigo: 2, nome: 'Varejo', site: true, ...x.tabela }),
            promocao: async (produto, tabela, empresa, mercos) => promocoes.find((p) => p.mercos === mercos) || null,
            gravarPromocao: async (g) => { promocoes.push({ ...g, gravada: true }); },
            apagarPromocao: async (id) => { apagadas.push(id); },
            hoje: () => '2026-12-19',
        },
    };
}

describe('FOTO_PRODUTO', () => {
    test('envia todas as fotos na primeira vez, com o código, a ordem e o base64', async () => {
        const b = base();
        const c = clienteFalso({ 'POST /imagens_produto': { id: 880001 } });
        const r = await fp.processarFotos(conf(), c, 10, {}, { dados: b.dados });
        expect(r).toMatchObject({ ok: true });
        expect(c.chamadas.map((x) => [x.caminho, x.corpo.produto_id, x.corpo.ordem])).toEqual([['/imagens_produto', 9100, 1], ['/imagens_produto', 9100, 2]]);
        expect(c.chamadas[0].corpo.imagem_base64).toBe(JPG.toString('base64'));
        expect(b.gravadas).toHaveLength(2);
        expect(b.gravadas[0]).toMatchObject({ empresa: 1, mercos: '9100', foto: 501, ordem: 1, imagem: 880001 });
    });

    test('só a foto nova ou com o conteúdo alterado vai (as iguais não se repetem)', async () => {
        const hash = require('crypto').createHash('sha1').update(JPG).digest('hex');
        const b = base({ enviadas: [['9100', new Map([[501, hash], [502, 'outro-hash']])]] });
        const c = clienteFalso();
        const r = await fp.processarFotos(conf(), c, 10, {}, { dados: b.dados });
        expect(c.chamadas).toHaveLength(1);
        expect(c.chamadas[0].corpo.ordem).toBe(2);
        expect(r.mensagem).toMatch(/1 foto\(s\) enviada\(s\), 1 já estavam/);
    });

    test('tudo já enviado: nada a enviar, sem chamar a Mercos', async () => {
        const h = (buf) => require('crypto').createHash('sha1').update(buf).digest('hex');
        const b = base({ enviadas: [['9100', new Map([[501, h(JPG)], [502, h(JPG2)]])]] });
        const c = clienteFalso();
        const r = await fp.processarFotos(conf(), c, 10, {}, { dados: b.dados });
        expect(r).toMatchObject({ ok: true, nada: true });
        expect(c.chamadas).toHaveLength(0);
    });

    test('um envio por código da Mercos (uma por unidade)', async () => {
        const b = base({ codigos: [{ id: 1, mercos: '9100', unidade: 1 }, { id: 2, mercos: '9101', unidade: 3 }], fotos: [{ codigo: 501, seq: 1, foto: 'a' }] });
        const c = clienteFalso();
        await fp.processarFotos(conf(), c, 10, {}, { dados: b.dados });
        expect(c.chamadas.map((x) => x.corpo.produto_id)).toEqual([9100, 9101]);
    });

    test('regras do produto, sem código, foto ilegível e formato recusado', async () => {
        expect(await fp.processarFotos(conf({ somente_site: 'N' }), clienteFalso(), 10, {}, { dados: base().dados })).toMatchObject({ ok: true, nada: true });
        expect(await fp.processarFotos(conf(), clienteFalso(), 10, {}, { dados: base({ produto: { site: false } }).dados })).toMatchObject({ ok: true, nada: true });
        expect(await fp.processarFotos(conf(), clienteFalso(), 10, {}, { dados: base({ codigos: [], naFila: true }).dados })).toMatchObject({ ok: false, aguardar: true });
        expect(await fp.processarFotos(conf(), clienteFalso(), 10, {}, { dados: base({ codigos: [] }).dados })).toMatchObject({ ok: false, definitivo: true });
        const ausente = await fp.processarFotos(conf(), clienteFalso(), 10, {}, { dados: base({ conteudo: () => ({ ausente: '10-001.jpg' }) }).dados });
        expect(ausente.ok).toBe(false);
        expect(ausente.mensagem).toMatch(/10-001\.jpg.*pasta de fotos/);
        expect(await fp.processarFotos(conf(), clienteFalso(), 10, {}, { dados: base({ conteudo: () => ({ buffer: JPG, mime: 'image/webp' }) }).dados })).toMatchObject({ definitivo: true });
    });

    test('erro da Mercos para no código e vira erro da pendência', async () => {
        const b = base();
        const c = clienteFalso({ 'POST /imagens_produto': new Error('Mercos: imagem grande demais') });
        const r = await fp.processarFotos(conf(), c, 10, {}, { dados: b.dados });
        expect(r.ok).toBe(false);
        expect(c.chamadas).toHaveLength(1);
        expect(b.gravadas).toHaveLength(0);
    });
});

describe('PRECO_PROMOCIONAL', () => {
    test('corpo como o desktop: desconto em %, nome com a data final e validade', () => {
        const corpo = fp.corpoPromocao({ produto: 10, mercos: '9100', linha: { preco: 100, promocao: 80, validade: '2027-01-31', marcada: true }, unidade: { padrao: true }, hoje: '2026-12-19' });
        expect(corpo).toEqual({ nome: 'promocao-10-2027-01-31', data_inicial: '2026-12-19', data_final: '2027-01-31', regras: [{ produto_id: 9100, desconto: 20 }] });
        const sem = fp.corpoPromocao({ produto: 10, mercos: '9100', linha: { preco: 30, promocao: 25, validade: '', marcada: true }, unidade: { padrao: false, fatorValor: 12 }, hoje: '2026-12-19' });
        expect(sem.data_final).toBe('2027-01-18');
        expect(sem.regras[0].desconto).toBe(16.67);
        const fim = fp.corpoPromocao({ produto: 10, mercos: '9100', linha: { preco: 30, promocao: 25, marcada: false }, unidade: { padrao: true }, hoje: '2026-12-19' });
        expect([fim.data_inicial, fim.data_final]).toEqual(['2026-12-18', '2026-12-18']);
    });

    test('promoção marcada sem controle: cria e grava o código e a regra por empresa e código', async () => {
        const b = base();
        const c = clienteFalso({ 'POST /promocoes': { json: { id: 66, regras: [{ regra_id: 661 }] } } });
        const r = await fp.processarPromocao(conf(), c, 10, { tabela: 2 }, { dados: b.dados });
        expect(r).toMatchObject({ ok: true });
        expect(c.chamadas[0].metodo).toBe('POST');
        expect(b.promocoes[0]).toMatchObject({ produto: 10, tabela: 2, empresa: 1, mercos: '9100', promocao: 66, regra: 661 });
    });

    test('com controle: PUT; controle apagado na Mercos (404): cria outra', async () => {
        const b = base({ promocoes: [{ id: 5, promocao: 66, mercos: '9100' }] });
        const c = clienteFalso();
        await fp.processarPromocao(conf(), c, 10, { tabela: 2 }, { dados: b.dados });
        expect(c.chamadas.map((x) => `${x.metodo} ${x.caminho}`)).toEqual(['PUT /promocoes/66']);
        const b2 = base({ promocoes: [{ id: 5, promocao: 66, mercos: '9100' }] });
        const c2 = clienteFalso({ 'PUT /promocoes/66': erro404(), 'POST /promocoes': { json: { id: 67, regras: [] } } });
        const r2 = await fp.processarPromocao(conf(), c2, 10, { tabela: 2 }, { dados: b2.dados });
        expect(r2.ok).toBe(true);
        expect(b2.apagadas).toEqual([5]);
        expect(c2.chamadas.map((x) => x.metodo)).toEqual(['PUT', 'POST']);
    });

    test('desmarcada: encerra a promoção criada (ontem) e apaga o controle; sem controle, nada', async () => {
        const b = base({ linha: { marcada: false }, promocoes: [{ id: 5, promocao: 66, mercos: '9100' }] });
        const c = clienteFalso();
        const r = await fp.processarPromocao(conf(), c, 10, { tabela: 2 }, { dados: b.dados });
        expect(r.ok).toBe(true);
        expect(c.chamadas[0].corpo).toMatchObject({ data_inicial: '2026-12-18', data_final: '2026-12-18' });
        expect(b.apagadas).toEqual([5]);
        const c2 = clienteFalso();
        expect(await fp.processarPromocao(conf(), c2, 10, { tabela: 2 }, { dados: base({ linha: { marcada: false } }).dados })).toMatchObject({ ok: true, nada: true });
        expect(c2.chamadas).toHaveLength(0);
    });

    test('tabela sem "Site", sem tabela, sem preço e produto sem código', async () => {
        expect(await fp.processarPromocao(conf(), clienteFalso(), 10, { tabela: 2 }, { dados: base({ tabela: { site: false } }).dados })).toMatchObject({ nada: true });
        expect(await fp.processarPromocao(conf(), clienteFalso(), 10, { tabela: 0 }, { dados: base().dados })).toMatchObject({ nada: true });
        expect(await fp.processarPromocao(conf(), clienteFalso(), 10, { tabela: 2 }, { dados: base({ linha: { preco: 0 } }).dados })).toMatchObject({ definitivo: true });
        expect(await fp.processarPromocao(conf(), clienteFalso(), 10, { tabela: 2 }, { dados: base({ codigos: [] }).dados })).toMatchObject({ definitivo: true });
        expect(await fp.processarPromocao(conf(), clienteFalso(), 10, { tabela: 2 }, { dados: base({ codigos: [], naFila: true }).dados })).toMatchObject({ aguardar: true });
    });
});
