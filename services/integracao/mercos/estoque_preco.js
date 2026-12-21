const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — estoque e preço enviados pela fila (etapa 3; docs/integracao_mercos/decisoes.md, "Etapa 3").
 * Mesmas regras do desktop (uIntegracaoMercos.pas: integrarEstoqueProdutoEmLote, getSaldoProduto,
 * integrarPrecoProdutoEmLote; filtros de InserePendenciaIntegracaoMercos, uFuncoesIntegracoes.pas), conferidas de novo
 * na hora do envio (o estado ATUAL do produto: várias pendências do mesmo produto viram um envio só).
 *
 * Quando nada é enviado (sem erro): "Somente sincronizar itens com o campo Site" desmarcado (como no desktop, desmarcado = a
 * integração não envia nenhum item), produto inativo ou sem "Site" (DESTACAR = N) e, no estoque, "Enviar o estoque"
 * desmarcado.
 *
 * Códigos do produto na Mercos: publico.produto_mercos_ids da empresa, um por unidade (UNIDADE_ID = unid_prod.CODUNID;
 * 0 = unidade padrão). Em unidade que não é a padrão de saída, o saldo é multiplicado pelo FATOR_QTDE e o preço pelo
 * FATOR_VAL, como o desktop. Produto sem código: aguarda se o cadastro do produto ainda está na fila da Mercos (o
 * desktop o envia até a etapa 4), senão fica para o usuário ligar o código (Produtos > Mais ações > Mercos).
 *
 * Estoque: PUT /ajustar_estoque_em_lote [{ produto_id, novo_saldo }] com a soma, pelos setores da integração
 * (mercos_setor_estoque) em que o produto tem linha (prod_setor), do estoque real (fórmula do sistema) ou da fórmula
 * customizada da integração — sempre pela rotina de estoque da API (services/compras/setor.js getEstoqueReal). Duas
 * casas, sem truncar nem zerar negativos (como o desktop).
 *
 * Preço: POST /produtos_tabela_preco_em_lote [{ tabela_id, produto_id, preco }] para cada tabela de preço marcada "Site"
 * e com código da Mercos na empresa (codigos.js) em que o produto tem preço. A chave da fila do desktop não guarda a
 * tabela (OBJETO + ID_OBJETO + VALOR + API): a web manda o preço do produto em todas as tabelas de uma vez. Valor pelo
 * serviço único de preços (services/precos: índice do produto indexado), arredondado a 2 casas.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const sim = (conf, campo) => String(conf.valores && conf.valores[campo]).toUpperCase() === 'S';

class ErroEnvio extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

/** Fórmula a passar ao getEstoqueReal (null = a do sistema). */
function formulaDoCalculo(conf) {
    if (conf.calculoEstoque === 'ESTOQUE_REAL') return null;
    if (!texto(conf.formulaEstoque)) throw new ErroEnvio('A fórmula do estoque customizado da integração está vazia: marque os componentes em "Estoque enviado" na tela da integração ou escolha o estoque real', { configuracao: true });
    return texto(conf.formulaEstoque);
}

/** Linhas de prod_setor → produto: Map(linha → produto). */
async function produtosDasLinhas(linhas) {
    const lista = [...new Set(linhas.map(Number).filter((n) => n > 0))];
    if (!lista.length) return new Map();
    const r = await consultar(`SELECT CODIGO AS linha, PRODUTO AS produto FROM ${B('principal')}.prod_setor WHERE CODIGO IN (:lista)`, { lista });
    return new Map(r.map((l) => [Number(l.linha), Number(l.produto)]));
}

/** Situação dos produtos: Map(produto → { ativo, site, descricao }). */
async function situacaoProdutos(produtos) {
    if (!produtos.length) return new Map();
    const r = await consultar(`SELECT CODIGO AS p, TRIM(DESCRICAO) AS d, IFNULL(DESTACAR, 'N') AS destacar, IFNULL(ATIVO, 'S') AS ativo
        FROM ${B('publico')}.cad_prod WHERE CODIGO IN (:produtos)`, { produtos });
    return new Map(r.map((l) => [Number(l.p), { ativo: texto(l.ativo).toUpperCase() !== 'N', site: texto(l.destacar).toUpperCase() !== 'N', descricao: texto(l.d) }]));
}

