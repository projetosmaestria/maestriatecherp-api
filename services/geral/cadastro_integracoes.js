const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Integrações dos cadastros auxiliares de produtos (marcas, grupos, subgrupos e categorias).
 *
 * ativas(): integrações ligadas que mudam a tela (utils/integracoes_catalogo.js, a mesma leitura da Loja de
 * integrações): o código externo do Xkey Marketplace (Plug4Market) no grupo e no subgrupo, os códigos da Wapstore e da
 * VTEX na marca e a unidade do XKEY PDV (POSControle) na unidade de medida só aparecem com a integração ligada.
 *
 * pendencias(objeto, registro): como o desktop ao gravar, uma pendência por empresa com a integração ativa, na
 * prioridade de cada integração (uFuncoesIntegracoes.pas). Telas e linhas do desktop:
 *   MARCA_PRODUTO      CADPRODMARCAS.pas 153-159: MKX, VirtueMart, Magento, Magento 2, Wapstore, AnyMarket, Tray Corp
 *   GRUPO_PRODUTO      CadProdGrupos.pas 197-208: MKX, Mercos, VirtueMart, Magento, Wapstore, Integra Commerce,
 *                      AnyMarket, Tray Corp, Tray, XKEY PDV (POSControle); e Magento 2 (o desktop tem o envio mas não
 *                      enfileirava — levantamento do Magento 2, defeito 6; a web envia a categoria pela fila, etapa 6)
 *   SUBGRUPO_PRODUTO   CADSUBGRUPOSPROD.pas 131-139 (pelo ID do subgrupo): as do grupo sem o XKEY PDV (com o Magento 2)
 *   CATEGORIA_PRODUTO  CadCategoria.pas 92-93: AnyMarket
 * Regras de cada integração (uFuncoesIntegracoes.pas): só o registro marcado "Site" (NO_SITE = 'S'); Wapstore, Tray e
 * Tray Corp só enquanto o registro ainda não tem o código delas (WAPSTORE_ID/TRAY_ID/TRAYCORP_ID); Integra Commerce
 * só se ainda não foi integrado; Tray e Tray Corp gravam o código do registro em VALOR. VirtueMart vale para a
 * empresa do login (no desktop, a empresa escolhida ao entrar).
 *
 * pendenciasExclusao(objeto, registro): ProdGrupos.pas 205-210 e SUBGRUPOSPROD.pas 183-186: ao excluir um grupo ou
 * subgrupo que já tem código na Mercos (MERCOS_ID), a Mercos recebe a pendência com esse código em VALOR.
 *
 * A pendência repetida só renova a data (chave única da tabela, ON DUPLICATE KEY), como o desktop. Falha ao gravar a
 * pendência nunca desfaz a gravação do cadastro: fica no log da API (o desktop também só registra no log).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

const site = (r) => String(r.NO_SITE || r.no_site || '').toUpperCase() === 'S';
const semCodigo = (campo) => (r) => !(Number(r[campo] || r[campo.toLowerCase()]) > 0);
const naoIntegrado = (r) => String(r.INTEGRADO_INTEGRACOMMERCE || r.integrado_integracommerce || '').toUpperCase() !== 'S';

