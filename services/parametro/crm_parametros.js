const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Parâmetros do CRM por empresa (tela "Parâmetros CRM" do SAX desktop, TFRM_cadastroParametroCRM): tabela
 * principal.crm_parametros, uma linha por empresa (EMPRESA_ID = FILIAL). No SAX Web ficam no assunto "CRM" de
 * Empresas > Parâmetros da empresa > Regras das telas (catálogo em utils/parametros_catalogo.js, itens com
 * `tabela: 'crm_parametros'`, `coluna` e `tipo: 'crm_vinculo'` com a `fonte` da lista).
 *
 * Cada parâmetro é o código de um cadastro do CRM. O desktop grava 0 para "sem vínculo" (as chaves estrangeiras da
 * tabela não valem para o 0); aqui 0 e NULL são lidos como "em branco" e "em branco" é gravado como NULL.
 *
 *   status_oportunidade  principal.status_oportunidade_crm (ID, NOME_EXTERNO)
 *   estrategia           principal.crm_estrategia da empresa (ID_ESTRATEGIA, DESCRICAO, SITUACAO 'True'/'False')
 *   evento               principal.crm_eventos (id, descricao, ativo)
 *   fase                 publico.cad_status marcado como fase do CRM (MOSTRAR_FASE = 'True')
 *   situacao_lead        publico.cad_status marcado como situação do lead (mostrar_lead = 'True')
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const TABELA = 'crm_parametros';
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const ehCrm = (d) => d && d.tabela === TABELA;
const chavesCrm = (cat) => Object.keys(cat).filter((k) => ehCrm(cat[k]));

const verdadeiro = (coluna) => `UPPER(COALESCE(${coluna}, 'False')) = 'TRUE'`;

/*
 * Listas de cada fonte: { codigo, texto, ativo }. `filial` limita as estratégias às da empresa, como o desktop faz
 * ao usar a estratégia padrão.
 */
const FONTES = {
	// O status de oportunidade não tem inativo: todos valem (o encerrado é o esperado em "ao encerrar a estratégia")
	status_oportunidade: () => `SELECT ID codigo, CONCAT(TRIM(NOME_EXTERNO), IF(SITUACAO_INTERNA = 1, ' (encerra a oportunidade)', '')) texto, 'S' ativo FROM ${PRI}.status_oportunidade_crm`,
	estrategia: () => `SELECT ID_ESTRATEGIA codigo, TRIM(DESCRICAO) texto, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo
		FROM ${PRI}.crm_estrategia WHERE LIG_ID_EMPRESA = :filial`,
	evento: () => `SELECT id codigo, TRIM(descricao) texto, IF(COALESCE(ativo, 1) = 0, 'N', 'S') ativo FROM ${PRI}.crm_eventos`,
	fase: () => `SELECT CODIGO codigo, TRIM(DESCRICAO) texto, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo
		FROM ${PUB}.cad_status WHERE ${verdadeiro('MOSTRAR_FASE')}`,
	situacao_lead: () => `SELECT CODIGO codigo, TRIM(DESCRICAO) texto, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo
		FROM ${PUB}.cad_status WHERE ${verdadeiro('mostrar_lead')}`,
};
// Palavra usada quando o item não está ativo
const INATIVO = {};

async function listaDa(fonte, filial) {
	if (!FONTES[fonte]) throw new Error(`Fonte de parâmetro do CRM desconhecida: ${fonte}`);
	return consultar(`${FONTES[fonte]()} ORDER BY 3 DESC, 2`, { filial: Number(filial) || 0 }).catch(() => []);
}

/** A tabela existe nesta base? (bases sem o CRM não têm crm_parametros) */
async function existe() {
	return (await consultar(`SHOW TABLES FROM ${PRI} LIKE '${TABELA}'`)).length > 0;
}

/** Colunas da tabela nesta base (em maiúsculas): coluna nova de script ainda não aplicado fica de fora. */
async function colunasDaTabela() {
	return new Set((await consultar(`SHOW COLUMNS FROM ${PRI}.${TABELA}`).catch(() => [])).map((c) => String(c.Field).toUpperCase()));
}

