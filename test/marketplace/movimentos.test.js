const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const movimentos = require('../../services/marketplace/mercado_livre/movimentos');
const leitor = require('../../services/marketplace/mercado_livre/leitor_liberacoes');
const relatorio = require('../../services/marketplace/mercado_livre/relatorio_liberacoes');
const faturamento = require('../../services/marketplace/mercado_livre/faturamento');
const http = require('../../services/marketplace/mercado_livre/http');

const CSV = fs.readFileSync(path.join(__dirname, 'dados', 'liberacoes_ficticio.csv'));

/** Banco falso em memória: só o que movimentos.js usa (SELECT de chaves, INSERT, UPDATE do arquivo). */
function bancoFalso() {
    const tabela = { movimentos: [], arquivos: [] };
    return {
        tabela,
        async query(sql, { type, replacements }) {
            if (/FROM \S+\.marketplace_arquivo WHERE/.test(sql)) return tabela.arquivos.filter((a) => a.hash === replacements.hash).map((a) => ({ id: a.id }));
            if (/INSERT INTO \S+\.marketplace_arquivo/.test(sql)) { tabela.arquivos.push({ id: tabela.arquivos.length + 1, ...replacements }); return [tabela.arquivos.length, 1]; }
            if (/SELECT CHAVE AS chave/.test(sql)) return tabela.movimentos.filter((m) => replacements.chaves.includes(m.CHAVE)).map((m) => ({ chave: m.CHAVE }));
            if (/INSERT INTO \S+\.marketplace_movimento/.test(sql)) {
                const n = Object.keys(replacements).filter((k) => k.startsWith('CHAVE_')).length;
                for (let i = 0; i < n; i++) {
                    const linha = {};
                    for (const [col] of movimentos.COLUNAS) linha[col] = replacements[`${col}_${i}`];
                    if (tabela.movimentos.some((m) => m.CHAVE === linha.CHAVE)) throw new Error('Duplicate entry');
                    tabela.movimentos.push(linha);
                }
                return [tabela.movimentos.length, n];
            }
            if (/UPDATE \S+\.marketplace_arquivo/.test(sql)) return [null, 1];
            throw new Error(`SQL inesperado (${type}): ${sql.slice(0, 60)}`);
        },
    };
}

describe('chave e gravação idempotente dos movimentos', () => {
    const lidos = leitor.lerArquivo(CSV, 'x.csv').movimentos;

    test('a mesma linha dá a mesma chave; linhas iguais no mesmo arquivo ganham ocorrência', () => {
        const a = movimentos.prepararMovimentos(lidos);
        const b = movimentos.prepararMovimentos(lidos);
        expect(a.map((m) => m.chave)).toEqual(b.map((m) => m.chave));
        expect(new Set(a.map((m) => m.chave)).size).toBe(a.length);
        const repetidas = movimentos.prepararMovimentos([lidos[0], lidos[0]]);
        expect(repetidas[0].chave).not.toBe(repetidas[1].chave);
        expect(a[0].chave).toMatch(/^[0-9a-f]{64}$/);
    });

    test('o saldo e o tipo de registro não entram na chave (mesmo movimento pela API e pelo arquivo do painel)', () => {
        const semSaldo = { ...lidos[0], saldo: null, tipoRegistro: '' };
        expect(movimentos.prepararMovimentos([semSaldo])[0].chave).toBe(movimentos.prepararMovimentos([lidos[0]])[0].chave);
        const outroDia = { ...lidos[0], dataLiberacao: '2026-11-01 09:15:20' };
        expect(movimentos.prepararMovimentos([outroDia])[0].chave).not.toBe(movimentos.prepararMovimentos([lidos[0]])[0].chave);
    });

    test('importar duas vezes não duplica; o mesmo arquivo reaproveita o registro', async () => {
        const db = bancoFalso();
        const o = { db, banco: 'tmp_principal' };
        const dados = { contaId: 1, empresaId: 2, fonte: 'LIBERACAO', origem: 'ARQUIVO', movimentos: lidos, arquivo: { nome: 'x.csv', conteudo: CSV } };
        const primeira = await movimentos.gravar(dados, null, o);
        expect(primeira).toEqual({ total: 6, novos: 6, existentes: 0, substituidos: 0, arquivoId: 1, arquivoRepetido: false });
        const segunda = await movimentos.gravar(dados, null, o);
        expect(segunda).toEqual({ total: 6, novos: 0, existentes: 6, substituidos: 0, arquivoId: 1, arquivoRepetido: true });
        // Relatório da API de um período maior: só a linha nova entra
        const maior = [...lidos, { ...lidos[0], pagamentoId: '90000000009', dataLiberacao: '2026-10-04 10:00:00' }];
        const terceira = await movimentos.gravar({ ...dados, origem: 'API', movimentos: maior, arquivo: { nome: 'api.csv', conteudo: 'outro' } }, null, o);
        expect(terceira).toMatchObject({ novos: 1, existentes: 6, arquivoId: 2 });
        expect(db.tabela.movimentos).toHaveLength(7);
        expect(db.tabela.movimentos[0]).toMatchObject({ CONTA_ID: 1, EMPRESA_ID: 2, FONTE: 'LIBERACAO', ORIGEM: 'ARQUIVO', TIPO: 'venda', PEDIDO_EXTERNO: '2000000000000001', VALOR_BRUTO: '200.00', TARIFA_MARKETPLACE: '-24.00', SALDO: '1170.00', SITUACAO: 'P' });
        expect(JSON.parse(db.tabela.movimentos[0].DADOS).ORDER_ID).toBe('2000000000000001');
    });

    test('recusa fonte ou origem inválida', async () => {
        await expect(movimentos.gravar({ contaId: 1, empresaId: 1, fonte: 'X', movimentos: [] }, null, { db: bancoFalso(), banco: 'b' })).rejects.toThrow(/Fonte/);
        await expect(movimentos.gravar({ contaId: 1, empresaId: 1, origem: 'X', movimentos: [] }, null, { db: bancoFalso(), banco: 'b' })).rejects.toThrow(/Origem/);
        expect(QueryTypes.SELECT).toBeDefined();
    });
});

