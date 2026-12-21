const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — alteração do pedido feita no SAX enviada à Mercos pela fila (etapa 5; docs/integracao_mercos/
 * decisoes.md, "Etapa 5"). Corpo e regras do desktop (uIntegracaoMercos.pas: integrarAlteracaoPedido; filtro de
 * InserePendenciaIntegracaoMercos, uFuncoesIntegracoes.pas; gerada por CadOrcamentos.pas ao gravar um pedido que já
 * existia).
 *
 * ALTERACAO_PEDIDO_VENDA (ID_OBJETO = pedido): PUT /v2/pedidos/{id da Mercos} com o que mudou em relação à última versão
 *   enviada (pedido_mercos.JSON_ULTIMA_ALTERACAO; sem ela, o JSON importado): cliente_id, data_emissao,
 *   transportadora_id, condicao_pagamento_id, condicao_pagamento e observacoes, e os itens:
 *     - item da Mercos cujo produto continua no pedido: { id, quantidade, preco_tabela, tabela_preco_id? };
 *     - item da Mercos cujo produto saiu do pedido: { id, excluido: true };
 *     - produto novo no pedido: { produto_id (código da Mercos da unidade do item), quantidade, preco_tabela }.
 *   Se a Mercos responde 422 dizendo que itens não existem, envia de novo uma vez sem as exclusões citadas (como o
 *   desktop). Depois do envio, lê o pedido na Mercos e grava em pedido_mercos.JSON_ULTIMA_ALTERACAO.
 *   Só com "Enviar à Mercos as alterações do pedido feitas no SAX" (INTEGRAR_ATUALIZACAO_PEDIDO) e pedido importado da
 *   Mercos (pedido_mercos). Pedido cancelado não vai (o cancelamento vai pelo STATUS_PEDIDO).
 * Diferenças conscientes em relação ao desktop: o cliente, a transportadora e a condição sem código da Mercos não são
 *   enviados (o desktop mandava o cliente vazio); cada item do SAX casa com um só item da Mercos (o desktop casava o
 *   mesmo item do SAX com todos os itens da Mercos do mesmo produto).
 *
 * Quem gera: a gravação do pedido no SAX Web e no aplicativo (pedido_venda_gravacao.js → enfileirar.aoAlterarPedido),
 * para a empresa que importou o pedido; o desktop gera as suas.
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const sim = (conf, campo) => String(conf.valores && conf.valores[campo]).toUpperCase() === 'S';

const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });
const empresaMercos = (conf) => require('./configuracao').paraCliente(conf);

/** Quantidade/preço no formato do desktop (0.00###): ao menos 2 casas e até 5. */
function numeroMercos(v) {
    let t = (Number(v) || 0).toFixed(5).replace(/0+$/, '');
    const [i, d = ''] = t.split('.');
    t = `${i}.${d.padEnd(2, '0')}`;
    return t;
}

function lerJson(v) {
    const t = texto(v);
    if (!t || t === 'NÃO FOI POSSÍVEL RECUPERAR O PEDIDO ALTERADO') return null;
    try { const o = JSON.parse(t); return o && typeof o === 'object' ? o : null; } catch (e) { return null; }
}

// ------------------------------------------------------------------------------------------------ dados (banco)

