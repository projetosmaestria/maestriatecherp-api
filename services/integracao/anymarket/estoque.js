const { QueryTypes } = require('sequelize');

/*
 * AnyMarket — estoque dos produtos ligados (decisão 11).
 *
 * Pendência ESTOQUE_PRODUTO no formato do desktop: ID_OBJETO = linha de prod_setor (services/estoque/integracoes.js, aviso
 * da rotina única de estoque, prioridade 12). O envio olha o produto da linha e manda o saldo ATUAL (várias linhas do
 * mesmo produto viram um envio só).
 *
 * Produto ligado: marcado para a AnyMarket na empresa (publico.produto_anymarket_filial.INTEGRAR_ANYMARKET = 'S').
 * Código enviado (partnerId), como "Sincronizar produtos por" (SINCRONIZAR_PRODUTO_ESTOQUE) do desktop:
 *   SKU         os códigos do produto em produto_anymarket_ids da empresa (TIPO_CODIGO SKU primeiro); sem código, nada
 *               é enviado;
 *   PARTNER_ID  o código do produto no SAX (o partnerId que o desktop grava ao cadastrar o SKU na AnyMarket).
 *
 * Quantidade: soma, pelos setores de estoque DA INTEGRAÇÃO (integracao_anymarket_setor_est), do cálculo de
 * "Sincronizar estoque", sempre pela rotina de estoque da API (services/compras/setor.js getEstoqueReal):
 *   ESTOQUE_ATUAL        saldo do setor (funEstoqueAtual);
 *   ESTOQUE_REAL         fórmula de estoque real dos parâmetros do sistema;
 *   ESTOQUE_CUSTOMIZADO  fórmula montada pelas marcações da integração (FORMULA_ESTOQUE); vazia = erro de configuração.
 * Negativo vira 0. Sem setor configurado nada é enviado (erro de configuração): enviar 0 zeraria os anúncios.
 *
 * Envio: PUT /v2/stocks [{ partnerId, quantity, cost, additionalTime }] em lotes de até 200 (limite da AnyMarket). O custo
 * médio vai junto, como o desktop (é o preço quando o produto tem o preço controlado pelo custo, CONTROLE_PRECO = COST),
 * e o prazo adicional é o "Prazo adicional (cross-docking)" do produto na empresa (PRAZO_ADICIONAL).
 *
 * Estoque por local (etapa 2, decisão 11; "Enviar o estoque por local" = ESTOQUE_POR_LOCAL): em vez da soma, uma linha
 * por setor da integração com o saldo daquele setor e stockLocalId = o local de estoque da AnyMarket do setor (criado
 * pelo catálogo com o nome do setor quando ainda não existe; id em setores.ANYMARKET_ID). O desktop só mandava a soma.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const LOTE = 200;

class ErroEstoque extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

/** Fórmula a passar ao getEstoqueReal (null = a do sistema). */
function formulaDoCalculo(conf) {
    if (conf.calculoEstoque === 'ESTOQUE_REAL') return null;
    if (conf.calculoEstoque === 'ESTOQUE_CUSTOMIZADO') {
        if (!String(conf.formulaEstoque || '').trim()) throw new ErroEstoque('O estoque customizado da integração não tem nenhuma marcação: marque o que entra no cálculo ou escolha outro cálculo de estoque', { configuracao: true });
        return String(conf.formulaEstoque);
    }
    return 'funEstoqueAtual';
}

/** Linhas de prod_setor → produto: Map(linha → produto). */
async function produtosDasLinhas(linhas) {
    const lista = [...new Set(linhas.map(Number).filter((n) => n > 0))];
    if (!lista.length) return new Map();
    const r = await consultar(`SELECT CODIGO AS linha, PRODUTO AS produto FROM ${B('principal')}.prod_setor WHERE CODIGO IN (:lista)`, { lista });
    return new Map(r.map((l) => [Number(l.linha), Number(l.produto)]));
}

/**
 * Produtos ligados da empresa: Map(produto → { skus: [códigos SKU], ids: [códigos ID], prazo, controle, grade,
 * gradeIds: [códigos da grade] }). produtos = null → todos os marcados.
 */
