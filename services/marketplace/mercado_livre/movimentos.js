const crypto = require('crypto');
const { QueryTypes } = require('sequelize');

/*
 * Conciliação marketplace — gravação idempotente dos movimentos em ${DB_PREFIX}_principal.marketplace_movimento.
 *
 * A mesma linha pode chegar várias vezes (relatório diário reprocessado, período sobreposto, o mesmo arquivo
 * importado à mão): cada movimento tem uma CHAVE (SHA-256) e a tabela tem chave única (CONTA_ID, FONTE, CHAVE).
 * Só as chaves que ainda não existem são inseridas; as que já existem não são alteradas (a conciliação delas
 * continua como está). Exceção: a importação à mão substitui os movimentos pendentes do período do arquivo
 * (ver "Substituição ao reimportar", mais abaixo).
 *
 * Identidade de uma linha do relatório de liberações (não há id de linha no relatório):
 *   descrição | pagamento (SOURCE_ID) | dia da liberação (Brasília) | crédito | débito | bruto | ocorrência
 * "ocorrência" numera as linhas idênticas dentro do mesmo arquivo (1, 2...). O saldo (BALANCE_AMOUNT) e o tipo de
 * registro ficam de fora de propósito: o arquivo exportado do painel pode não trazer essas colunas, e o mesmo
 * movimento precisa dar a mesma chave pela API e pelo arquivo. O dia (e não a hora) evita duplicar quando o fuso
 * do arquivo é interpretado diferente; parcelas liberadas em dias diferentes continuam distintas.
 * Faturamento: o id do detalhe da cobrança; sem ele, os campos da cobrança + ocorrência.
 *
 * Relatório do painel em português (etapa 2): não tem SOURCE_ID. A identidade passa a levar também a referência e o
 * pedido ("r:<referência>|<pedido>" no lugar do pagamento): descrição | r:referência|pedido | dia | crédito | débito |
 * bruto | ocorrência. Continua estável ao reimportar o mesmo arquivo ou um período sobreposto (a mesma linha dá a mesma
 * chave), e as linhas idênticas do mesmo pedido no mesmo dia (ex.: reserve_for_dispute −x e +x têm valores diferentes;
 * duas iguais ganham ocorrência 1 e 2). Como a chave do arquivo em português não tem o pagamento, ela é diferente da
 * do mesmo movimento vindo pela API (em inglês): a importação recusa o arquivo quando um movimento protegido
 * (conciliado, ignorado ou com lote) do período viria com outra chave e duplicaria; os pendentes são substituídos
 * (conciliacao.js e protegidosDuplicariam).
 */

const LOTE = 400;

const sha = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
const v2 = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

function baseDaChave(m, fonte) {
    if (fonte === 'FATURAMENTO') {
        if (m.detalheId) return ['F', m.periodo || '', m.detalheId].join('|');
        return ['F', m.periodo || '', m.cobrancaTipo || '', m.cobrancaSubtipo || '', m.pedidoExterno || '', m.pagamentoId || '',
            (m.dataLiberacao || '').slice(0, 10), v2(m.valorCredito), v2(m.valorDebito)].join('|');
    }
    const id = m.pagamentoId || (m.referenciaExterna || m.pedidoExterno ? `r:${m.referenciaExterna || ''}|${m.pedidoExterno || ''}` : '');
    return ['L', m.descricao || '', id, (m.dataLiberacao || '').slice(0, 10),
        v2(m.valorCredito), v2(m.valorDebito), v2(m.valorBruto)].join('|');
}

/** Acrescenta a chave (e a ocorrência) a cada movimento. Função pura. */
function prepararMovimentos(movimentos, fonte = 'LIBERACAO') {
    const vistas = new Map();
    return (movimentos || []).map((m) => {
        const base = baseDaChave(m, fonte);
        const ocorrencia = (vistas.get(base) || 0) + 1;
        vistas.set(base, ocorrencia);
        const usaOcorrencia = !(fonte === 'FATURAMENTO' && m.detalheId);
        return { ...m, fonte, chave: sha(usaOcorrencia ? `${base}|${ocorrencia}` : base) };
    });
}