/**
 * Códigos da Mercos dos produtos na empresa com a unidade: Map(produto → [{ mercos, padrao, fatorQtde, fatorValor }]).
 * opcoes.produtos = lista.
 */
async function codigosMercos(empresaId, produtos) {
    if (!produtos.length) return new Map();
    const r = await consultar(`SELECT i.PRODUTO_ID AS p, TRIM(i.MERCOS_ID) AS mercos, IFNULL(i.UNIDADE_ID, 0) AS unidade,
            IFNULL(u.PADR_SAI, 'N') AS padrao, u.FATOR_QTDE AS fq, u.FATOR_VAL AS fv
          FROM ${B('publico')}.produto_mercos_ids i
          LEFT JOIN ${B('publico')}.unid_prod u ON u.PRODUTO = i.PRODUTO_ID AND u.CODUNID = i.UNIDADE_ID AND IFNULL(i.UNIDADE_ID, 0) > 0
         WHERE i.EMPRESA_ID = :empresa AND i.PRODUTO_ID IN (:produtos) AND TRIM(IFNULL(i.MERCOS_ID, '')) NOT IN ('', '0')
         ORDER BY i.PRODUTO_ID, i.ID`, { empresa: Number(empresaId), produtos });
    const mapa = new Map();
    for (const l of r) {
        const p = Number(l.p);
        if (!mapa.has(p)) mapa.set(p, []);
        if (mapa.get(p).some((c) => c.mercos === texto(l.mercos))) continue;
        const padrao = Number(l.unidade) === 0 || texto(l.padrao).toUpperCase() === 'S';
        mapa.get(p).push({ mercos: texto(l.mercos), padrao, fatorQtde: Number(l.fq) || 1, fatorValor: Number(l.fv) || 1 });
    }
    return mapa;
}

/** Produtos cujo cadastro ainda está na fila da Mercos da empresa (o código chega quando o cadastro for enviado). */
async function cadastrosNaFila(empresaId, produtos) {
    if (!produtos.length) return new Set();
    const r = await consultar(`SELECT DISTINCT ID_OBJETO AS p FROM ${B('principal')}.pendencias_integracao
        WHERE API = 'MERCOS' AND OBJETO = 'PRODUTO' AND EMPRESA_ID = :empresa AND ID_OBJETO IN (:produtos)`, { empresa: Number(empresaId), produtos });
    return new Set(r.map((l) => Number(l.p)));
}

/**
 * Filtro comum (puro): devolve { enviar: [produtos], resultados: Map(produto → resultado) } para os que não vão.
 * codigos: Map de codigosMercos; naFila: Set de cadastrosNaFila.
 */
function separar(conf, produtos, situacoes, codigos, naFila, oque) {
    const resultados = new Map();
    const enviar = [];
    for (const p of produtos) {
        const s = situacoes.get(p);
        if (!s) resultados.set(p, { ok: true, nada: true, mensagem: 'produto excluído do MaestriaTech: nada a enviar' });
        else if (!sim(conf, 'somente_site')) resultados.set(p, { ok: true, nada: true, mensagem: `"Somente sincronizar itens com o campo Site" está desmarcado: a integração não envia ${oque}` });
        else if (!s.ativo) resultados.set(p, { ok: true, nada: true, mensagem: 'produto inativo: nada a enviar' });
        else if (!s.site) resultados.set(p, { ok: true, nada: true, mensagem: 'produto sem a marca "Site": nada a enviar' });
        else if (!(codigos.get(p) || []).length) {
            resultados.set(p, naFila.has(p)
                ? { ok: false, aguardar: true, mensagem: 'Aguardando o envio do cadastro do produto à Mercos (o código da Mercos ainda não existe)' }
                : { ok: false, definitivo: true, mensagem: 'Não enviado: o produto não tem código da Mercos nesta empresa (ligue o código em Produtos > Mais ações > Mercos)' });
        } else enviar.push(p);
    }
    return { enviar, resultados };
}

