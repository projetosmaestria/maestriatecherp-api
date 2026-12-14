const banco = require('../banco');
const { num } = require('../numero');

/*
 * Regra da contribuição previdenciária sobre a receita bruta (tabela `regras_contribprev`), como a RegraContribPrev
 * do desktop (uFuncoesRegrasImpostos.pas:902; levantamento 01_regras.md, seção 6). No desktop a função não é chamada
 * por nenhuma tela (só existe o cadastro); aqui fica disponível para o cálculo.
 *
 * Diferenças do desktop (erros corrigidos):
 * - Alíquota lida da coluna real ALIQ_CONT (o desktop lia ALIQUOTA e dava erro sempre que achava regra vigente).
 * - Vigência no SQL, antes da escolha: DATA_INICIO <= emissão e DATA_TERMINO >= emissão, com término vazio
 *   (nulo ou 0000-00-00) = sem fim. No desktop a vigência era conferida só na regra escolhida (uma regra vencida mais
 *   prioritária escondia a vigente) e término vazio nunca era vigente.
 * - Prioridade do CNAE (específica antes de geral) usada na ordem, depois das prioridades do produto/serviço; o
 *   desktop calculava PRIOR_CNAE e não usava.
 * - Padronizado: mesmo filtro de CNAE dos demais itens e sem parâmetros que o SQL não usa (o desktop atribuía GRUP e
 *   CNAE a um SQL que não os tinha).
 * - Ordem só pela prioridade da família do item (como na regra de PIS/COFINS) e desempate pelo código da regra.
 *
 * "N" nos campos de aplicação = a regra não vale naquela dimensão (decisão 12, como o desktop).
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();
const brOuEx = (uf) => (texto(uf) === 'EX' ? 'EX' : 'BR');

function semRegra() {
	return { regraId: 0, aliquota: 0 };
}

const PRIOR_PROD = { E: 1, C: 2, G: 3 };
const SUBPRIOR_PROD = { P: 1, C: 2, G: 3 };
const PRIOR_SERV = { E: 1, G: 2 };
const SUBPRIOR_SERV = { S: 1 };
const PRIOR_CNAE = { E: 1, C: 2 };
const prior = (tabela, v, outro) => tabela[texto(v)] || outro;
const especifico = (v) => (texto(v) === '*' || texto(v) === '' ? 1 : 0);
const maiorPrimeiro = (v) => -(Number(v) || 0);

/** Escolhe a regra entre as candidatas (já vigentes). Pura. */
function escolher(linhas, familia) {
	if (!linhas || !linhas.length) return null;
	const chaves = [
		...(familia === 'S'
			? [(l) => prior(PRIOR_SERV, l.APLIC_SERV, 3), (l) => prior(SUBPRIOR_SERV, l.SUBAPLIC_SERV, 2)]
			: [(l) => prior(PRIOR_PROD, l.APLIC_PROD, 4), (l) => prior(SUBPRIOR_PROD, l.SUBAPLIC_PROD, 4)]),
		(l) => prior(PRIOR_CNAE, l.APLIC_CNAE, 3),
		(l) => especifico(l.TIPO_TRANS), (l) => especifico(l.ORIGEM), (l) => especifico(l.REGIME_EMIT),
		(l) => especifico(l.ATIV_EMIT), (l) => especifico(l.DESTINO), (l) => especifico(l.PESSOA_DEST),
		(l) => especifico(l.CONSUM_FINAL), (l) => especifico(l.ATIV_DEST),
		(l) => maiorPrimeiro(l.GRUPO), (l) => maiorPrimeiro(l.SUBGRUPO), (l) => maiorPrimeiro(l.MARCA),
		(l) => maiorPrimeiro(l.CLASS_FISCAL), (l) => maiorPrimeiro(l.FORNECEDOR),
		(l) => Number(l.CODIGO) || 0,
	];
	return [...linhas].sort((a, b) => {
		for (const chave of chaves) {
			const d = chave(a) - chave(b);
			if (d !== 0) return d;
		}
		return 0;
	})[0];
}