const COLUNAS = [
    ['CONTA_ID', (m, c) => c.contaId], ['EMPRESA_ID', (m, c) => c.empresaId], ['ARQUIVO_ID', (m, c) => c.arquivoId || null],
    ['FONTE', (m) => m.fonte], ['ORIGEM', (m, c) => c.origem], ['CHAVE', (m) => m.chave],
    ['TIPO_REGISTRO', (m) => m.tipoRegistro || ''], ['DESCRICAO', (m) => m.descricao || ''], ['TIPO', (m) => m.tipo || ''],
    ['DATA_LIBERACAO', (m) => m.dataLiberacao || null], ['DATA_TRANSACAO', (m) => m.dataTransacao || null], ['DATA_APROVACAO', (m) => m.dataAprovacao || null],
    ['PAGAMENTO_ID', (m) => m.pagamentoId || ''], ['REFERENCIA_EXTERNA', (m) => m.referenciaExterna || ''],
    ['PEDIDO_EXTERNO', (m) => m.pedidoExterno || ''], ['CARRINHO_EXTERNO', (m) => m.carrinhoExterno || ''], ['ENVIO_EXTERNO', (m) => m.envioExterno || ''],
    ['GRUPO', (m) => String(m.grupo || '').slice(0, 40)],
    ['MODO_ENVIO', (m) => m.modoEnvio || ''], ['ITEM_EXTERNO', (m) => m.itemExterno || ''], ['SKU', (m) => m.sku || ''],
    ['MEIO_PAGAMENTO', (m) => m.meioPagamento || ''], ['TIPO_MEIO_PAGAMENTO', (m) => m.tipoMeioPagamento || ''],
    ['PARCELAS', (m) => m.parcelas || 0], ['MOEDA', (m) => m.moeda || 'BRL'],
    ['VALOR_BRUTO', (m) => v2(m.valorBruto)], ['VALOR_CREDITO', (m) => v2(m.valorCredito)], ['VALOR_DEBITO', (m) => v2(m.valorDebito)],
    ['VALOR_VENDEDOR', (m) => v2(m.valorVendedor)], ['TARIFA_MARKETPLACE', (m) => v2(m.tarifaMarketplace)],
    ['TARIFA_PARCELAMENTO', (m) => v2(m.tarifaParcelamento)], ['TARIFA_FRETE', (m) => v2(m.tarifaFrete)], ['IMPOSTOS', (m) => v2(m.impostos)],
    ['CUPOM', (m) => v2(m.cupom)], ['CUPOM_VENDEDOR', (m) => v2(m.cupomVendedor)],
    ['SALDO', (m) => (m.saldo === null || m.saldo === undefined ? null : v2(m.saldo))],
    ['PERIODO', (m) => m.periodo || ''], ['COBRANCA_TIPO', (m) => m.cobrancaTipo || ''], ['COBRANCA_SUBTIPO', (m) => m.cobrancaSubtipo || ''],
    ['DOCUMENTO_EXTERNO', (m) => m.documentoExterno || ''],
    ['DADOS', (m) => JSON.stringify(m.dados || {}).slice(0, 60000)],
    ['SITUACAO', () => 'P'], ['CRIADO_EM', (m, c) => c.agora],
];

const agoraLocal = () => {
    const d = new Date(Date.now() - 3 * 3600 * 1000);
    return d.toISOString().slice(0, 19).replace('T', ' ');
};

function opcoes(o = {}) {
    const db = o.db || require('../../../databases/sq_principal');
    const banco = o.banco || `${require('../../../utils/banco_empresa').prefixo()}_principal`;
    return { db, banco };
}

/**
 * Registra o arquivo (ou acha o mesmo arquivo já registrado, pelo hash) e devolve o ID.
 * Quando `substituir` é true (importação manual), exclui qualquer registro anterior da mesma conta/fonte com o mesmo
 * nome de arquivo ou mesmo hash e insere um novo registro com os dados desta importação.
 * arquivo: { nome, conteudo (Buffer, para o hash) ou hash, periodo, inicio, fim, saldoInicial, saldoFinal, avisos, linhas }
 */