async function ligados(empresaId, produtos = null) {
    const lista = produtos ? [...new Set(produtos.map(Number).filter((n) => n > 0))] : null;
    if (lista && !lista.length) return new Map();
    const marcados = await consultar(`SELECT f.PRODUTO_ID AS produto, IFNULL(f.PRAZO_ADICIONAL, 0) AS prazo, IFNULL(f.CONTROLE_PRECO, 'SKU') AS controle,
            IFNULL(p.GRADE, 0) AS grade, gf.CONTROLE_PRECO AS controle_grade
          FROM ${B('publico')}.produto_anymarket_filial f
          JOIN ${B('publico')}.cad_prod p ON p.CODIGO = f.PRODUTO_ID
          LEFT JOIN ${B('publico')}.grade_anymarket_filial gf ON gf.GRADE_ID = p.GRADE AND gf.EMPRESA_ID = f.EMPRESA_ID AND gf.INTEGRAR_ANYMARKET = 'S'
         WHERE f.EMPRESA_ID = :empresa AND f.INTEGRAR_ANYMARKET = 'S' ${lista ? 'AND f.PRODUTO_ID IN (:lista)' : ''}`, { empresa: Number(empresaId), lista });
    const mapa = new Map();
    for (const m of marcados) {
        mapa.set(Number(m.produto), {
            skus: [], ids: [], prazo: Math.max(0, Number(m.prazo) || 0), grade: Number(m.grade) || 0, gradeIds: [],
            // Produto de grade marcada: vale o controle de preço da grade (como a tela de Grades do desktop)
            controle: String((Number(m.grade) && m.controle_grade) || m.controle || 'SKU').toUpperCase(),
        });
    }
    if (!mapa.size) return mapa;
    const codigos = await consultar(`SELECT PRODUTO_ID AS produto, TRIM(ANYMARKET_ID) AS codigo, IFNULL(TIPO_CODIGO, 'ID') AS tipo
          FROM ${B('publico')}.produto_anymarket_ids WHERE EMPRESA_ID = :empresa AND PRODUTO_ID IN (:lista) AND TRIM(ANYMARKET_ID) NOT IN ('', '0') ORDER BY ID`,
    { empresa: Number(empresaId), lista: [...mapa.keys()] });
    for (const c of codigos) {
        const l = mapa.get(Number(c.produto));
        const alvo = c.tipo === 'SKU' ? l.skus : l.ids;
        if (!alvo.includes(c.codigo)) alvo.push(c.codigo);
    }
    const grades = [...new Set([...mapa.values()].map((l) => l.grade).filter(Boolean))];
    if (grades.length) {
        const g = await consultar(`SELECT GRADE_ID AS grade, TRIM(ANYMARKET_ID) AS codigo FROM ${B('publico')}.grade_anymarket_ids
            WHERE EMPRESA_ID = :empresa AND GRADE_ID IN (:grades) AND TRIM(ANYMARKET_ID) NOT IN ('', '0') ORDER BY ID`, { empresa: Number(empresaId), grades });
        for (const l of mapa.values()) l.gradeIds = g.filter((x) => Number(x.grade) === l.grade).map((x) => x.codigo);
    }
    return mapa;
}

/** Códigos (partnerId) a enviar para o produto, conforme "Sincronizar produtos por". */
function partnerIds(conf, produto, l) {
    if (conf.produtoEstoquePor === 'PARTNER_ID') return [String(produto)];
    return l.skus.length ? l.skus : l.ids;
}

/** Saldo a enviar (soma dos setores da integração; negativo = 0). opcoes.estoqueReal para testes. */
async function saldoDoProduto(conf, produto, setores, { estoqueReal = null } = {}) {
    const calcular = estoqueReal || require('../../compras/setor').getEstoqueReal;
    const formula = formulaDoCalculo(conf);
    let total = 0;
    for (const s of setores) total += Number(await calcular(Number(produto), Number(s), conf.empresaId, 'S', formula)) || 0;
    return Math.max(0, r4(total));
}