// Empresas com cada integração ativa (tabela/coluna ausente na base = integração que a base não tem)
const EMPRESAS = {
	MKX: () => `SELECT FILIAL empresa FROM ${P()}_principal.empresas WHERE INTEGRACAO_MKX = 'ATIVO'`,
	MERCOS: () => `SELECT EMPRESA_ID empresa FROM ${P()}_principal.integracao_mercos WHERE INTEGRACAO_MERCOS = 'ATIVO'`,
	VIRTUEMART: () => `SELECT FILIAL empresa FROM ${P()}_principal.empresas WHERE INTEGRACAO_VIRTUEMART_ATIVA = 'S' AND FILIAL = :filialLogin`,
	MAGENTO: () => `SELECT FILIAL empresa FROM ${P()}_principal.empresas WHERE INTEGRACAO_MAGENTO_ATIVA = 'S'`,
	MAGENTO2: () => `SELECT EMPRESA_ID empresa FROM ${P()}_principal.integracao_magento2 WHERE ATIVO = 'S'`,
	WAPSTORE: () => `SELECT EMPRESA_ID empresa FROM ${P()}_principal.integracao_wapstore WHERE ATIVO = 'S'`,
	INTEGRA_COMMERCE: () => `SELECT EMPRESA_ID empresa FROM ${P()}_principal.integracao_integracommerce WHERE ATIVO = 'S'`,
	ANYMARKET: () => `SELECT EMPRESA_ID empresa FROM ${P()}_principal.integracao_anymarket WHERE ATIVO = 'S'`,
	TRAYCORP: () => `SELECT EMPRESA_ID empresa FROM ${P()}_principal.integracao_traycorp WHERE ATIVO = 'S'`,
	TRAY: () => `SELECT EMPRESA_ID empresa FROM ${P()}_principal.integracao_tray WHERE ATIVO = 'S'`,
	POSCONTROLE: () => `SELECT EMPRESA_ID empresa FROM ${P()}_principal.integracao_poscontrole WHERE ATIVO = 'S'`,
};

const codigoDoRegistro = (r) => String(r.ID_OBJETO);

/*
 * Por objeto: [api, prioridade, condição, valor]. A prioridade é a posição do objeto na lista de cada integração
 * (AnsiIndexStr + 1) no desktop.
 */
const REGRAS = {
	MARCA_PRODUTO: [
		['MKX', 1, site],
		['VIRTUEMART', 4, site],
		['MAGENTO', 1, site],
		['MAGENTO2', 1, site],
		['WAPSTORE', 4, (r) => site(r) && semCodigo('WAPSTORE_ID')(r)],
		['ANYMARKET', 5, site],
		['TRAYCORP', 4, (r) => site(r) && semCodigo('TRAYCORP_ID')(r), codigoDoRegistro],
	],
	GRUPO_PRODUTO: [
		['MKX', 2, site],
		['MERCOS', 11, site],
		['VIRTUEMART', 2, site],
		['MAGENTO', 2, site],
		['MAGENTO2', 2, site],
		['WAPSTORE', 1, (r) => site(r) && semCodigo('WAPSTORE_ID')(r)],
		['INTEGRA_COMMERCE', 1, (r) => site(r) && naoIntegrado(r)],
		['ANYMARKET', 7, site],
		['TRAYCORP', 1, (r) => site(r) && semCodigo('TRAYCORP_ID')(r), codigoDoRegistro],
		['TRAY', 1, (r) => site(r) && semCodigo('TRAY_ID')(r), codigoDoRegistro],
		['POSCONTROLE', 7, site],
	],
	SUBGRUPO_PRODUTO: [
		['MKX', 3, site],
		['MERCOS', 12, site],
		['VIRTUEMART', 3, site],
		['MAGENTO', 3, site],
		['MAGENTO2', 3, site],
		['WAPSTORE', 2, (r) => site(r) && semCodigo('WAPSTORE_ID')(r)],
		['INTEGRA_COMMERCE', 2, (r) => site(r) && naoIntegrado(r)],
		['ANYMARKET', 8, site],
		['TRAYCORP', 2, (r) => site(r) && semCodigo('TRAYCORP_ID')(r), codigoDoRegistro],
		['TRAY', 2, (r) => site(r) && semCodigo('TRAY_ID')(r), codigoDoRegistro],
	],
	CATEGORIA_PRODUTO: [
		['ANYMARKET', 6, site],
	],
};

// Exclusão: só a Mercos, e só do registro que já tem código lá (o código vai em VALOR)
const REGRAS_EXCLUSAO = { GRUPO_PRODUTO: 11, SUBGRUPO_PRODUTO: 12 };