async function registrarArquivo({ contaId, empresaId, fonte, origem, arquivo, usuarioId = 0, substituir = false }, t, o = {}) {
    const { db, banco } = opcoes(o);
    const nome = String(arquivo.nome || '').slice(0, 150);
    const hash = arquivo.hash || sha(Buffer.isBuffer(arquivo.conteudo) ? arquivo.conteudo.toString('base64') : String(arquivo.conteudo || ''));
    let idsSubstituidos = [];
    if (substituir) {
        const antigos = await db.query(
            `SELECT ID AS id FROM ${banco}.marketplace_arquivo
              WHERE CONTA_ID = :contaId AND FONTE = :fonte AND (HASH = :hash OR (NOME_ARQUIVO <> '' AND NOME_ARQUIVO = :nome))`,
            { type: QueryTypes.SELECT, replacements: { contaId, fonte, hash, nome }, transaction: t }
        );
        idsSubstituidos = antigos.map((x) => Number(x.id)).filter((n) => n > 0);
        if (idsSubstituidos.length) {
            await db.query(`DELETE FROM ${banco}.marketplace_arquivo WHERE ID IN (:ids)`,
                { type: QueryTypes.DELETE, replacements: { ids: idsSubstituidos }, transaction: t });
        }
    } else {
        const [existe] = await db.query(`SELECT ID AS id FROM ${banco}.marketplace_arquivo WHERE CONTA_ID = :contaId AND FONTE = :fonte AND HASH = :hash`,
            { type: QueryTypes.SELECT, replacements: { contaId, fonte, hash }, transaction: t });
        if (existe) return { id: existe.id, novo: false, hash, idsSubstituidos: [] };
    }
    const [id] = await db.query(`
        INSERT INTO ${banco}.marketplace_arquivo
               (CONTA_ID, EMPRESA_ID, FONTE, ORIGEM, ${o.etapa2 === false ? '' : 'LAYOUT, NUMERO_CONTA, SALDO_CALCULADO, CONFERE, '}NOME_ARQUIVO, HASH, PERIODO,
                DATA_INICIAL, DATA_FINAL, SALDO_INICIAL, SALDO_FINAL, QTD_LINHAS, AVISOS, IMPORTADO_EM, IMPORTADO_POR)
        VALUES (:contaId, :empresaId, :fonte, :origem, ${o.etapa2 === false ? '' : ':layout, :numeroConta, :saldoCalculado, :confere, '}:nome, :hash, :periodo,
                :inicio, :fim, :saldoInicial, :saldoFinal, :linhas, :avisos, :agora, :usuarioId)`, {
        type: QueryTypes.INSERT, transaction: t,
        replacements: {
            contaId, empresaId, fonte, origem, nome, hash, periodo: String(arquivo.periodo || '').slice(0, 10),
            inicio: arquivo.inicio || null, fim: arquivo.fim || null,
            saldoInicial: arquivo.saldoInicial ?? null, saldoFinal: arquivo.saldoFinal ?? null,
            linhas: Number(arquivo.linhas) || 0, avisos: JSON.stringify(arquivo.avisos || []), agora: agoraLocal(), usuarioId: Number(usuarioId) || 0,
            layout: ['PT', 'PI'].includes(arquivo.layout) ? arquivo.layout : 'EN', numeroConta: String(arquivo.numeroConta || '').slice(0, 30),
            saldoCalculado: arquivo.saldoCalculado ?? null, confere: arquivo.confere === true ? 'S' : arquivo.confere === false ? 'N' : '',
        },
    });
    if (idsSubstituidos.length) {
        await db.query(`UPDATE ${banco}.marketplace_movimento SET ARQUIVO_ID = :novoId WHERE CONTA_ID = :contaId AND ARQUIVO_ID IN (:ids)`,
            { type: QueryTypes.UPDATE, replacements: { novoId: id, contaId, ids: idsSubstituidos }, transaction: t });
    }
    return { id, novo: true, hash, idsSubstituidos };
}