function resultado(linha) {
	if (!linha) return semRegra();
	return { regraId: Number(linha.CODIGO) || 0, aliquota: num(linha.ALIQ_CONT) };
}

const doisDigitos = (n) => String(n).padStart(2, '0');
/** Data no formato do banco (AAAA-MM-DD); sem data = hoje. */
function dataSql(data) {
	if (!data) data = new Date();
	if (typeof data === 'string' && /^\d{4}-\d{2}-\d{2}/.test(data)) return data.slice(0, 10);
	const d = data instanceof Date ? data : new Date(data);
	if (Number.isNaN(d.getTime())) return dataSql(null);
	return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
}

/** Entrada normalizada. Pura. */
function entrada(ctx, item, servico, opts = {}) {
	const origem = ctx.origem || {};
	const destino = ctx.destino || {};
	const produto = item.produto || {};
	return {
		familia: servico ? 'S' : 'P',
		tipoTrans: texto(ctx.transacao && ctx.transacao.tipo) || 'V',
		origem: brOuEx(origem.uf),
		regimeEmit: texto(origem.regime) || 'N',
		ativEmit: texto(origem.atividade) || 'U',
		destino: brOuEx(destino.uf),
		pessoaDest: texto(destino.fisicaJuridica) || 'F',
		consumidorFinal: texto(ctx.consumidorFinal) || 'N',
		ativDest: texto(destino.atividade) || 'U',
		padronizado: Number(item.padronizado) || 0,
		produto: Number(produto.codigo) || 0,
		grupo: Number(produto.grupo) || 0,
		subgrupo: Number(produto.subgrupo) || 0,
		marca: Number(produto.marca) || 0,
		classFiscal: Number(produto.classFiscal) || 0,
		// Tipo do produto 0 a 11 (cad_prod.TIPO); TIPO_PROD da regra tem 10 posições: tipo 10/11 não casa a regra condicional,
		// como o desktop (SubStr(TIPO_PROD, Tipo + 1, 1) vazio). Antes era limitado a 9 e caía na posição de "locação".
		tipoProduto: Math.max(Number(produto.tipo) || 0, 0),
		servico: servico ? servico.codigo : 0,
		grupoServico: servico ? servico.grupo : 0,
		cnae: Number(item.cnae !== undefined ? item.cnae : opts.cnae) || 0,
		emissao: dataSql(item.dataEmissao || opts.dataEmissao || ctx.dataEmissao),
	};
}

