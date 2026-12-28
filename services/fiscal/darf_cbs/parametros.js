const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Parâmetros de tipo 'cadastro' (Empresas > Parâmetros da empresa): um código de um cadastro escolhido numa lista vinda
 * da API. Usados pelo título a pagar do DARF da CBS (assunto "Contábil: DARF da CBS"):
 *   fornecedor_receita  fornecedores com a raiz de CNPJ da Receita Federal (00.394.460), ativos
 *   plano_financeiro    contas do plano financeiro que recebem lançamento (TIPO 'O'), ativas
 *   centro_custo        centros de custo ativos
 *   forma_pagamento     tipos de recebimento/pagamento ativos (tip_rece) da empresa ou de todas (também no "Shopping")
 * E pelos Parâmetros do sistema (assunto "Shopping"):
 *   servico             serviços ativos (cad_serv)
 *   caracteristica      características dos produtos (também nos assuntos "Vendas" e "Expedição")
 *   cliente             cliente do cadastro: a lista é grande demais, então a API manda só o gravado e a tela escolhe
 *                       pela busca de clientes; ao gravar, o código precisa existir e estar ativo
 * E pelo encerramento contábil (assunto "Contábil: encerramento"), também escolhidos pela busca da tela:
 *   conta_contabil      conta do plano contábil, analítica e ativa (`patrimonial: true` recusa conta de resultado)
 *   historico_contabil  histórico contábil
 * E pelas guias de impostos (assunto "Contábil: guias e impostos"), também pela busca da tela: fornecedor,
 * plano_financeiro_busca e centro_custo_busca
 * A lista leva "Em branco" (0) e o código gravado, mesmo que não sirva mais, para a tela mostrar o valor atual.
 */

const RAIZ_RECEITA = '00394460';
const PUB = bancoEmpresa.banco('publico');
const PRI = bancoEmpresa.banco('principal');
const FIN = bancoEmpresa.banco('financeiro');

const BRANCO = {
	fornecedor_receita: 'Em branco (o DARF não cria título no contas a pagar)',
	plano_financeiro: 'Em branco', centro_custo: 'Em branco', forma_pagamento: 'Em branco',
};

/** Cliente pelo código ({ codigo, nome, ativo }), ou null. */
async function cliente(codigo) {
	if (!(Number(codigo) > 0)) return null;
	const [c] = await b.consultar(`SELECT CODIGO c, TRIM(IF(NOME REGEXP '[0-9A-Za-z]', NOME, APELIDO)) n, IFNULL(ATIVO, 'S') a FROM ${PUB}.cad_clie WHERE CODIGO = :codigo`, { codigo: Number(codigo) });
	return c ? { codigo: Number(c.c), nome: c.n, ativo: c.a !== 'N' } : null;
}

/** Conta do plano contábil pelo código reduzido, ou null. `erro`: por que ela não serve para receber lançamento. */
async function contaContabil(codigo, def = {}) {
	if (!(Number(codigo) > 0)) return null;
	const [c] = await b.consultar(`SELECT CODIGO c, TRIM(COD_CONTABIL) k, TRIM(NOME) n, ANA_SIN s, TIPO_CONTA t, ATIVA a FROM ${PRI}.plano_contabil WHERE CODIGO = :codigo`, { codigo: Number(codigo) });
	if (!c) return null;
	let erro = '';
	if (c.s === 'S') erro = 'é sintética (escolha uma analítica)';
	else if (c.a === 'N') erro = 'está inativa';
	else if (def.patrimonial && c.t === 'R') erro = 'é de resultado (escolha uma do patrimônio líquido)';
	return { codigo: Number(c.c), nome: `${c.k} ${c.n}`, erro };
}

/** Histórico contábil pelo código, ou null. */
async function historicoContabil(codigo) {
	if (!(Number(codigo) > 0)) return null;
	const [h] = await b.consultar(`SELECT ID_HISTORICO c, TRIM(DESCRICAO) n FROM ${PRI}.contabil_historico WHERE ID_HISTORICO = :codigo`, { codigo: Number(codigo) });
	return h ? { codigo: Number(h.c), nome: `${h.c} - ${h.n}`, erro: '' } : null;
}

/** Registro pelo código, na forma do POR_BUSCA, ou null. */
async function porCodigo(codigo, sql) {
	if (!(Number(codigo) > 0)) return null;
	const [r] = await b.consultar(sql, { codigo: Number(codigo) });
	return r ? { codigo: Number(r.c), nome: `${r.c} - ${r.n}${r.e ? ` (${r.e})` : ''}`, erro: r.e } : null;
}

// Cadastros grandes: a API manda só o gravado e a tela escolhe pela busca
const POR_BUSCA = {
	cliente: {
		artigo: 'o cliente',
		ler: async (codigo) => {
			const c = await cliente(codigo);
			return c && { codigo: c.codigo, nome: `${c.codigo} - ${c.nome}${c.ativo ? '' : ' (inativo)'}`, erro: c.ativo ? '' : 'está inativo' };
		},
	},
	conta_contabil: { artigo: 'a conta', ler: contaContabil },
	historico_contabil: { artigo: 'o histórico', ler: historicoContabil },
	// Guias e impostos: são três por tipo de guia, então as listas inteiras não vão para a tela
	fornecedor: { artigo: 'o fornecedor', ler: (codigo) => porCodigo(codigo, `SELECT CODIGO c, TRIM(IF(NOME_FANTASIA REGEXP '[0-9A-Za-z]', NOME_FANTASIA, RAZAO_SOCIAL)) n, IF(IFNULL(ATIVO, 'S') = 'N', 'está inativo', '') e FROM ${PUB}.cad_forn WHERE CODIGO = :codigo`) },
	plano_financeiro_busca: { artigo: 'o plano', ler: (codigo) => porCodigo(codigo, `SELECT CODIGO c, TRIM(NOME) n, IF(IFNULL(ATIVO, 'S') = 'N', 'está inativo', IF(TIPO = 'O', '', 'não recebe lançamento')) e FROM ${PRI}.plano_financeiro WHERE CODIGO = :codigo`) },
	centro_custo_busca: { artigo: 'o centro de custo', ler: (codigo) => porCodigo(codigo, `SELECT CODIGO c, TRIM(NOME) n, IF(IFNULL(ATIVO, 'S') = 'N', 'está inativo', '') e FROM ${PRI}.centro_custo WHERE CODIGO = :codigo`) },
};