/*
 * Substituição ao reimportar (26/11/2026): o relatório importado à mão vale para o período dele. Os movimentos
 * PENDENTES da conta nesse período são trocados pelos do arquivo novo, para que um relatório mais completo (ex.: com a
 * coluna do parcelamento sem juros que faltou no primeiro) corrija o que entrou incompleto — a chave não leva as
 * tarifas, então sem isso o arquivo novo era ignorado. Pendente = sem lote, situação P/D e sem histórico de lote
 * (marketplace_lancamento da mesma venda, também os estornados). Conciliados, ignorados e os que já passaram por um
 * lote nunca mudam (PROTEGIDO). Movimento sem pedido com vínculo ou diferença aceita também fica (a decisão é pela chave
 * M<id>, que mudaria). As decisões da venda (títulos vinculados, diferença aceita) passam para os movimentos novos do
 * mesmo pedido; a diferença aceita cai se o valor do título (bruto + desconto) mudou.
 */
const PROTEGIDO = (m, banco) => `(${m}.SITUACAO NOT IN ('P', 'D') OR ${m}.LOTE_ID IS NOT NULL
        OR (${m}.GRUPO = '' AND (${m}.TITULOS_VINCULADOS <> '' OR ${m}.ACEITAR_DIFERENCA = 'S'))
        OR EXISTS (SELECT 1 FROM ${banco}.marketplace_lancamento l WHERE l.CONTA_ID = ${m}.CONTA_ID
                   AND (l.MOVIMENTO_ID = ${m}.ID OR l.GRUPO = IF(${m}.GRUPO = '', CONCAT('M', ${m}.ID), ${m}.GRUPO))))`;

/** Valor do título de um conjunto de movimentos (bruto + desconto das vendas), em centavos. */
const centavosTitulo = (lista) => Math.round(lista.filter((m) => m.tipo === 'venda').reduce((s, m) => s + (Number(m.bruto) || 0) + (Number(m.cupom) || 0), 0) * 100);

/** Apaga os movimentos pendentes do período e devolve { removidos, decisoes: Map grupo → { campos, centavos } }. */
async function removerPendentesDoPeriodo({ contaId, fonte, inicio, fim }, t, { db, banco }) {
    const linhas = await db.query(`SELECT m.ID AS id, m.GRUPO AS grupo, m.TIPO AS tipo, m.VALOR_BRUTO AS bruto, m.CUPOM_VENDEDOR AS cupom,
               m.TITULOS_VINCULADOS AS titulos, m.ACEITAR_DIFERENCA AS aceitar, m.DECIDIDO_POR AS decididoPor,
               DATE_FORMAT(m.DECIDIDO_EM, '%Y-%m-%d %H:%i:%s') AS decididoEm
          FROM ${banco}.marketplace_movimento m
         WHERE m.CONTA_ID = :contaId AND m.FONTE = :fonte AND m.DATA_LIBERACAO >= :inicio AND m.DATA_LIBERACAO <= :fim
           AND NOT ${PROTEGIDO('m', banco)}
         FOR UPDATE`, { type: QueryTypes.SELECT, replacements: { contaId, fonte, inicio, fim }, transaction: t });
    const decisoes = new Map();
    for (const l of linhas) {
        if (!l.grupo) continue;
        const d = decisoes.get(l.grupo) || { movimentos: [], titulos: '', aceitar: 'N', decididoPor: 0, decididoEm: null };
        d.movimentos.push(l);
        if (l.titulos || l.aceitar === 'S') Object.assign(d, { titulos: l.titulos || d.titulos, aceitar: l.aceitar === 'S' ? 'S' : d.aceitar, decididoPor: l.decididoPor, decididoEm: l.decididoEm });
        decisoes.set(l.grupo, d);
    }
    for (const [g, d] of decisoes) if (!d.titulos && d.aceitar !== 'S') decisoes.delete(g);
    if (linhas.length) {
        await db.query(`DELETE FROM ${banco}.marketplace_movimento WHERE ID IN (:ids)`,
            { type: QueryTypes.DELETE, replacements: { ids: linhas.map((l) => l.id) }, transaction: t });
    }
    return { removidos: linhas.length, decisoes };
}