/** Saldo de um produto (soma dos setores da integração em que ele tem linha). opcoes.estoqueReal para testes. */
async function saldoDoProduto(conf, produto, setores, { estoqueReal = null } = {}) {
    const calcular = estoqueReal || require('../../compras/setor').getEstoqueReal;
    const formula = formulaDoCalculo(conf);
    let total = 0;
    for (const s of setores) total += Number(await calcular(Number(produto), Number(s), conf.empresaId, 'S', formula)) || 0;
    return r2(total);
}

/** Setores da integração em que cada produto tem linha: Map(produto → [setores]). */
async function setoresDosProdutos(conf, produtos) {
    if (!produtos.length) return new Map();
    const r = await consultar(`SELECT DISTINCT ps.PRODUTO AS p, s.SETOR_ESTOQUE_ID AS setor FROM ${B('principal')}.prod_setor ps
        JOIN ${B('principal')}.mercos_setor_estoque s ON s.SETOR_ESTOQUE_ID = ps.SETOR AND s.INTEGRACAO_MERCOS_ID = :id
        WHERE ps.PRODUTO IN (:produtos)`, { id: conf.id, produtos });
    const mapa = new Map();
    for (const l of r) {
        if (!mapa.has(Number(l.p))) mapa.set(Number(l.p), []);
        mapa.get(Number(l.p)).push(Number(l.setor));
    }
    return mapa;
}

const tamanhoLote = (conf) => Math.min(500, Math.max(1, Number(conf.valores && conf.valores.registros_por_requisicao) || 50));

/** Envia um lote; devolve o erro (texto) ou null. */
async function enviarLote(cliente, conf, metodo, caminho, corpo) {
    try {
        await cliente.enviar(require('./configuracao').paraCliente(conf), metodo, caminho, corpo);
        return null;
    } catch (erro) {
        return erro;
    }
}

/**
 * Estoque dos produtos. Devolve Map(produto → { ok, nada?, aguardar?, definitivo?, mensagem }). Erro de configuração
 * (sem setor, fórmula vazia): ErroEnvio com configuracao = true. opcoes (testes): { estoqueReal, situacoes, codigos, naFila,
 * setores, setoresConfigurados }.
 */
async function enviarEstoque(conf, cliente, produtos, opcoes = {}) {
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const resultado = new Map();
    if (!sim(conf, 'integrar_estoque')) {
        lista.forEach((p) => resultado.set(p, { ok: true, nada: true, mensagem: '"Enviar o estoque" está desmarcado na integração: nada a enviar' }));
        return resultado;
    }
    const situacoes = opcoes.situacoes || await situacaoProdutos(lista);
    const codigos = opcoes.codigos || await codigosMercos(conf.empresaId, lista);
    const naFila = opcoes.naFila || await cadastrosNaFila(conf.empresaId, lista);
    const { enviar, resultados } = separar(conf, lista, situacoes, codigos, naFila, 'o estoque');
    resultados.forEach((r, p) => resultado.set(p, r));
    if (!enviar.length) return resultado;
    const configurados = opcoes.setoresConfigurados || (await require('./configuracao').listas(conf.id)).setores_estoque;
    if (!configurados.length) throw new ErroEnvio('A integração não tem setor de estoque: escolha os setores em "Estoque enviado" na tela da integração', { configuracao: true });
    formulaDoCalculo(conf);
    const setores = opcoes.setores || await setoresDosProdutos(conf, enviar);
    const itens = [];
    for (const p of enviar) {
        let saldo;
        try {
            saldo = await saldoDoProduto(conf, p, setores.get(p) || [], opcoes);
        } catch (erro) {
            resultado.set(p, { ok: false, mensagem: `Erro ao calcular o estoque: ${erro.message}` });
            continue;
        }
        const linhas = codigos.get(p).map((c) => ({ produto_id: Number(c.mercos), novo_saldo: r2(c.padrao ? saldo : saldo * c.fatorQtde) }));
        itens.push({ p, linhas, saldo });
    }
    for (let k = 0; k < itens.length; k += tamanhoLote(conf)) {
        const lote = itens.slice(k, k + tamanhoLote(conf));
        const erro = await enviarLote(cliente, conf, 'PUT', '/ajustar_estoque_em_lote', lote.flatMap((i) => i.linhas));
        for (const i of lote) {
            const saldo = String(i.saldo.toFixed(2)).replace('.', ',');
            resultado.set(i.p, erro
                ? { ok: false, mensagem: `Não enviado: ${erro.message}` }
                : { ok: true, mensagem: `estoque ${saldo} enviado (${i.linhas.length > 1 ? `códigos ${i.linhas.map((l) => l.produto_id).join(', ')}` : `código ${i.linhas[0].produto_id}`} da Mercos)` });
        }
    }
    return resultado;
}

