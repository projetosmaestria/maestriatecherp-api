const { QueryTypes } = require('sequelize');

/*
 * API Distribuidor — vínculo do produto por empresa e envio ao distribuidor (decisão 13).
 *
 * Vínculo (publico.produto_distribuidor, tabela do desktop): uma linha por produto e empresa. ATIVO S = à venda no
 * distribuidor; N = enviado como inativo; sem linha = o produto não é enviado. A web grava só as empresas informadas (o
 * desktop apagava o vínculo de todas).
 *
 * Envio: POST /api/cadastroProdutos { dados: [{ id_produto, nome, ativo, quantidade_estoque, tabelas_preco: [{ id_tabela_preco: 0,
 * valor }] }] }. id_produto = código escolhido em "Código do produto"; valor = "Tabela de preços" da integração pelo serviço
 * único de preços (com a promoção vigente); estoque = soma dos setores escolhidos (o desktop enviava 10 fixo).
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => String(v ?? '').trim();

class ErroProduto extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

const codigoDoProduto = (conf, p) => (conf.sku === 'IDENTIFICACAO_1' ? texto(p.identificacao1) : conf.sku === 'IDENTIFICACAO_2' ? texto(p.identificacao2) : String(p.codigo));

/** Item do envio (puro). */
function corpo(conf, p, { preco, estoque }) {
    return {
        id_produto: codigoDoProduto(conf, p), nome: texto(p.descricao), ativo: p.vinculo === 'S' && p.ativo !== 'N' ? 1 : 0, quantidade_estoque: estoque,
        tabelas_preco: [{ id_tabela_preco: 0, valor: preco }],
    };
}

function conferirConfiguracao(conf) {
    if (!conf.tabelaPrecoProduto) throw new ErroProduto('Escolha a tabela de preços dos produtos na tela da integração', { configuracao: true });
    if (!conf.setoresEstoque.length) throw new ErroProduto('Escolha os setores do estoque enviado na tela da integração', { configuracao: true });
}

/** Envia um produto. Devolve { ok, nada?, mensagem }. opcoes (testes): { estoqueReal, contexto }. */
async function enviar(conf, http, produto, opcoes = {}) {
    const [p] = await consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao, TRIM(p.NUM_ORIGINAL) AS identificacao1, TRIM(p.OUTRO_COD) AS identificacao2, IFNULL(p.ATIVO, 'S') AS ativo,
            MAX(IFNULL(v.ATIVO, 'S')) AS vinculo
          FROM ${B('publico')}.produto_distribuidor v JOIN ${B('publico')}.cad_prod p ON p.CODIGO = v.PRODUTO_ID
         WHERE v.PRODUTO_ID = :produto AND v.EMPRESA_ID = :empresa GROUP BY p.CODIGO`, { produto: Number(produto), empresa: conf.empresaId });
    if (!p) return { ok: true, nada: true, mensagem: 'produto sem vínculo com o distribuidor nesta empresa: nada a enviar' };
    conferirConfiguracao(conf);
    if (!codigoDoProduto(conf, p)) return { ok: false, mensagem: `Não enviado: o produto não tem a ${conf.sku === 'IDENTIFICACAO_1' ? 'identificação 1' : 'identificação 2'}, usada como código no distribuidor` };
    const ctx = await (opcoes.contexto || require('../../precos').tabelas.contexto)(Number(produto));
    const preco = require('../commerceplus/precos').montar(ctx, conf.tabelaPrecoProduto);
    const ativo = p.vinculo === 'S' && p.ativo !== 'N';
    // Produto inativo sem preço ainda precisa sair da venda no distribuidor: vai com o preço zerado
    if (preco.problema && ativo) return { ok: false, mensagem: `Não enviado: ${preco.problema}` };
    const estoque = await require('../commerceplus/estoque').saldoDoProduto(conf, produto, conf.setoresEstoque, opcoes);
    const item = corpo(conf, p, { preco: preco.problema ? 0 : preco.preco, estoque });
    await http.enviarProdutos([item]);
    return { ok: true, mensagem: `produto ${item.id_produto} enviado (${item.ativo ? 'ativo' : 'inativo'}, preço ${item.tabelas_preco[0].valor.toFixed(2).replace('.', ',')}, estoque ${estoque})` };
}

// ------------------------------------------------------------------------------------------------- vínculo

async function produtoDoSax(id, transaction = null) {
    const [r] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(ATIVO, 'S') AS ativo, TRIM(NUM_ORIGINAL) AS identificacao1, TRIM(OUTRO_COD) AS identificacao2
          FROM ${B('publico')}.cad_prod WHERE CODIGO = :id`, { id: Number(id) || 0 }, transaction);
    return r || null;
}