/** Função filial -> { chave: código } dos parâmetros do CRM das empresas informadas (0 = em branco). */
async function ler(cat, filiais) {
	let chaves = chavesCrm(cat);
	const mapa = new Map();
	const lista = (Array.isArray(filiais) ? filiais : [filiais]).map(Number).filter((f) => Number.isInteger(f) && f > 0);
	if (chaves.length && lista.length && (await existe())) {
		const existentes = await colunasDaTabela();
		const lidas = chaves.filter((k) => existentes.has(String(cat[k].coluna).toUpperCase()));
		chaves = lidas.length ? lidas : chaves;
		const colunas = chaves.map((k) => `${cat[k].coluna} \`${k}\``).join(', ');
		// Mais de uma linha da mesma empresa (o desktop não impede): vale a primeira, como o desktop lê
		const linhas = await consultar(`SELECT EMPRESA_ID empresa_id, ${colunas} FROM ${PRI}.${TABELA} WHERE EMPRESA_ID IN (:filiais) ORDER BY ID`, { filiais: lista });
		for (const l of linhas) if (!mapa.has(Number(l.empresa_id))) mapa.set(Number(l.empresa_id), l);
	}
	return (filial) => Object.fromEntries(chavesCrm(cat).map((k) => {
		const l = mapa.get(Number(filial));
		return [k, l ? Number(l[k]) || 0 : 0];
	}));
}

/**
 * `opcoes` dos parâmetros do CRM para a tela (0 = em branco, ativos primeiro e o gravado mesmo inativo ou excluído,
 * para a tela mostrar o valor atual).
 */
async function comOpcoes(assuntos, filial, valores) {
	const tem = assuntos.some((a) => (a.empresa || []).some((c) => c.tipo === 'crm_vinculo'));
	if (!tem) return assuntos;
	const cache = new Map();
	const saida = [];
	for (const a of assuntos) {
		const empresa = [];
		for (const c of a.empresa || []) {
			if (c.tipo !== 'crm_vinculo') { empresa.push(c); continue; }
			if (!cache.has(c.fonte)) cache.set(c.fonte, await listaDa(c.fonte, filial));
			const atual = Number(valores && valores[c.chave]) || 0;
			const opcoes = { 0: c.vazio || 'Em branco' };
			for (const item of cache.get(c.fonte)) {
				if (item.ativo === 'S' || Number(item.codigo) === atual) {
					opcoes[item.codigo] = `${item.codigo} - ${item.texto}${item.ativo === 'S' ? '' : ` (${INATIVO[c.fonte] || 'inativo'})`}`;
				}
			}
			if (atual && !opcoes[atual]) opcoes[atual] = `${atual} - não existe mais (escolha outro)`;
			empresa.push({ ...c, opcoes });
		}
		saida.push({ ...a, empresa });
	}
	return saida;
}

/**
 * Confere os códigos escolhidos: existem na fonte e, quando mudaram, estão ativos (a estratégia precisa ser da
 * empresa). Devolve a lista de problemas.
 */
async function problemas(cat, valores, filial, atuais = {}) {
	const lista = [];
	for (const [chave, v] of Object.entries(valores)) {
		if (!ehCrm(cat[chave]) || !v) continue;
		const itens = await listaDa(cat[chave].fonte, filial);
		const item = itens.find((i) => Number(i.codigo) === Number(v));
		if (!item) lista.push(`${cat[chave].rotulo}: o código ${v} não existe${cat[chave].fonte === 'estrategia' ? ' nesta empresa' : ''}`);
		else if (item.ativo !== 'S' && Number(atuais[chave]) !== Number(v)) {
			lista.push(`${cat[chave].rotulo}: "${item.texto}" está ${INATIVO[cat[chave].fonte] || 'inativo'}`);
		}
	}
	return lista;
}

/** Grava os parâmetros do CRM da empresa (atualiza a linha da empresa ou cria uma). */
async function gravar(cat, valores, filial) {
	const existentes = await colunasDaTabela();
	const chaves = Object.keys(valores).filter((k) => ehCrm(cat[k]) && (!existentes.size || existentes.has(String(cat[k].coluna).toUpperCase())));
	if (!chaves.length) return;
	const repl = { filial, ...Object.fromEntries(chaves.map((k) => [k, Number(valores[k]) || null])) };
	const [linha] = await consultar(`SELECT ID id FROM ${PRI}.${TABELA} WHERE EMPRESA_ID = :filial ORDER BY ID LIMIT 1`, { filial });
	if (linha) {
		await principal.query(`UPDATE ${PRI}.${TABELA} SET ${chaves.map((k) => `${cat[k].coluna} = :${k}`).join(', ')} WHERE ID = :id`, { replacements: { ...repl, id: linha.id } });
	} else {
		await principal.query(`INSERT INTO ${PRI}.${TABELA} (EMPRESA_ID, ${chaves.map((k) => cat[k].coluna).join(', ')}) VALUES (:filial, ${chaves.map((k) => `:${k}`).join(', ')})`, { replacements: repl });
	}
}

/** Texto do parâmetro para o log ("Em branco" ou o código). */
const legivel = (v) => (Number(v) > 0 ? String(Number(v)) : 'Em branco');

module.exports = { TABELA, ehCrm, chavesCrm, existe, ler, comOpcoes, problemas, gravar, legivel, listaDa };