const DADOS = {
    async pedido(codigo) {
        const [p] = await consultar(`SELECT o.CODIGO AS codigo, o.COD_EXTERNO AS externo, IFNULL(o.MERCOS, 'N') AS mercos, o.SITUACAO AS situacao, o.CLIENTE AS cliente,
                DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') AS emissao, IFNULL(o.TRANSPORTADORA, 0) AS transportadora, IFNULL(o.FORMA_PAGAMENTO, 0) AS forma,
                TRIM(IFNULL(f.DESCRICAO, '')) AS forma_nome, CONVERT(IFNULL(o.OBSERVACOES, '') USING utf8) AS observacoes,
                CONVERT(m.JSON USING utf8) AS json, CONVERT(m.JSON_ULTIMA_ALTERACAO USING utf8) AS ultimo
            FROM ${B('principal')}.cad_orca o
            LEFT JOIN ${B('principal')}.pedido_mercos m ON m.PEDIDO_SAX_ID = o.CODIGO
            LEFT JOIN ${B('publico')}.cad_fpgt f ON f.CODIGO = o.FORMA_PAGAMENTO
            WHERE o.CODIGO = :codigo`, { codigo: n(codigo) });
        if (!p) return null;
        return {
            codigo: n(p.codigo), externo: n(p.externo), mercos: texto(p.mercos).toUpperCase() === 'S', situacao: texto(p.situacao).toUpperCase(), cliente: n(p.cliente),
            emissao: texto(p.emissao), transportadora: n(p.transportadora), forma: n(p.forma), formaNome: texto(p.forma_nome), observacoes: texto(p.observacoes),
            temJson: !!texto(p.json), original: lerJson(p.ultimo) || lerJson(p.json),
        };
    },
    async itens(codigo) {
        const r = await consultar(`SELECT SEQUENCIA AS seq, PRODUTO AS produto, QUANTIDADE AS qtd, PRECO_TABELA AS preco_tabela, UNITARIO AS unitario, IFNULL(TABELA, 0) AS tabela,
                TRIM(IFNULL(UNIDADE, '')) AS sigla FROM ${B('principal')}.pro_orca WHERE ORCAMENTO = :codigo ORDER BY SEQUENCIA`, { codigo: n(codigo) });
        return r.map((l) => ({ seq: n(l.seq), produto: n(l.produto), quantidade: Number(l.qtd) || 0, precoTabela: Number(l.preco_tabela) || 0, unitario: Number(l.unitario) || 0, tabela: n(l.tabela), sigla: texto(l.sigla) }));
    },
    /** Código da Mercos de um cadastro na empresa (cliente, fornecedor, forma_pagamento): texto ou ''. */
    async codigo(tipo, coluna, id, empresa) {
        if (!(n(id) > 0)) return '';
        const [l] = await consultar(`SELECT TRIM(MERCOS_ID) AS m FROM ${B('publico')}.${tipo}_mercos_ids WHERE ${coluna} = :id AND EMPRESA_ID = :empresa
            AND TRIM(IFNULL(MERCOS_ID, '')) NOT IN ('', '0') ORDER BY ID LIMIT 1`, { id: n(id), empresa: n(empresa) });
        return l ? texto(l.m) : '';
    },
    /** Produto do SAX de cada código da Mercos da empresa: Map(código → produto). */
    async produtosDosCodigos(empresa, codigos) {
        const lista = [...new Set(codigos.map((c) => texto(c)).filter((c) => c && c !== '0'))];
        if (!lista.length) return new Map();
        const r = await consultar(`SELECT TRIM(MERCOS_ID) AS m, PRODUTO_ID AS p FROM ${B('publico')}.produto_mercos_ids WHERE EMPRESA_ID = :empresa AND TRIM(MERCOS_ID) IN (:lista)`, { empresa: n(empresa), lista });
        return new Map(r.map((l) => [texto(l.m), n(l.p)]));
    },
    /** Códigos da Mercos do produto na empresa com a sigla da unidade: [{ mercos, sigla }]. */
    async codigosDoProduto(produto, empresa) {
        const r = await consultar(`SELECT TRIM(v.MERCOS_ID) AS m, TRIM(IFNULL(u.SIGLA, '')) AS sigla FROM ${B('publico')}.produto_mercos_ids v
            LEFT JOIN ${B('publico')}.cad_unid u ON u.CODIGO = v.UNIDADE_ID
            WHERE v.PRODUTO_ID = :produto AND v.EMPRESA_ID = :empresa AND TRIM(IFNULL(v.MERCOS_ID, '')) NOT IN ('', '0') ORDER BY v.ID`, { produto: n(produto), empresa: n(empresa) });
        return r.map((l) => ({ mercos: texto(l.m), sigla: texto(l.sigla) }));
    },
    /** Código da Mercos da tabela de preço na empresa (codigos.js). */
    async tabelaMercos(tabela, empresa) {
        if (!(n(tabela) > 0)) return 0;
        return n(await require('./codigos').codigo(empresa, 'TABELA_PRECO', n(tabela)));
    },
    async gravarUltimaAlteracao(codigo, json) {
        await executar(`UPDATE ${B('principal')}.pedido_mercos SET JSON_ULTIMA_ALTERACAO = :json WHERE PEDIDO_SAX_ID = :codigo`, { codigo: n(codigo), json });
    },
};