/** Empresas com a integração: [{ empresa, nome, ativo, processado_por, enviar_produtos, sku }]. */
async function empresasDaIntegracao() {
    const linhas = await consultar(`SELECT i.EMPRESA_ID AS empresa, MAX(i.ATIVO = 'S') AS ativo, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web, MAX(i.INTEGRAR_PRODUTO = 'S') AS enviar,
            MAX(i.SKU_PRODUTO) AS sku, COALESCE(NULLIF(TRIM(MAX(e.NOME_FANTASIA)), ''), TRIM(MAX(e.RAZAO_SOCIAL)), CONCAT('Empresa ', i.EMPRESA_ID)) AS nome
          FROM ${B('principal')}.integracao_distribuidor i LEFT JOIN ${B('principal')}.empresas e ON e.FILIAL = i.EMPRESA_ID
         GROUP BY i.EMPRESA_ID ORDER BY i.EMPRESA_ID`);
    return linhas.map((l) => ({
        empresa: Number(l.empresa), nome: l.nome, ativo: Number(l.ativo) === 1, processado_por: Number(l.web) === 1 ? 'WEB' : 'DESKTOP', enviar_produtos: Number(l.enviar) === 1, sku: texto(l.sku).toUpperCase() || 'CODIGO',
    }));
}

/** Situação do vínculo por empresa: Map(empresa → 'S' | 'N' | '' (não enviado)). */
async function vinculos(produto, empresas, transaction = null) {
    const mapa = new Map(empresas.map((e) => [Number(e), '']));
    if (!empresas.length) return mapa;
    const linhas = await consultar(`SELECT EMPRESA_ID AS empresa, MAX(IFNULL(ATIVO, 'S')) AS ativo FROM ${B('publico')}.produto_distribuidor
         WHERE PRODUTO_ID = :id AND EMPRESA_ID IN (:empresas) GROUP BY EMPRESA_ID`, { id: Number(produto), empresas }, transaction);
    linhas.forEach((l) => mapa.set(Number(l.empresa), l.ativo === 'N' ? 'N' : 'S'));
    return mapa;
}

/** Valida o corpo do PUT (puro): { empresas: [{ empresa, situacao }], erros }. */
function validar(dados, permitidas) {
    const lista = Array.isArray(dados && dados.empresas) ? dados.empresas : [];
    if (!lista.length) return { empresas: [], erros: ['Informe as empresas (empresas: [{ empresa_id, situacao }]).'] };
    const erros = [];
    const empresas = [];
    for (const e of lista) {
        const empresa = Number(e && e.empresa_id);
        const situacao = texto(e && e.situacao).toUpperCase();
        if (!permitidas.includes(empresa)) { erros.push(`Empresa ${texto(e && e.empresa_id) || 'não informada'}: sem a integração API Distribuidor ou não liberada para você.`); continue; }
        if (empresas.some((x) => x.empresa === empresa)) { erros.push(`Empresa ${empresa}: repetida na lista.`); continue; }
        if (!['S', 'N', ''].includes(situacao)) { erros.push(`Empresa ${empresa}: situação inválida (S, N ou vazio).`); continue; }
        empresas.push({ empresa, situacao });
    }
    return { empresas, erros };
}

/** Grava as empresas validadas. Vazio apaga o vínculo só daquela empresa. */
async function gravar(produto, empresas, transaction) {
    for (const { empresa, situacao } of empresas) {
        const r = { id: Number(produto), empresa, situacao };
        if (!situacao) { await executar(`DELETE FROM ${B('publico')}.produto_distribuidor WHERE PRODUTO_ID = :id AND EMPRESA_ID = :empresa`, r, transaction); continue; }
        const [existe] = await consultar(`SELECT ID FROM ${B('publico')}.produto_distribuidor WHERE PRODUTO_ID = :id AND EMPRESA_ID = :empresa LIMIT 1 FOR UPDATE`, r, transaction);
        await executar(existe ? `UPDATE ${B('publico')}.produto_distribuidor SET ATIVO = :situacao WHERE PRODUTO_ID = :id AND EMPRESA_ID = :empresa`
            : `INSERT INTO ${B('publico')}.produto_distribuidor (PRODUTO_ID, EMPRESA_ID, ATIVO) VALUES (:id, :empresa, :situacao)`, r, transaction);
    }
}

/** Produtos com vínculo na empresa ("Enviar todos os produtos"). */
async function produtosDaEmpresa(empresaId) {
    return (await consultar(`SELECT DISTINCT v.PRODUTO_ID AS p FROM ${B('publico')}.produto_distribuidor v JOIN ${B('publico')}.cad_prod c ON c.CODIGO = v.PRODUTO_ID WHERE v.EMPRESA_ID = :empresa`,
        { empresa: Number(empresaId) })).map((l) => Number(l.p));
}

module.exports = { enviar, corpo, codigoDoProduto, conferirConfiguracao, ErroProduto, produtoDoSax, empresasDaIntegracao, vinculos, validar, gravar, produtosDaEmpresa };