/** Custo médio dos produtos pelo serviço único de preços (índice aplicado nos indexados): Map(produto → custo). */
async function custos(produtos, opcoes = {}) {
    if (opcoes.custos) return opcoes.custos;
    const precos = require('../../precos');
    const ctxs = produtos.length ? await precos.tabelas.contexto(produtos) : new Map();
    const mapa = new Map();
    for (const p of produtos) {
        const c = ctxs instanceof Map ? ctxs.get(p) : ctxs;
        if (!c || !c.produto) continue;
        mapa.set(p, r2(precos.calculo.aplicarIndice(c.produto.custo, c.indice, !!c.produto.indexado, 'aplicar')));
    }
    return mapa;
}

/**
 * Envia o estoque (e o custo) dos produtos. Devolve Map(produto → { ok, nada?, definitivo?, mensagem, quantidade }).
 * Erro de configuração (sem setor, fórmula vazia) vale para todos: ErroEstoque com configuracao = true.
 */
async function enviar(conf, http, produtos, opcoes = {}) {
    const resultado = new Map();
    const setores = (opcoes.setores || conf.setores || []).map((s) => Number(s.setor || s)).filter((n) => n > 0);
    if (!setores.length) throw new ErroEstoque('A integração não tem setor de estoque: escolha os setores na aba Estoques da tela da integração', { configuracao: true });
    formulaDoCalculo(conf);
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    const mapa = opcoes.ligados || (await ligados(conf.empresaId, lista));
    const linhas = [];
    const comCodigo = lista.filter((p) => mapa.get(p) && partnerIds(conf, p, mapa.get(p)).length);
    lista.filter((p) => !comCodigo.includes(p)).forEach((p) => resultado.set(p, {
        ok: true, nada: true, mensagem: mapa.get(p) ? 'produto sem código da AnyMarket nesta empresa: nada a enviar' : 'produto desmarcado para a AnyMarket nesta empresa: nada a enviar',
    }));
    const custoDe = await custos(comCodigo, opcoes);
    // Estoque por local: local da AnyMarket de cada setor (erro aqui vale para todos os produtos)
    const locais = new Map();
    if (conf.estoquePorLocal && comCodigo.length) {
        const localDoSetor = opcoes.localDoSetor || localDoSetorPadrao(conf, http, opcoes.rodada);
        for (const s of setores) {
            try { locais.set(s, await localDoSetor(s)); } catch (erro) {
                throw new ErroEstoque(`não foi possível criar ou achar o local de estoque do setor ${s} na AnyMarket: ${erro.message}`, { configuracao: !!erro.definitivo });
            }
        }
    }
    for (const produto of comCodigo) {
        let quantidade;
        const porSetor = [];
        try {
            if (locais.size) {
                for (const s of setores) porSetor.push({ setor: s, quantidade: await saldoDoProduto(conf, produto, [s], opcoes) });
                quantidade = r4(porSetor.reduce((t, x) => t + x.quantidade, 0));
            } else {
                quantidade = await saldoDoProduto(conf, produto, setores, opcoes);
            }
        } catch (erro) {
            resultado.set(produto, { ok: false, mensagem: `Erro ao calcular o estoque: ${erro.message}` });
            continue;
        }
        const l = mapa.get(produto);
        const cost = custoDe.has(produto) ? custoDe.get(produto) : undefined;
        for (const partnerId of partnerIds(conf, produto, l)) {
            if (locais.size) {
                for (const x of porSetor) linhas.push({ produto, corpo: { partnerId, quantity: x.quantidade, cost, additionalTime: l.prazo, stockLocalId: locais.get(x.setor) }, quantidade, porSetor });
            } else {
                linhas.push({ produto, corpo: { partnerId, quantity: quantidade, cost, additionalTime: l.prazo }, quantidade });
            }
        }
    }
    // Um SKU recusado faz a AnyMarket recusar o lote inteiro: lote recusado (400/404/422) é reenviado um a um, para só o
    // SKU com problema ficar com o erro
    const lotes = [];
    for (let k = 0; k < linhas.length; k += LOTE) lotes.push(linhas.slice(k, k + LOTE));
    while (lotes.length) {
        const lote = lotes.shift();
        let erroLote = null;
        try {
            await http.chamar('PUT', 'stocks', { corpo: lote.map((x) => x.corpo) });
        } catch (erro) {
            erroLote = erro;
        }
        if (erroLote && lote.length > 1 && [400, 404, 422].includes(erroLote.status)) {
            lotes.unshift(...lote.map((x) => [x]));
            continue;
        }
        for (const x of lote) {
            const anterior = resultado.get(x.produto);
            if (erroLote) {
                const definitivo = [400, 404, 422].includes(erroLote.status);
                resultado.set(x.produto, {
                    ok: false, definitivo, quantidade: x.quantidade,
                    mensagem: `Não enviado: a AnyMarket recusou o estoque (SKU ${x.corpo.partnerId}): ${erroLote.message}${definitivo ? '. Confira o código em Produtos > Mais ações > AnyMarket' : ''}`,
                });
            } else if (!anterior || anterior.ok) {
                const codigos = [...new Set(linhas.filter((y) => y.produto === x.produto).map((y) => y.corpo.partnerId))];
                const detalhe = x.porSetor ? ` por local: ${x.porSetor.map((s) => `setor ${s.setor} = ${s.quantidade}`).join(', ')}` : '';
                resultado.set(x.produto, { ok: true, quantidade: x.quantidade, mensagem: `estoque ${x.quantidade} enviado${detalhe} (SKU ${codigos.join(', ')})` });
            }
        }
    }
    return resultado;
}

