const crypto = require('crypto');
const { QueryTypes } = require('sequelize');

/*
 * Conciliação marketplace — gravação idempotente dos movimentos em ${DB_PREFIX}_principal.marketplace_movimento.
 *
 * A mesma linha pode chegar várias vezes (relatório diário reprocessado, período sobreposto, o mesmo arquivo
 * importado à mão): cada movimento tem uma CHAVE (SHA-256) e a tabela tem chave única (CONTA_ID, FONTE, CHAVE).
 * Só as chaves que ainda não existem são inseridas; as que já existem não são alteradas (a conciliação delas
 * continua como está).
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
 * do mesmo movimento vindo pela API (em inglês): a importação recusa misturar os dois layouts no mesmo período da
 * mesma conta (conciliacao.js).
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
 * arquivo: { nome, conteudo (Buffer, para o hash) ou hash, periodo, inicio, fim, saldoInicial, saldoFinal, avisos, linhas }
 */
async function registrarArquivo({ contaId, empresaId, fonte, origem, arquivo, usuarioId = 0 }, t, o = {}) {
    const { db, banco } = opcoes(o);
    const hash = arquivo.hash || sha(Buffer.isBuffer(arquivo.conteudo) ? arquivo.conteudo.toString('base64') : String(arquivo.conteudo || ''));
    const [existe] = await db.query(`SELECT ID AS id FROM ${banco}.marketplace_arquivo WHERE CONTA_ID = :contaId AND FONTE = :fonte AND HASH = :hash`,
        { type: QueryTypes.SELECT, replacements: { contaId, fonte, hash }, transaction: t });
    if (existe) return { id: existe.id, novo: false, hash };
    const [id] = await db.query(`
        INSERT INTO ${banco}.marketplace_arquivo
               (CONTA_ID, EMPRESA_ID, FONTE, ORIGEM, ${o.etapa2 === false ? '' : 'LAYOUT, NUMERO_CONTA, SALDO_CALCULADO, CONFERE, '}NOME_ARQUIVO, HASH, PERIODO,
                DATA_INICIAL, DATA_FINAL, SALDO_INICIAL, SALDO_FINAL, QTD_LINHAS, AVISOS, IMPORTADO_EM, IMPORTADO_POR)
        VALUES (:contaId, :empresaId, :fonte, :origem, ${o.etapa2 === false ? '' : ':layout, :numeroConta, :saldoCalculado, :confere, '}:nome, :hash, :periodo,
                :inicio, :fim, :saldoInicial, :saldoFinal, :linhas, :avisos, :agora, :usuarioId)`, {
        type: QueryTypes.INSERT, transaction: t,
        replacements: {
            contaId, empresaId, fonte, origem, nome: String(arquivo.nome || '').slice(0, 150), hash, periodo: String(arquivo.periodo || '').slice(0, 10),
            inicio: arquivo.inicio || null, fim: arquivo.fim || null,
            saldoInicial: arquivo.saldoInicial ?? null, saldoFinal: arquivo.saldoFinal ?? null,
            linhas: Number(arquivo.linhas) || 0, avisos: JSON.stringify(arquivo.avisos || []), agora: agoraLocal(), usuarioId: Number(usuarioId) || 0,
            layout: ['PT', 'PI'].includes(arquivo.layout) ? arquivo.layout : 'EN', numeroConta: String(arquivo.numeroConta || '').slice(0, 30),
            saldoCalculado: arquivo.saldoCalculado ?? null, confere: arquivo.confere === true ? 'S' : arquivo.confere === false ? 'N' : '',
        },
    });
    return { id, novo: true, hash };
}

/**
 * Grava os movimentos que ainda não existem. movimentos: saída do leitor (ou do faturamento).
 * Devolve { total, novos, existentes, arquivoId }.
 */
async function gravar({ contaId, empresaId, fonte = 'LIBERACAO', origem = 'API', movimentos, arquivo = null, usuarioId = 0 }, t, o = {}) {
    if (!contaId || !empresaId) throw new Error('Conta e empresa são obrigatórias para gravar os movimentos.');
    if (!['LIBERACAO', 'FATURAMENTO'].includes(fonte)) throw new Error('Fonte inválida.');
    if (!['API', 'ARQUIVO'].includes(origem)) throw new Error('Origem inválida.');
    const { db, banco } = opcoes(o);
    const preparados = prepararMovimentos(movimentos, fonte);

    let arquivoId = null;
    let arquivoRepetido = false;
    if (arquivo) {
        const r = await registrarArquivo({ contaId, empresaId, fonte, origem, arquivo: { linhas: preparados.length, ...arquivo }, usuarioId }, t, { db, banco, etapa2: o.etapa2 });
        arquivoId = r.id;
        arquivoRepetido = !r.novo;
    }

    const ctx = { contaId, empresaId, origem, arquivoId, agora: agoraLocal() };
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
    }

    if (arquivoId && !arquivoRepetido) {
        const creditos = preparados.reduce((s, m) => s + (Number(m.valorCredito) || 0), 0);
        const debitos = preparados.reduce((s, m) => s + Math.abs(Number(m.valorDebito) || 0), 0);
        await db.query(`UPDATE ${banco}.marketplace_arquivo SET QTD_NOVAS = QTD_NOVAS + :novos, TOTAL_CREDITOS = :creditos, TOTAL_DEBITOS = :debitos WHERE ID = :id`,
            { type: QueryTypes.UPDATE, replacements: { novos, creditos: v2(creditos), debitos: v2(debitos), id: arquivoId }, transaction: t });
    }
    return { total: preparados.length, novos, existentes: preparados.length - novos, arquivoId, arquivoRepetido };
}

module.exports = { prepararMovimentos, gravar, registrarArquivo, baseDaChave, COLUNAS };