async function lista(cadastro, filial) {
	if (cadastro === 'fornecedor_receita') {
		const l = await b.consultar(`SELECT CODIGO c, TRIM(IF(NOME_FANTASIA REGEXP '[0-9A-Za-z]', NOME_FANTASIA, RAZAO_SOCIAL)) n, CNPJ d FROM ${PUB}.cad_forn
			WHERE REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', '') LIKE '${RAIZ_RECEITA}%' AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 50`).catch(() => []);
		return l.map((x) => ({ codigo: Number(x.c), nome: `${x.n} (${String(x.d || '').trim()})` }));
	}
	if (cadastro === 'plano_financeiro') {
		const l = await b.consultar(`SELECT CODIGO c, TRIM(NOME) n FROM ${PRI}.plano_financeiro WHERE TIPO = 'O' AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY NOME LIMIT 2000`).catch(() => []);
		return l.map((x) => ({ codigo: Number(x.c), nome: x.n }));
	}
	if (cadastro === 'centro_custo') {
		const l = await b.consultar(`SELECT CODIGO c, TRIM(NOME) n FROM ${PRI}.centro_custo WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY NOME LIMIT 2000`).catch(() => []);
		return l.map((x) => ({ codigo: Number(x.c), nome: x.n }));
	}
	if (cadastro === 'forma_pagamento') {
		const l = await b.consultar(`SELECT CODIGO c, TRIM(NOME) n FROM ${FIN}.tip_rece WHERE IFNULL(ATIVO, 'S') <> 'N' AND (IFNULL(FILIAL, 0) = 0 OR FILIAL = :filial) ORDER BY NOME LIMIT 2000`,
			{ filial: Number(filial) || 0 }).catch(() => []);
		return l.map((x) => ({ codigo: Number(x.c), nome: x.n }));
	}
	if (cadastro === 'servico') {
		const l = await b.consultar(`SELECT CODIGO c, TRIM(APLICACAO) n FROM ${PUB}.cad_serv WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY APLICACAO LIMIT 5000`).catch(() => []);
		return l.map((x) => ({ codigo: Number(x.c), nome: x.n }));
	}
	if (cadastro === 'caracteristica') {
		const l = await b.consultar(`SELECT CODIGO c, TRIM(DESCRICAO) n, TRIM(UNIDADE) u FROM ${PUB}.caracteristicas ORDER BY DESCRICAO LIMIT 5000`).catch(() => []);
		return l.map((x) => ({ codigo: Number(x.c), nome: x.u ? `${x.n} (${x.u})` : x.n }));
	}
	return [];
}

/** Acrescenta `opcoes` aos parâmetros de tipo 'cadastro' dos assuntos: nível 'empresa' (tela Parâmetros da empresa) ou 'sistema'. */
async function comOpcoes(assuntos, filial, valores, nivel = 'empresa') {
	const cache = {};
	const saida = [];
	for (const a of assuntos) {
		const itens = [];
		for (const c of a[nivel] || []) {
			if (c.tipo !== 'cadastro') { itens.push(c); continue; }
			if (POR_BUSCA[c.cadastro]) {
				const codigo = Number(valores && valores[c.chave]) || 0;
				const gravado = await POR_BUSCA[c.cadastro].ler(codigo, c).catch(() => null);
				const nome = gravado ? gravado.nome : `${codigo} - não está mais no cadastro (escolha outro)`;
				itens.push({ ...c, opcoes: { 0: 'Em branco', ...(codigo ? { [codigo]: nome } : {}) } });
				continue;
			}
			if (!cache[c.cadastro]) cache[c.cadastro] = await lista(c.cadastro, filial);
			const opcoes = { 0: BRANCO[c.cadastro] || 'Em branco', ...Object.fromEntries(cache[c.cadastro].map((x) => [x.codigo, `${x.codigo} - ${x.nome}`])) };
			const atual = Number(valores && valores[c.chave]) || 0;
			if (atual && !opcoes[atual]) opcoes[atual] = `${atual} - não está mais na lista (escolha outro)`;
			itens.push({ ...c, opcoes });
		}
		saida.push({ ...a, [nivel]: itens });
	}
	return saida;
}

/** Problemas dos valores de tipo 'cadastro' gravados (o código precisa estar na lista). */
async function conferir(cat, valores, filial, antes = {}) {
	const problemas = [];
	for (const [chave, v] of Object.entries(valores)) {
		const def = cat[chave];
		if (!def || def.tipo !== 'cadastro' || !v || Number(v) === Number(antes[chave])) continue;
		const busca = POR_BUSCA[def.cadastro];
		if (busca) {
			const c = await busca.ler(v, def);
			if (!c || c.erro) problemas.push(`${def.rotulo}: ${busca.artigo} ${v} ${c ? c.erro : 'não existe'}`);
			continue;
		}
		if (!(await lista(def.cadastro, filial)).some((x) => x.codigo === Number(v))) problemas.push(`${def.rotulo}: escolha um item da lista (o código ${v} não serve)`);
	}
	return problemas;
}

module.exports = { lista, comOpcoes, conferir, RAIZ_RECEITA };