const dadosDe = (opcoes) => ({ ...DADOS, ...(opcoes && opcoes.dados) });

/**
 * Corpo da alteração (puro). original: JSON da Mercos; pedido: cabeçalho do SAX com os códigos da Mercos já resolvidos
 * ({ cliente, transportadora, condicao, condicaoNome, emissao, observacoes }); itens: itens do SAX com
 * { produto, quantidade, precoTabela, unitario, tabelaMercos, produtoMercos (para os novos) }; produtoDoCodigo:
 * Map(código da Mercos → produto do SAX); ignorar: texto do erro anterior (exclusões citadas nele não vão).
 * Devolve { corpo, semCodigo: [produtos novos sem código da Mercos] }.
 */
function corpoAlteracao(original, pedido, itens, produtoDoCodigo, ignorar = '') {
    const corpo = {};
    if (pedido.cliente && texto(original.cliente_id) !== texto(pedido.cliente)) corpo.cliente_id = n(pedido.cliente);
    if (pedido.emissao && texto(original.data_emissao).slice(0, 10) !== pedido.emissao) corpo.data_emissao = pedido.emissao;
    if (pedido.transportadora && n(original.transportadora_id) !== n(pedido.transportadora)) corpo.transportadora_id = n(pedido.transportadora);
    if (pedido.condicao && n(original.condicao_pagamento_id) !== n(pedido.condicao)) corpo.condicao_pagamento_id = n(pedido.condicao);
    if (pedido.condicaoNome && texto(original.condicao_pagamento) !== pedido.condicaoNome) corpo.condicao_pagamento = pedido.condicaoNome;
    if (texto(original.observacoes) !== texto(pedido.observacoes)) corpo.observacoes = texto(pedido.observacoes);
    corpo.itens = [];
    const usados = new Set();
    const ativos = (Array.isArray(original.itens) ? original.itens : []).filter((i) => i && !i.excluido);
    for (const item of ativos) {
        const produto = produtoDoCodigo.get(texto(item.produto_id)) || 0;
        const k = produto ? itens.findIndex((x, idx) => !usados.has(idx) && x.produto === produto) : -1;
        if (k >= 0) {
            usados.add(k);
            const x = itens[k];
            const alterado = { id: n(item.id), quantidade: numeroMercos(x.quantidade), preco_tabela: numeroMercos(x.precoTabela > 0 ? x.precoTabela : x.unitario) };
            if (x.tabelaMercos > 0) alterado.tabela_preco_id = String(x.tabelaMercos);
            corpo.itens.push(alterado);
        } else if (!texto(ignorar).includes(String(item.id))) {
            corpo.itens.push({ id: n(item.id), excluido: true });
        }
    }
    const semCodigo = [];
    itens.forEach((x, idx) => {
        if (usados.has(idx)) return;
        if (!x.produtoMercos) { semCodigo.push(x.produto); return; }
        const novo = { produto_id: n(x.produtoMercos), quantidade: numeroMercos(x.quantidade) };
        if (x.precoTabela > 0) novo.preco_tabela = numeroMercos(x.precoTabela);
        corpo.itens.push(novo);
    });
    return { corpo, semCodigo };
}