/** Empresas com a integração ativa (vazio quando a base não tem a tabela/coluna). */
async function empresasDa(api, transaction) {
	const replacements = {};
	if (api === 'VIRTUEMART') {
		const login = await require('../../utils/parametros_cliente').empresaDoLogin().catch(() => null);
		if (!login) return [];
		replacements.filialLogin = Number(login.filial) || 0;
	}
	try {
		return [...new Set((await consultar(EMPRESAS[api](), replacements, transaction)).map((l) => Number(l.empresa)).filter(Boolean))];
	} catch (erro) {
		const codigo = erro && erro.original ? erro.original.code : '';
		if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) return [];
		throw erro;
	}
}

/**
 * Linhas de pendência (sem gravar). `registro` traz ID_OBJETO (código da marca/grupo/categoria ou ID do subgrupo),
 * NO_SITE e os códigos das integrações lidos do banco depois de gravar.
 */
async function linhas(objeto, registro, transaction) {
	const saida = [];
	for (const [api, prioridade, condicao, valor] of REGRAS[objeto] || []) {
		if (!condicao(registro)) continue;
		for (const empresa of await empresasDa(api, transaction)) {
			saida.push({ objeto, api, prioridade, empresa, id: Number(registro.ID_OBJETO), valor: valor ? valor(registro) : '' });
		}
	}
	return saida;
}

async function gravar(lista, transaction) {
	if (!lista.length) return 0;
	await publico.query(`INSERT INTO ${P()}_principal.pendencias_integracao
		(ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
		VALUES ${lista.map(() => "(?, ?, ?, NOW(), ?, ?, ?, 0, '')").join(', ')}
		ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
	{ replacements: lista.flatMap((l) => [l.id, l.objeto, l.api, l.empresa, l.prioridade, String(l.valor || '').slice(0, 20)]), transaction });
	return lista.length;
}

/** Grava as pendências do registro gravado; devolve quantas entraram na fila (0 em caso de falha, que vai ao log). */
async function pendencias(objeto, registro, { transaction } = {}) {
	try {
		return await gravar(await linhas(objeto, registro, transaction), transaction);
	} catch (erro) {
		console.error(`Pendências de integração (${objeto} ${registro && registro.ID_OBJETO}): não gravadas`, erro && erro.message);
		return 0;
	}
}

/** Pendências da exclusão (Mercos, quando o registro tinha MERCOS_ID). */
async function pendenciasExclusao(objeto, registro, { transaction } = {}) {
	try {
		const prioridade = REGRAS_EXCLUSAO[objeto];
		const mercos = Number(registro && (registro.MERCOS_ID || registro.mercos_id)) || 0;
		if (!prioridade || !mercos) return 0;
		const lista = (await empresasDa('MERCOS', transaction)).map((empresa) => ({ objeto, api: 'MERCOS', prioridade, empresa, id: Number(registro.ID_OBJETO), valor: String(mercos) }));
		return await gravar(lista, transaction);
	} catch (erro) {
		console.error(`Pendências de integração da exclusão (${objeto} ${registro && registro.ID_OBJETO}): não gravadas`, erro && erro.message);
		return 0;
	}
}

/*
 * Integrações ligadas que mostram campos nas telas: Xkey Marketplace (código externo do grupo e do subgrupo),
 * Wapstore e VTEX (códigos da marca) e XKEY PDV (unidade do PDV na unidade de medida).
 */
const CHAVES_TELA = ['plug4market', 'wapstore', 'vtex', 'poscontrole'];
async function ativas() {
	try {
		const mapa = await require('../../utils/integracoes_catalogo').ligadas(null, CHAVES_TELA);
		const ligadas = new Set();
		for (const chaves of mapa.values()) chaves.forEach((c) => ligadas.add(c));
		return Object.fromEntries(CHAVES_TELA.map((c) => [c, ligadas.has(c)]));
	} catch (erro) {
		console.error('Integrações ativas dos cadastros de produtos: falha na leitura', erro && erro.message);
		return Object.fromEntries(CHAVES_TELA.map((c) => [c, false]));
	}
}

module.exports = { ativas, linhas, pendencias, pendenciasExclusao, REGRAS, REGRAS_EXCLUSAO, EMPRESAS };
