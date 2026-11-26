const fs = require('fs');
const path = require('path');
const movimentos = require('../../services/marketplace/mercado_livre/movimentos');
const leitor = require('../../services/marketplace/mercado_livre/leitor_liberacoes');

// Reimportação à mão (26/11/2026): o arquivo novo substitui os movimentos pendentes do período dele. Caso real: o
// relatório do painel em português veio sem a coluna do parcelamento sem juros e a venda ficou em "Verificar no SAX";
// o relatório completo era ignorado porque a chave do movimento não leva as tarifas. Dados fictícios.
const NOME = 'reserve-release-9876543210-manual-2026-11-12-101010.csv';
const CSV = fs.readFileSync(path.join(__dirname, 'dados', 'liberacoes_pt_ficticio.csv'));

/** Banco falso em memória com o que movimentos.js usa, inclusive as regras de PROTEGIDO. */
function bancoFalso() {
    const tabela = { movimentos: [], arquivos: [], lancamentos: [], sql: [] };
    let proximoId = 1;
    let proximoArqId = 1;
    const noPeriodo = (m, r) => m.CONTA_ID === r.contaId && m.FONTE === r.fonte && m.DATA_LIBERACAO >= r.inicio && m.DATA_LIBERACAO <= r.fim;
    const protegido = (m) => !['P', 'D'].includes(m.SITUACAO) || m.LOTE_ID
        || (!m.GRUPO && (m.TITULOS_VINCULADOS || m.ACEITAR_DIFERENCA === 'S'))
        || tabela.lancamentos.some((l) => l.CONTA_ID === m.CONTA_ID && (l.MOVIMENTO_ID === m.ID || l.GRUPO === (m.GRUPO || `M${m.ID}`)));
    return {
        tabela,
        async query(sql, { replacements: r }) {
            tabela.sql.push(sql);
            if (/DELETE FROM \S+\.marketplace_arquivo/.test(sql)) {
                tabela.arquivos = tabela.arquivos.filter((a) => !r.ids.includes(a.id));
                return [null, r.ids.length];
            }
            if (/SELECT .* FROM \S+\.marketplace_arquivo\s+WHERE/.test(sql)) {
                return tabela.arquivos
                    .filter((a) => a.contaId === r.contaId && a.fonte === r.fonte && (a.hash === r.hash || (r.nome && a.nome === r.nome)))
                    .map((a) => ({ id: a.id }));
            }
            if (/INSERT INTO \S+\.marketplace_arquivo/.test(sql)) { const id = proximoArqId++; tabela.arquivos.push({ id, ...r }); return [id, 1]; }
            if (/UPDATE \S+\.marketplace_movimento SET ARQUIVO_ID/.test(sql)) {
                for (const m of tabela.movimentos) if (m.CONTA_ID === r.contaId && r.ids.includes(m.ARQUIVO_ID)) m.ARQUIVO_ID = r.novoId;
                return [null, 1];
            }
            if (/m\.CHAVE AS chave/.test(sql)) {
                return tabela.movimentos.filter((m) => noPeriodo(m, r) && protegido(m)).map((m) => ({ id: m.ID, chave: m.CHAVE, grupo: m.GRUPO }));
            }
            if (/FOR UPDATE/.test(sql)) {
                return tabela.movimentos.filter((m) => noPeriodo(m, r) && !protegido(m)).map((m) => ({
                    id: m.ID, grupo: m.GRUPO, tipo: m.TIPO, bruto: m.VALOR_BRUTO, cupom: m.CUPOM_VENDEDOR, titulos: m.TITULOS_VINCULADOS || '',
                    aceitar: m.ACEITAR_DIFERENCA || 'N', decididoPor: m.DECIDIDO_POR || 0, decididoEm: m.DECIDIDO_EM || null,
                }));
            }
            if (/DELETE FROM \S+\.marketplace_movimento/.test(sql)) { tabela.movimentos = tabela.movimentos.filter((m) => !r.ids.includes(m.ID)); return [null, r.ids.length]; }
            if (/UPDATE \S+\.marketplace_movimento SET TITULOS_VINCULADOS/.test(sql)) {
                for (const m of tabela.movimentos) {
                    if (m.CONTA_ID === r.contaId && m.FONTE === r.fonte && m.GRUPO === r.grupo && ['P', 'D'].includes(m.SITUACAO) && !m.LOTE_ID) {
                        Object.assign(m, { TITULOS_VINCULADOS: r.titulos, ACEITAR_DIFERENCA: r.aceitar, DECIDIDO_POR: r.decididoPor, DECIDIDO_EM: r.decididoEm });
                    }
                }
                return [null, 1];
            }
            if (/SELECT CHAVE AS chave/.test(sql)) return tabela.movimentos.filter((m) => m.CONTA_ID === r.contaId && r.chaves.includes(m.CHAVE)).map((m) => ({ chave: m.CHAVE }));
            if (/INSERT INTO \S+\.marketplace_movimento/.test(sql)) {
                const n = Object.keys(r).filter((k) => k.startsWith('CHAVE_')).length;
                for (let i = 0; i < n; i++) {
                    const linha = { ID: proximoId++, LOTE_ID: null, TITULOS_VINCULADOS: '', ACEITAR_DIFERENCA: 'N' };
                    for (const [col] of movimentos.COLUNAS) linha[col] = r[`${col}_${i}`];
                    if (tabela.movimentos.some((m) => m.CONTA_ID === linha.CONTA_ID && m.CHAVE === linha.CHAVE)) throw new Error('Duplicate entry');
                    tabela.movimentos.push(linha);
                }
                return [tabela.movimentos.length, n];
            }
            if (/UPDATE \S+\.marketplace_arquivo/.test(sql)) return [null, 1];
            throw new Error(`SQL inesperado: ${sql.slice(0, 80)}`);
        },
    };
}