/** ALTERACAO_PEDIDO_VENDA: envia a alteração do pedido à Mercos. */
async function processarAlteracao(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    if (!sim(conf, 'enviar_alteracao_pedido')) return nada('"Enviar à Mercos as alterações do pedido feitas no MaestriaTech" está desmarcado: nada a enviar');
    const pedido = await dados.pedido(n(id));
    if (!pedido) return nada('pedido excluído do MaestriaTech: nada a enviar');
    if (!pedido.mercos || !(pedido.externo > 0) || !pedido.temJson) return nada('o pedido não veio da Mercos: nada a enviar');
    if (pedido.situacao === 'CA') return nada('pedido cancelado: o cancelamento vai pela situação do pedido');
    if (!pedido.original) return definitivo('Não enviado: o pedido gravado da Mercos está ilegível (pedido_mercos); reprocesse o pedido em Pedidos da Mercos');
    const e = conf.empresaId;
    const itensSax = await dados.itens(pedido.codigo);
    const produtoDoCodigo = await dados.produtosDosCodigos(e, (pedido.original.itens || []).map((i) => i && i.produto_id));
    const itens = [];
    for (const x of itensSax) {
        const codigos = await dados.codigosDoProduto(x.produto, e);
        const daUnidade = codigos.find((c) => c.sigla && c.sigla.toUpperCase() === x.sigla.toUpperCase()) || codigos[0] || null;
        itens.push({ ...x, produtoMercos: daUnidade ? daUnidade.mercos : '', tabelaMercos: await dados.tabelaMercos(x.tabela, e) });
    }
    const cabecalho = {
        cliente: await dados.codigo('cliente', 'CLIENTE_ID', pedido.cliente, e),
        transportadora: await dados.codigo('fornecedor', 'FORNECEDOR_ID', pedido.transportadora, e),
        condicao: await dados.codigo('forma_pagamento', 'FORMA_PAGAMENTO_ID', pedido.forma, e),
        condicaoNome: pedido.formaNome, emissao: pedido.emissao, observacoes: pedido.observacoes,
    };
    const enviar = async (ignorar) => {
        const { corpo, semCodigo } = corpoAlteracao(pedido.original, cabecalho, itens, produtoDoCodigo, ignorar);
        if (semCodigo.length) throw Object.assign(new Error(`o(s) produto(s) ${semCodigo.join(', ')} do pedido não têm código da Mercos nesta empresa`), { definitivo: true });
        await cliente.enviar(empresaMercos(conf), 'PUT', `/pedidos/${pedido.externo}`, corpo, { v2: true });
        return corpo;
    };
    let corpo;
    try {
        try {
            corpo = await enviar('');
        } catch (erro) {
            // Itens que a Mercos diz não existir no pedido: nova tentativa sem essas exclusões (como o desktop)
            if (Number(erro.statusMercos) === 422 && /existem/i.test(String(erro.message))) corpo = await enviar(String(erro.message));
            else throw erro;
        }
    } catch (erro) {
        if (erro.definitivo) return definitivo(`Não enviado: ${erro.message}`);
        if (Number(erro.statusMercos) === 404) return definitivo(`Não enviado: o pedido ${pedido.externo} não existe na Mercos (${erro.message})`);
        return { ok: false, mensagem: `Não enviado: ${erro.message}` };
    }
    try {
        const atual = await cliente.get(empresaMercos(conf), `/pedidos/${pedido.externo}`, { v2: true });
        await dados.gravarUltimaAlteracao(pedido.codigo, atual ? JSON.stringify(atual) : 'NÃO FOI POSSÍVEL RECUPERAR O PEDIDO ALTERADO');
    } catch (erro) {
        await dados.gravarUltimaAlteracao(pedido.codigo, 'NÃO FOI POSSÍVEL RECUPERAR O PEDIDO ALTERADO').catch(() => {});
    }
    const qtd = corpo.itens.length;
    const cab = Object.keys(corpo).filter((k) => k !== 'itens');
    return { ok: true, mensagem: `alteração do pedido ${pedido.externo} enviada (${qtd} item(ns)${cab.length ? `; ${cab.join(', ')}` : ''})` };
}

const PROCESSADORES = { ALTERACAO_PEDIDO_VENDA: processarAlteracao };

module.exports = { PROCESSADORES, DADOS, corpoAlteracao, numeroMercos, processarAlteracao };
