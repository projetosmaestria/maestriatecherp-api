const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Integrações do cadastro de características de grade.
 *
 * ativas(): quais integrações que usam a característica estão ligadas (utils/integracoes_catalogo.js, a mesma leitura
 * da Loja de integrações): Mercos e Xkey Marketplace (XPlug) mostram o "Tipo" da característica; Mercos, Magento e
 * Wapstore enviam as características marcadas para o site. A seção "Integrações" da tela só aparece com alguma delas.
 *
 * pendencias(): como o desktop ao gravar (CadCaracGrade.pas 353-355, uFuncoesIntegracoes.pas
 * InserePendenciaIntegracaoMercos 1753, Magento 2243, Wapstore 2773): só a característica marcada "Site"; uma pendência
 * CARACTERISTICA_GRADE por filial com a integração ativa, na prioridade de cada integração (Mercos 10, Magento 4,
 * Wapstore 3). A chave única da tabela só renova a data de uma pendência que já está na fila (ON DUPLICATE KEY).
 */

const CHAVES = ['mercos', 'plug4market', 'magento1', 'wapstore'];

async function ativas() {
	const mapa = await require('../../utils/integracoes_catalogo').ligadas(null, CHAVES);
	const ligadas = new Set();
	for (const chaves of mapa.values()) chaves.forEach((c) => ligadas.add(c));
	const r = { mercos: ligadas.has('mercos'), xplug: ligadas.has('plug4market'), magento: ligadas.has('magento1'), wapstore: ligadas.has('wapstore') };
	r.ativa = r.mercos || r.xplug || r.magento || r.wapstore;
	r.tipo = r.mercos || r.xplug;
	return r;
}

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

/** Filiais por integração (tabela/coluna que não existe na base é ignorada, como as bases antigas). */
async function filiais(sql, transaction) {
	try {
		return (await consultar(sql, {}, transaction)).map((l) => Number(l.empresa)).filter(Boolean);
	} catch (erro) {
		const codigo = erro && erro.original ? erro.original.code : '';
		if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) return [];
		throw erro;
	}
}

/** Linhas de pendência da característica (sem gravar). `site` = carac_grade.SITE. */
async function linhas(codigo, site, transaction) {
	if (site !== 'S') return [];
	const PRI = bancoEmpresa.banco('principal');
	const regras = [
		{ api: 'MERCOS', prioridade: 10, sql: `SELECT EMPRESA_ID empresa FROM ${PRI}.integracao_mercos WHERE INTEGRACAO_MERCOS = 'ATIVO'` },
		{ api: 'MAGENTO', prioridade: 4, sql: `SELECT FILIAL empresa FROM ${PRI}.empresas WHERE INTEGRACAO_MAGENTO_ATIVA = 'S'` },
		{ api: 'WAPSTORE', prioridade: 3, sql: `SELECT EMPRESA_ID empresa FROM ${PRI}.integracao_wapstore WHERE ATIVO = 'S'` },
	];
	const saida = [];
	for (const r of regras) {
		for (const empresa of [...new Set(await filiais(r.sql, transaction))]) saida.push({ api: r.api, prioridade: r.prioridade, empresa, id: codigo });
	}
	return saida;
}

/** Grava as pendências da característica; devolve quantas entraram (ou foram renovadas) na fila. */
async function pendencias(codigo, site, { transaction } = {}) {
	const lista = await linhas(codigo, site, transaction);
	if (!lista.length) return 0;
	const PRI = bancoEmpresa.banco('principal');
	await publico.query(`INSERT INTO ${PRI}.pendencias_integracao
		(ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
		VALUES ${lista.map(() => "(?, 'CARACTERISTICA_GRADE', ?, NOW(), ?, ?, '', 0, '')").join(', ')}
		ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
	{ replacements: lista.flatMap((l) => [l.id, l.api, l.empresa, l.prioridade]), transaction });
	return lista.length;
}

module.exports = { ativas, linhas, pendencias, CHAVES };