const lido = leitor.lerArquivo(CSV, NOME);
const vendas = lido.movimentos.filter((m) => m.tipo === 'venda' && m.grupo);
const [ALVO, VINCULADA, ACEITA] = vendas.map((m) => m.grupo);
// O primeiro arquivo veio sem o parcelamento; o completo traz −21,82 na venda ALVO (o líquido do relatório é o mesmo)
const incompleto = lido.movimentos.map((m) => ({ ...m, tarifaParcelamento: 0 }));
const completo = lido.movimentos.map((m) => (m.grupo === ALVO && m.tipo === 'venda' ? { ...m, tarifaParcelamento: -21.82, tarifaMarketplace: m.tarifaMarketplace + 21.82 } : m));
const periodo = { inicio: lido.periodo.inicio, fim: lido.periodo.fim };
const BASE = { contaId: 1, empresaId: 2, fonte: 'LIBERACAO', origem: 'ARQUIVO' };

async function importar(db, lista, conteudo, layout = 'PT') {
    return movimentos.gravar({ ...BASE, movimentos: lista, substituir: periodo, arquivo: { nome: NOME, conteudo, layout, ...periodo } }, null, { db, banco: 'tmp_principal' });
}
const doGrupo = (db, g) => db.tabela.movimentos.filter((m) => m.GRUPO === g);