/** Devolve as decisões da venda aos movimentos novos do mesmo pedido (a diferença aceita só se o título não mudou). */
async function restaurarDecisoes({ contaId, fonte, decisoes, gravados }, t, { db, banco }) {
    for (const [grupo, d] of decisoes) {
        const novosDoGrupo = gravados.filter((m) => m.grupo === grupo).map((m) => ({ tipo: m.tipo, bruto: m.valorBruto, cupom: m.cupomVendedor }));
        if (!novosDoGrupo.length) continue;
        const aceitar = d.aceitar === 'S' && centavosTitulo(novosDoGrupo) === centavosTitulo(d.movimentos) ? 'S' : 'N';
        if (!d.titulos && aceitar !== 'S') continue;
        await db.query(`UPDATE ${banco}.marketplace_movimento SET TITULOS_VINCULADOS = :titulos, ACEITAR_DIFERENCA = :aceitar,
                   DECIDIDO_POR = :decididoPor, DECIDIDO_EM = :decididoEm
             WHERE CONTA_ID = :contaId AND FONTE = :fonte AND GRUPO = :grupo AND SITUACAO IN ('P', 'D') AND LOTE_ID IS NULL`, {
            type: QueryTypes.UPDATE, transaction: t,
            replacements: { titulos: d.titulos, aceitar, decididoPor: Number(d.decididoPor) || 0, decididoEm: d.decididoEm || null, contaId, fonte, grupo },
        });
    }
}

/**
 * Movimentos protegidos (conciliados, ignorados ou com histórico de lote) do período que o arquivo novo duplicaria: os
 * que não estão no arquivo com a mesma chave, quando o pedido deles está no arquivo (veio com outra chave: outro
 * formato com descrição diferente, valor mudado) ou quando não têm pedido (não dá para saber se é o mesmo).
 * O protegido que o arquivo traz com a mesma chave fica como está; o de um pedido que o arquivo não traz também.
 * Antes (26/11/2026) a trava era pelo formato do arquivo e recusava à toa o relatório em inglês sobre o em português
 * (rsconnect: as chaves eram iguais). movimentos: saída do leitor. Devolve [{ id, grupo }].
 */
async function protegidosDuplicariam({ contaId, fonte = 'LIBERACAO', inicio, fim, movimentos }, t, o = {}) {
    const { db, banco } = opcoes(o);
    const preparados = prepararMovimentos(movimentos, fonte);
    const chaves = new Set(preparados.map((m) => m.chave));
    const grupos = new Set(preparados.map((m) => String(m.grupo || '').slice(0, 40)).filter(Boolean));
    const linhas = await db.query(`SELECT m.ID AS id, m.CHAVE AS chave, m.GRUPO AS grupo FROM ${banco}.marketplace_movimento m
         WHERE m.CONTA_ID = :contaId AND m.FONTE = :fonte AND m.DATA_LIBERACAO >= :inicio AND m.DATA_LIBERACAO <= :fim
           AND ${PROTEGIDO('m', banco)}`,
    { type: QueryTypes.SELECT, replacements: { contaId, fonte, inicio, fim }, transaction: t });
    return linhas.filter((l) => !chaves.has(l.chave) && (!l.grupo || grupos.has(l.grupo))).map((l) => ({ id: Number(l.id), grupo: l.grupo || '' }));
}

/**
 * Grava os movimentos que ainda não existem. movimentos: saída do leitor (ou do faturamento).
 * substituir: { inicio, fim } (importação à mão) troca antes os movimentos pendentes desse período pelos do arquivo
 * (ver PROTEGIDO); o mesmo arquivo de novo (mesmo hash) não substitui nada.
 * Devolve { total, novos, existentes, substituidos, arquivoId, arquivoRepetido }.
 */