describe('clientes do relatório de liberações e do faturamento (transporte falso)', () => {
    let chamadas;
    const falso = (respostas) => {
        chamadas = [];
        http.usarTransporte(async (req) => {
            chamadas.push(req);
            const r = respostas.shift();
            return { status: r.status, headers: {}, corpo: Buffer.isBuffer(r.corpo) ? r.corpo : Buffer.from(JSON.stringify(r.corpo ?? null)) };
        });
    };
    const env = { MARKETPLACE_CHAVE_CRIPTOGRAFIA: crypto.randomBytes(32).toString('base64') };
    beforeAll(() => http.usarEspera(async () => {}));
    afterEach(() => http.restaurarTransporte());
    afterAll(() => http.restaurarEspera());

    test('configura (POST quando não existe), cria, lista e baixa', async () => {
        falso([
            { status: 404, corpo: { message: 'not found' } },
            { status: 201, corpo: { file_name_prefix: 'saxweb-liberacoes' } },
            { status: 202, corpo: { id: 1 } },
            { status: 200, corpo: [{ file_name: 'saxweb-liberacoes-1.csv', date_created: '2026-11-10T03:00:00Z' }, { file_name: 'saxweb-liberacoes-2.csv', date_created: '2026-11-11T03:00:00Z' }] },
            { status: 200, corpo: CSV },
        ]);
        const c = await relatorio.configurar('tok', { env });
        expect(c.criada).toBe(true);
        expect(chamadas[1]).toMatchObject({ metodo: 'POST', url: 'https://api.mercadopago.com/v1/account/release_report/config' });
        const corpo = JSON.parse(chamadas[1].corpo);
        expect(corpo.columns.map((x) => x.key)).toEqual(expect.arrayContaining(['DATE', 'ORDER_ID', 'PACK_ID', 'BALANCE_AMOUNT', 'MP_FEE_AMOUNT']));
        expect(corpo).toMatchObject({ report_translation: 'en', display_timezone: 'GMT-03' });

        await relatorio.criar('tok', { inicio: '2026-11-10T00:00:00-03:00', fim: '2026-11-11T00:00:00-03:00' }, { env });
        expect(JSON.parse(chamadas[2].corpo)).toEqual({ begin_date: '2026-11-10T03:00:00Z', end_date: '2026-11-11T03:00:00Z' });

        const lista = await relatorio.listar('tok', { env });
        expect(lista.map((x) => x.arquivo)).toEqual(['saxweb-liberacoes-2.csv', 'saxweb-liberacoes-1.csv']);

        const buffer = await relatorio.baixar('tok', lista[0].arquivo, { env });
        expect(relatorio.ler(buffer, lista[0].arquivo).movimentos).toHaveLength(6);
        await expect(relatorio.baixar('tok', '../segredo', { env })).rejects.toThrow(/inválido/);
    });

    test('faturamento: pagina por from_id e vira movimentos de "Outros"', async () => {
        const pagina = (ini, n) => Array.from({ length: n }, (_, i) => ({
            charge_info: { detail_id: ini + i, detail_type: 'CHARGE', detail_sub_type: 'ARMAZENAMIENTO', detail_amount: 10.5, creation_date_time: '2026-10-15T10:00:00-03:00' },
            sales_info: [{ order_id: 2000000000000001, operation_id: 90000000001 }], shipping_info: { shipping_id: 40000000001, pack_id: null },
        }));
        falso([{ status: 200, corpo: { results: pagina(1, 1000), last_id: 1000 } }, { status: 200, corpo: { results: pagina(1001, 2), last_id: 1002 } }]);
        const lista = await faturamento.detalhes('tok', { chave: '2026-10-01', grupo: 'FULL', env });
        expect(lista).toHaveLength(1002);
        expect(chamadas[0].url).toBe('https://api.mercadolibre.com/billing/integration/periods/key/2026-10-01/group/ML/full/details?limit=1000');
        expect(chamadas[1].url).toContain('from_id=1000');
        const linhas = faturamento.paraMovimentos(lista.slice(0, 1), { grupo: 'FULL', chave: '2026-10-01' });
        expect(linhas[0]).toMatchObject({ tipo: 'full', detalheId: '1', valorDebito: 10.5, pedidoExterno: '2000000000000001', pagamentoId: '90000000001', periodo: '2026-10-01', dataLiberacao: '2026-10-15 10:00:00' });
        const a = movimentos.prepararMovimentos(linhas, 'FATURAMENTO');
        expect(a[0].chave).toBe(movimentos.prepararMovimentos(linhas, 'FATURAMENTO')[0].chave);
    });
});