describe('reimportação: o arquivo novo substitui os pendentes do período', () => {
    test('o relatório completo corrige a venda que entrou sem o parcelamento, sem duplicar', async () => {
        const db = bancoFalso();
        const primeira = await importar(db, incompleto, 'arquivo 1');
        expect(primeira).toMatchObject({ novos: lido.movimentos.length, substituidos: 0 });
        expect(doGrupo(db, ALVO).find((m) => m.TIPO === 'venda').TARIFA_PARCELAMENTO).toBe('0.00');

        const segunda = await importar(db, completo, 'arquivo 2 (completo)');
        expect(segunda).toMatchObject({ total: lido.movimentos.length, novos: lido.movimentos.length, existentes: 0, substituidos: lido.movimentos.length, arquivoId: 2 });
        expect(db.tabela.movimentos).toHaveLength(lido.movimentos.length);
        expect(doGrupo(db, ALVO).find((m) => m.TIPO === 'venda').TARIFA_PARCELAMENTO).toBe('-21.82');
        expect(db.tabela.movimentos.every((m) => m.ARQUIVO_ID === 2)).toBe(true);
    });

    test('o mesmo arquivo de novo (mesmo nome e conteúdo) exclui o registro anterior do arquivo e insere um novo', async () => {
        const db = bancoFalso();
        const primeira = await importar(db, incompleto, 'arquivo 1');
        expect(primeira.arquivoId).toBe(1);
        expect(db.tabela.arquivos).toHaveLength(1);

        const r = await importar(db, incompleto, 'arquivo 1');
        expect(r).toMatchObject({ arquivoRepetido: false, arquivosSubstituidos: 1, arquivoId: 2, novos: lido.movimentos.length, substituidos: lido.movimentos.length, existentes: 0 });
        expect(db.tabela.arquivos).toHaveLength(1);
        expect(db.tabela.arquivos[0].id).toBe(2);
        expect(db.tabela.movimentos.every((m) => m.ARQUIVO_ID === 2)).toBe(true);
    });

    test('conciliado, ignorado e venda com histórico de lote (estornada) não mudam nem duplicam; ARQUIVO_ID acompanha o novo registro', async () => {
        const db = bancoFalso();
        await importar(db, incompleto, 'arquivo 1');
        const [conciliada, ignorada, estornada] = vendas.slice(0, 3).map((v) => doGrupo(db, v.grupo)[0]);
        Object.assign(conciliada, { SITUACAO: 'C', LOTE_ID: 7 });
        Object.assign(ignorada, { SITUACAO: 'I' });
        db.tabela.lancamentos.push({ CONTA_ID: 1, GRUPO: estornada.GRUPO, MOVIMENTO_ID: estornada.ID });
        const protegidos = [conciliada, ignorada, estornada].map((m) => ({ ...m }));

        const r = await importar(db, completo, 'arquivo 2 (completo)');
        expect(r).toMatchObject({ existentes: 3, substituidos: lido.movimentos.length - 3, novos: lido.movimentos.length - 3, arquivosSubstituidos: 1, arquivoId: 2 });
        expect(db.tabela.arquivos).toHaveLength(1);
        expect(db.tabela.arquivos[0].id).toBe(2);
        expect(db.tabela.movimentos).toHaveLength(lido.movimentos.length);
        for (const p of protegidos) expect(db.tabela.movimentos.find((m) => m.ID === p.ID)).toEqual({ ...p, ARQUIVO_ID: 2 });
    });

    test('vínculo manual e diferença aceita passam para os movimentos novos; a diferença cai se o título mudou', async () => {
        const db = bancoFalso();
        await importar(db, incompleto, 'arquivo 1');
        for (const m of doGrupo(db, VINCULADA)) Object.assign(m, { TITULOS_VINCULADOS: '501,502', DECIDIDO_POR: 9, DECIDIDO_EM: '2026-11-20 10:00:00' });
        for (const m of doGrupo(db, ACEITA)) Object.assign(m, { ACEITAR_DIFERENCA: 'S', DECIDIDO_POR: 9 });
        for (const m of doGrupo(db, ALVO)) Object.assign(m, { ACEITAR_DIFERENCA: 'S', DECIDIDO_POR: 9 });

        // No arquivo novo o desconto da venda ALVO mudou (o valor do título é outro); o da ACEITA continua igual
        const novo = completo.map((m) => (m.grupo === ALVO && m.tipo === 'venda' ? { ...m, cupomVendedor: (m.cupomVendedor || 0) + 1 } : m));
        await importar(db, novo, 'arquivo 2');
        expect(doGrupo(db, VINCULADA).every((m) => m.TITULOS_VINCULADOS === '501,502' && m.DECIDIDO_POR === 9 && m.DECIDIDO_EM === '2026-11-20 10:00:00')).toBe(true);
        expect(doGrupo(db, ACEITA).every((m) => m.ACEITAR_DIFERENCA === 'S')).toBe(true);
        expect(doGrupo(db, ALVO).every((m) => m.ACEITAR_DIFERENCA === 'N')).toBe(true);
    });

    test('movimento sem pedido com decisão fica como está (a decisão é pela chave M<id>)', async () => {
        const db = bancoFalso();
        await importar(db, incompleto, 'arquivo 1');
        const semPedido = db.tabela.movimentos.find((m) => !m.GRUPO);
        expect(semPedido).toBeDefined();
        Object.assign(semPedido, { TITULOS_VINCULADOS: '700' });
        const antes = { ...semPedido };
        await importar(db, completo, 'arquivo 2');
        expect(db.tabela.movimentos.find((m) => m.ID === antes.ID)).toEqual({ ...antes, ARQUIVO_ID: 2 });
        expect(db.tabela.movimentos).toHaveLength(lido.movimentos.length);
    });

    test('fora do período do arquivo nada é apagado', async () => {
        const db = bancoFalso();
        await importar(db, incompleto, 'arquivo 1');
        const parte = completo.filter((m) => m.dataLiberacao.slice(0, 10) === lido.periodo.inicio.slice(0, 10));
        const datas = parte.map((m) => m.dataLiberacao).sort();
        const r = await movimentos.gravar({ ...BASE, movimentos: parte, substituir: { inicio: datas[0], fim: datas[datas.length - 1] }, arquivo: { nome: NOME, conteudo: 'só o 1º dia', layout: 'PT' } }, null, { db, banco: 'tmp_principal' });
        expect(r.substituidos).toBe(parte.length);
        expect(db.tabela.movimentos).toHaveLength(lido.movimentos.length);
    });
});