async function gravar({ contaId, empresaId, fonte = 'LIBERACAO', origem = 'API', movimentos, arquivo = null, usuarioId = 0, substituir = null }, t, o = {}) {
    if (!contaId || !empresaId) throw new Error('Conta e empresa são obrigatórias para gravar os movimentos.');
    if (!['LIBERACAO', 'FATURAMENTO'].includes(fonte)) throw new Error('Fonte inválida.');
    if (!['API', 'ARQUIVO'].includes(origem)) throw new Error('Origem inválida.');
    const { db, banco } = opcoes(o);
    const preparados = prepararMovimentos(movimentos, fonte);

    let arquivoId = null;
    let arquivoRepetido = false;
    let arquivosSubstituidos = 0;
    const modoSubstituir = Boolean(substituir && substituir.inicio && substituir.fim);
    if (arquivo) {
        const r = await registrarArquivo({ contaId, empresaId, fonte, origem, arquivo: { linhas: preparados.length, ...arquivo }, usuarioId, substituir: modoSubstituir }, t, { db, banco, etapa2: o.etapa2 });
        arquivoId = r.id;
        arquivoRepetido = !r.novo;
        arquivosSubstituidos = (r.idsSubstituidos || []).length;
    }

    let substituidos = 0;
    let decisoes = new Map();
    if (modoSubstituir && !arquivoRepetido) {
        const r = await removerPendentesDoPeriodo({ contaId, fonte, inicio: substituir.inicio, fim: substituir.fim }, t, { db, banco });
        substituidos = r.removidos;
        decisoes = r.decisoes;
    }

    const ctx = { contaId, empresaId, origem, arquivoId, agora: agoraLocal() };
    const gravados = [];
    let novos = 0;
    for (let i = 0; i < preparados.length; i += LOTE) {
        const parte = preparados.slice(i, i + LOTE);
        const existentes = await db.query(`SELECT CHAVE AS chave FROM ${banco}.marketplace_movimento WHERE CONTA_ID = :contaId AND FONTE = :fonte AND CHAVE IN (:chaves)`,
            { type: QueryTypes.SELECT, replacements: { contaId, fonte, chaves: parte.map((m) => m.chave) }, transaction: t });
        const ja = new Set(existentes.map((e) => e.chave));
        const inserir = parte.filter((m) => !ja.has(m.chave));
        if (!inserir.length) continue;
        const replacements = {};
        const valores = inserir.map((m, n) => `(${COLUNAS.map(([col, f]) => { replacements[`${col}_${n}`] = f(m, ctx); return `:${col}_${n}`; }).join(', ')})`);
        await db.query(`INSERT INTO ${banco}.marketplace_movimento (${COLUNAS.map(([c]) => c).join(', ')}) VALUES ${valores.join(',\n')}`,
            { type: QueryTypes.INSERT, replacements, transaction: t });
        novos += inserir.length;
        gravados.push(...inserir);
    }
    if (decisoes.size) await restaurarDecisoes({ contaId, fonte, decisoes, gravados }, t, { db, banco });

    if (arquivoId && !arquivoRepetido) {
        const creditos = preparados.reduce((s, m) => s + (Number(m.valorCredito) || 0), 0);
        const debitos = preparados.reduce((s, m) => s + Math.abs(Number(m.valorDebito) || 0), 0);
        await db.query(`UPDATE ${banco}.marketplace_arquivo SET QTD_NOVAS = QTD_NOVAS + :novos, TOTAL_CREDITOS = :creditos, TOTAL_DEBITOS = :debitos WHERE ID = :id`,
            { type: QueryTypes.UPDATE, replacements: { novos, creditos: v2(creditos), debitos: v2(debitos), id: arquivoId }, transaction: t });
    }
    return {
        total: preparados.length, novos, existentes: preparados.length - novos, substituidos, arquivoId, arquivoRepetido,
        ...(arquivosSubstituidos ? { arquivosSubstituidos } : {}),
    };
}

module.exports = { prepararMovimentos, gravar, registrarArquivo, protegidosDuplicariam, baseDaChave, COLUNAS };