/** Local de estoque da AnyMarket do setor pelo catálogo (um por rodada da fila, para conferir cada local uma vez só). */
function localDoSetorPadrao(conf, http, rodada) {
    const r = rodada || {};
    r.catalogos = r.catalogos || new Map();
    if (!r.catalogos.has(conf.empresaId)) r.catalogos.set(conf.empresaId, require('./catalogo').criarCatalogo(conf, http, r.dados || undefined, r.opcoesCatalogo || {}));
    const catalogo = r.catalogos.get(conf.empresaId);
    return (setor) => catalogo.localDoSetor(setor);
}

/**
 * Uma linha de prod_setor por produto para enfileirar ("enviar agora" e estoque ao importar pedidos): a do 1º setor da
 * integração ou, sem ela, qualquer linha do produto.
 */
async function linhasParaFila(conf, produtos) {
    const lista = [...new Set(produtos.map(Number).filter((n) => n > 0))];
    if (!lista.length) return new Map();
    const setores = (conf.setores || []).map(Number).filter((n) => n > 0);
    const r = await consultar(`SELECT PRODUTO AS produto, CODIGO AS linha, ${setores.length ? 'IF(SETOR IN (:setores), 0, 1)' : '1'} AS ordem
          FROM ${B('principal')}.prod_setor WHERE PRODUTO IN (:lista) ORDER BY PRODUTO, ordem, CODIGO`, { lista, setores: setores.length ? setores : [0] });
    const mapa = new Map();
    for (const l of r) if (!mapa.has(Number(l.produto))) mapa.set(Number(l.produto), Number(l.linha));
    return mapa;
}

/** Enfileira o estoque dos produtos (ESTOQUE_PRODUTO, ID_OBJETO = linha de prod_setor), como o desktop. */
async function enfileirarProdutos(conf, produtos) {
    if (!conf.integrarEstoque) return 0;
    const marcados = await ligados(conf.empresaId, produtos);
    const linhas = await linhasParaFila(conf, [...marcados.keys()]);
    if (!linhas.size) return 0;
    const empresa = Number(conf.empresaId);
    const valores = [...linhas.values()].map((ps) => `(${Number(ps)}, 'ESTOQUE_PRODUTO', 'ANYMARKET', NOW(), ${empresa}, 12, '', 0, '')`);
    await db().query(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES ${valores.join(', ')} ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`);
    return linhas.size;
}

module.exports = { enviar, saldoDoProduto, ligados, partnerIds, produtosDasLinhas, linhasParaFila, enfileirarProdutos, formulaDoCalculo, ErroEstoque, LOTE };