/** Tabelas de preço enviadas: marcadas "Site" e com código da Mercos na empresa (codigos.js). Map(tabela → código da Mercos). */
async function tabelasDoSite(empresa) {
    const r = await consultar(`SELECT CODIGO AS t FROM ${B('publico')}.tab_precos WHERE IFNULL(SITE, 'N') = 'S'`);
    const mapa = await require('./codigos').codigos(empresa, 'TABELA_PRECO', r.map((l) => Number(l.t)));
    return new Map([...mapa].map(([t, m]) => [Number(t), Number(m)]).filter(([, m]) => m > 0));
}

/** Linhas do lote de preço de um produto (pura). ctx = precos.tabelas.contexto(produto). */
function linhasDePreco(ctx, codigos, tabelas) {
    if (!ctx) return [];
    const calculo = require('../../precos').calculo;
    const indexado = !!(ctx.produto && ctx.produto.indexado);
    const linhas = [];
    for (const l of ctx.linhas || []) {
        const mercos = tabelas.get(Number(l.TABELA));
        if (!mercos) continue;
        const preco = calculo.aplicarIndice(l.PRECO, ctx.indice, indexado, 'aplicar');
        for (const c of codigos) linhas.push({ tabela_id: mercos, produto_id: Number(c.mercos), preco: r2(c.padrao ? preco : preco * c.fatorValor) });
    }
    return linhas;
}

/**
 * Preço dos produtos em todas as tabelas do site. Devolve Map(produto → resultado). opcoes (testes): { contexto,
 * tabelas, situacoes, codigos, naFila }.
 */
async function enviarPreco(conf, cliente, produtos, opcoes = {}) {
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const resultado = new Map();
    const situacoes = opcoes.situacoes || await situacaoProdutos(lista);
    const codigos = opcoes.codigos || await codigosMercos(conf.empresaId, lista);
    const naFila = opcoes.naFila || await cadastrosNaFila(conf.empresaId, lista);
    const { enviar, resultados } = separar(conf, lista, situacoes, codigos, naFila, 'os preços');
    resultados.forEach((r, p) => resultado.set(p, r));
    if (!enviar.length) return resultado;
    const tabelas = opcoes.tabelas || await tabelasDoSite(conf.empresaId);
    const contexto = opcoes.contexto || ((ps) => require('../../precos').tabelas.contexto(ps));
    const ctxs = await contexto(enviar);
    const itens = [];
    for (const p of enviar) {
        const linhas = linhasDePreco(ctxs.get(p), codigos.get(p), tabelas);
        if (!linhas.length) resultado.set(p, { ok: true, nada: true, mensagem: 'o produto não tem preço em nenhuma tabela marcada "Site" com código da Mercos: nada a enviar' });
        else itens.push({ p, linhas });
    }
    for (let k = 0; k < itens.length; k += tamanhoLote(conf)) {
        const lote = itens.slice(k, k + tamanhoLote(conf));
        const erro = await enviarLote(cliente, conf, 'POST', '/produtos_tabela_preco_em_lote', lote.flatMap((i) => i.linhas));
        for (const i of lote) {
            const tabs = [...new Set(i.linhas.map((l) => l.tabela_id))].length;
            resultado.set(i.p, erro ? { ok: false, mensagem: `Não enviado: ${erro.message}` } : { ok: true, mensagem: `preço enviado em ${tabs} tabela(s) da Mercos` });
        }
    }
    return resultado;
}

module.exports = {
    ErroEnvio, formulaDoCalculo, produtosDasLinhas, situacaoProdutos, codigosMercos, cadastrosNaFila, separar, saldoDoProduto, setoresDosProdutos,
    enviarEstoque, tabelasDoSite, linhasDePreco, enviarPreco, tamanhoLote,
};