describe('trava: conciliado que o arquivo novo duplicaria', () => {
    const o = (db) => ({ db, banco: 'tmp_principal' });
    const args = (lista) => ({ contaId: 1, ...periodo, movimentos: lista });

    test('caso real (rsconnect): conciliados com a mesma chave em outro formato não travam; as pendentes são corrigidas', async () => {
        const db = bancoFalso();
        await importar(db, incompleto, 'arquivo em português', 'PT');
        const conciliadas = vendas.filter((v) => v.grupo !== ALVO).map((v) => v.grupo);
        for (const g of conciliadas) for (const m of doGrupo(db, g)) Object.assign(m, { SITUACAO: 'C', LOTE_ID: 11 });
        const antes = db.tabela.movimentos.filter((m) => m.SITUACAO === 'C').map((m) => ({ ...m }));
        expect(await movimentos.protegidosDuplicariam(args(completo), null, o(db))).toEqual([]);

        const r = await importar(db, completo, 'arquivo em inglês', 'PI');
        expect(r.existentes).toBe(antes.length);
        expect(r.substituidos).toBe(lido.movimentos.length - antes.length);
        expect(db.tabela.movimentos).toHaveLength(lido.movimentos.length);
        for (const a of antes) expect(db.tabela.movimentos.find((m) => m.ID === a.ID)).toEqual({ ...a, ARQUIVO_ID: 2 });
        expect(doGrupo(db, ALVO).find((m) => m.TIPO === 'venda').TARIFA_PARCELAMENTO).toBe('-21.82');
    });

    test('conciliado que vem com outra chave (valor mudado) trava, com o pedido', async () => {
        const db = bancoFalso();
        await importar(db, incompleto, 'arquivo 1');
        const venda = doGrupo(db, VINCULADA).find((m) => m.TIPO === 'venda');
        Object.assign(venda, { SITUACAO: 'C', LOTE_ID: 5 });
        const mudado = completo.map((m) => (m.grupo === VINCULADA && m.tipo === 'venda' ? { ...m, valorCredito: m.valorCredito + 1 } : m));
        expect(await movimentos.protegidosDuplicariam(args(mudado), null, o(db))).toEqual([{ id: venda.ID, grupo: VINCULADA }]);
    });

    test('conciliado de um pedido que o arquivo não traz não trava; sem pedido e ausente, trava', async () => {
        const db = bancoFalso();
        await importar(db, incompleto, 'arquivo 1');
        Object.assign(doGrupo(db, VINCULADA)[0], { SITUACAO: 'C', LOTE_ID: 5 });
        const semVinculada = completo.filter((m) => m.grupo !== VINCULADA);
        expect(await movimentos.protegidosDuplicariam(args(semVinculada), null, o(db))).toEqual([]);

        const semPedido = db.tabela.movimentos.find((m) => !m.GRUPO);
        Object.assign(semPedido, { SITUACAO: 'I' });
        expect(await movimentos.protegidosDuplicariam(args(completo), null, o(db))).toEqual([]);
        const posicao = movimentos.prepararMovimentos(completo).findIndex((p) => p.chave === semPedido.CHAVE);
        const semEle = completo.filter((_, j) => j !== posicao);
        expect(await movimentos.protegidosDuplicariam(args(semEle), null, o(db))).toEqual([{ id: semPedido.ID, grupo: '' }]);
    });
});

describe('leitor: aviso quando o relatório não traz o parcelamento', () => {
    const semColuna = (texto, coluna) => {
        const linhas = texto.split(/\r?\n/);
        const i = linhas[0].split(',').indexOf(coluna);
        return Buffer.from(linhas.map((l) => (l ? l.split(',').filter((_, j) => j !== i).join(',') : l)).join('\n'));
    };

    test('português sem TARIFA POR OFERECER PARCELAMENTO SEM JUROS avisa; com a coluna, não', () => {
        expect(lido.avisos).toEqual([]);
        const r = leitor.lerArquivo(semColuna(CSV.toString('utf8'), 'TARIFA POR OFERECER PARCELAMENTO SEM JUROS'), NOME);
        expect(r.avisos.join(' ')).toMatch(/TARIFA POR OFERECER PARCELAMENTO SEM JUROS.*Verificar no SAX/);
        expect(r.movimentos).toHaveLength(lido.movimentos.length);
    });
});