function montarConsulta(e) {
	const PUB = banco.PUB();
	const itens = `${PUB}.itens_regra_contribprev`;
	const r = {
		trans: e.tipoTrans, origem: e.origem, regimeEmit: e.regimeEmit, ativEmit: e.ativEmit, destino: e.destino,
		pessoa: e.pessoaDest, consumidor: e.consumidorFinal, ativDest: e.ativDest, cnae: e.cnae, emissao: e.emissao,
	};
	let sql = `SELECT * FROM ${PUB}.regras_contribprev
		WHERE TIPO_TRANS IN ('*', :trans) AND ORIGEM IN ('*', :origem) AND REGIME_EMIT IN ('*', :regimeEmit)
		AND ATIV_EMIT IN ('*', :ativEmit) AND DESTINO IN ('*', :destino) AND PESSOA_DEST IN ('*', :pessoa)
		AND CONSUM_FINAL IN ('*', :consumidor) AND ATIV_DEST IN ('*', :ativDest)
		AND DATA_INICIO <= :emissao
		AND (DATA_TERMINO IS NULL OR DATA_TERMINO < '1900-01-01' OR DATA_TERMINO >= :emissao)`;
	if (e.familia === 'P' && e.padronizado > 0) {
		r.padronizado = e.padronizado;
		sql += `
		AND (APLIC_PROD = 'G' OR (APLIC_PROD = 'E' AND SUBAPLIC_PROD = 'Z'
			AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'P' AND COD_ITEM = :padronizado)))`;
	} else if (e.familia === 'P') {
		Object.assign(r, {
			produto: e.produto, grupo: e.grupo, subgrupo: e.subgrupo, marca: e.marca, classe: e.classFiscal,
			posicaoTipo: e.tipoProduto + 1,
		});
		sql += `
		AND (APLIC_PROD = 'G'
			OR (APLIC_PROD = 'C' AND GRUPO IN (0, :grupo) AND SUBGRUPO IN (0, :subgrupo) AND MARCA IN (0, :marca)
				AND CLASS_FISCAL IN (0, :classe)
				AND (FORNECEDOR = 0 OR FORNECEDOR IN (SELECT FORNECEDOR FROM ${banco.PRI()}.for_prod WHERE PRODUTO = :produto))
				AND SUBSTRING(TIPO_PROD, :posicaoTipo, 1) = 'S')
			OR (APLIC_PROD = 'E' AND (
				(SUBAPLIC_PROD = 'P' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'P' AND COD_ITEM = :produto))
				OR (SUBAPLIC_PROD = 'C' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'P' AND COD_ITEM = :classe))
				OR (SUBAPLIC_PROD = 'G' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'P' AND COD_ITEM = :grupo)))))`;
	} else {
		Object.assign(r, { servico: e.servico, grupoServico: e.grupoServico });
		sql += `
		AND (APLIC_SERV = 'G'
			OR (APLIC_SERV = 'E' AND (
				(SUBAPLIC_SERV = 'S' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'S' AND COD_ITEM = :servico))
				OR (SUBAPLIC_SERV = 'G' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'S' AND COD_ITEM = :grupoServico)))))`;
	}
	sql += `
		AND (APLIC_CNAE = 'G' OR (APLIC_CNAE = 'E' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE TIPO = 'C' AND COD_ITEM = :cnae)))`;
	return { sql, replacements: r };
}

async function dadosServico(servico, transaction) {
	if (servico && typeof servico === 'object') {
		const codigo = Number(servico.codigo) || 0;
		if (servico.grupo !== undefined && servico.grupo !== null) return { codigo, grupo: Number(servico.grupo) || 0 };
		return dadosServico(codigo, transaction);
	}
	const codigo = Number(servico) || 0;
	if (!codigo) return { codigo: 0, grupo: 0 };
	const linha = await banco.primeira(`SELECT GRUPO FROM ${banco.PUB()}.cad_serv WHERE CODIGO = :codigo`, { codigo }, transaction);
	return { codigo, grupo: linha ? Number(linha.GRUPO) || 0 : 0 };
}

/**
 * Busca a regra da contribuição previdenciária do item.
 * @param {object} ctx cabeçalho (contexto.montarCabecalho)
 * @param {object} item `{ produto, padronizado? }` ou `{ servico }`; `cnae` (código do CNAE, itens TIPO 'C') e
 *   `dataEmissao` (AAAA-MM-DD; sem ela, hoje) no item ou em `opts`
 * @param {object} [opts] `{ transaction, cnae, dataEmissao }`
 */
async function buscar(ctx, item, opts = {}) {
	const transaction = opts.transaction || null;
	const temServico = item && item.servico !== undefined && item.servico !== null;
	if (!item || (!item.produto && !temServico && !(Number(item.padronizado) > 0))) return semRegra();
	const servico = temServico ? await dadosServico(item.servico, transaction) : null;
	const e = entrada(ctx, item, servico, opts);
	const { sql, replacements } = montarConsulta(e);
	const linhas = await banco.consultar(sql, replacements, transaction);
	return resultado(escolher(linhas, e.familia));
}

module.exports = { buscar, escolher, resultado, entrada, montarConsulta, semRegra, dataSql };
