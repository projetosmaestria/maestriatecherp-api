const banco = require('../banco');
const { asc, desc, especifico, textoAsc, prioridade, primeira, texto, numero } = require('./ordenacao');

/*
 * CFOP do item — RegraCFOP (uFuncoesRegrasImpostos.pas:1153; levantamento 01_regras.md, seção 8).
 *
 * A transação (`principal.transacoes`, CFOP01..CFOP08) lista os códigos das regras de CFOP candidatas
 * (`publico.regras_cfop`, ativas); a regra dá o sufixo de 3 dígitos e o 1º dígito vem do sentido e do domínio:
 * entrada 1/2/3, saída 5/6/7 (mesma UF / UF diferente / exterior).
 *
 * Como no desktop:
 * - UF de destino efetiva (consumidor final presencial sem frete = operação interna): `ctx.ufDestinoEfetiva`.
 * - Sentido (E/S) = o da transação; `DOMINIO` 'N' exterior, 'I' interestadual, 'E' estadual (codificação diferente da
 *   regra de IPI).
 * - Produto: geral, condicional (grupo, subgrupo, marca, classificação, fornecedor em `principal.for_prod`, tipo) ou
 *   específica (itens com PROD_SERV 'P': produto, classificação, grupo). Serviço: geral ou específica (itens com
 *   PROD_SERV 'S': serviço, grupo). Item sem produto nem serviço: só regras com APLIC_PROD = APLIC_SERV = 'N'.
 * - "N" em APLIC_PROD/APLIC_SERV = "não se aplica a produtos/serviços" (decisão 12): não casa com produto nem serviço.
 * Diferença do desktop:
 * - Transação inexistente ou sem CFOP: devolve CFOP vazio sem consultar (no desktop: `CODIGO In ()`, erro de SQL, e
 *   `ENT_SAI` lixo); a lista usa só códigos > 0.
 * - `SUFR_DEST` entra no fim da ordem, antes do CFOP (no desktop ficava fora do ORDER BY).
 */

const SEM_CFOP = Object.freeze({ regraId: 0, cfop: '', cfopFormatado: '' });

/** Códigos de regra de CFOP da transação (CFOP01..CFOP08 > 0, sem repetir). Puro. */
function codigosDaTransacao(transacao) {
	if (!transacao) return [];
	const lista = [];
	for (let i = 1; i <= 8; i += 1) {
		const c = numero(transacao[`CFOP0${i}`]);
		if (c > 0 && !lista.includes(c)) lista.push(c);
	}
	return lista;
}

/** Domínio da regra de CFOP: 'N' exterior, 'I' interestadual, 'E' estadual. Puro. */
function dominio(ufOrigem, ufDestino) {
	const o = texto(ufOrigem);
	const d = texto(ufDestino);
	if (o === 'EX' || d === 'EX') return 'N';
	return o !== d ? 'I' : 'E';
}

/** CFOP de 4 dígitos: 1º dígito pelo sentido e pelo domínio + sufixo da regra. Puro. */
function montarCfop(entSai, ufOrigem, ufDestino, sufixo) {
	const s = String(sufixo === null || sufixo === undefined ? '' : sufixo).replace(/\D/g, '');
	if (!s) return '';
	const dom = dominio(ufOrigem, ufDestino);
	const indice = dom === 'N' ? 2 : dom === 'I' ? 1 : 0;
	const primeiro = texto(entSai) === 'E' ? ['1', '2', '3'][indice] : ['5', '6', '7'][indice];
	return primeiro + s.padStart(3, '0').slice(-3);
}

/** '5102' → '5.102' (formato gravado em mvto_produtos.CFOP). */
const formatar = (cfop) => (cfop ? `${cfop.charAt(0)}.${cfop.slice(1)}` : '');

/** Produto ('P'), serviço ('S') ou nenhum ('X') e os dados de classificação. Puro (o grupo do serviço vem do item). */
function itemCfop(item = {}) {
	if (item.produto) {
		const p = item.produto;
		return {
			prodServ: 'P', codigo: numero(p.codigo), grupo: numero(p.grupo), subgrupo: numero(p.subgrupo),
			marca: numero(p.marca), classe: numero(p.classFiscal), posicaoTipo: numero(p.tipo) + 1,
		};
	}
	if (item.servico) {
		const s = typeof item.servico === 'object' ? item.servico : { codigo: item.servico };
		return { prodServ: 'S', codigo: numero(s.codigo), grupo: numero(s.grupo), subgrupo: 0, marca: 0, classe: 0, posicaoTipo: 1 };
	}
	return { prodServ: 'X', codigo: 0, grupo: 0, subgrupo: 0, marca: 0, classe: 0, posicaoTipo: 1 };
}

/** Valores da busca. Puro. */
function parametros(ctx, item, entSai, codigos) {
	const origem = ctx.origem || {};
	const destino = ctx.destino || {};
	const i = itemCfop(item);
	return {
		entSai: texto(entSai),
		codigos,
		st: item.substituicao ? 'S' : 'N',
		dominio: dominio(origem.uf, ctx.ufDestinoEfetiva),
		ativEmit: texto(origem.atividade),
		ativDest: texto(destino.atividade),
		sufrDest: texto(destino.suframa) ? 'S' : 'N',
		contrib: texto(destino.contribuinte) || 'N',
		prodServ: i.codigo,
		grupo: i.grupo,
		subgrupo: i.subgrupo,
		marca: i.marca,
		classe: i.classe,
		posicaoTipo: i.posicaoTipo,
		_tipo: i.prodServ,
	};
}

function sql(tipo) {
	const PUB = banco.PUB();
	const PRI = banco.PRI();
	let aplicacao;
	if (tipo === 'P') {
		aplicacao = `AND (r.APLIC_PROD = 'G'
			OR (r.APLIC_PROD = 'C' AND r.GRUPO IN (0, :grupo) AND r.SUBGRUPO IN (0, :subgrupo) AND r.MARCA IN (0, :marca)
				AND r.CLASS_FISCAL IN (0, :classe)
				AND (r.FORNECEDOR = 0 OR r.FORNECEDOR IN (SELECT fp.FORNECEDOR FROM ${PRI}.for_prod fp WHERE fp.PRODUTO = :prodServ))
				AND SUBSTRING(r.TIPO_PROD, :posicaoTipo, 1) = 'S')
			OR (r.APLIC_PROD = 'E' AND (
				(r.SUBAPLIC_PROD = 'P' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_cfop i WHERE i.PROD_SERV = 'P' AND i.COD_ITEM = :prodServ))
				OR (r.SUBAPLIC_PROD = 'C' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_cfop i WHERE i.PROD_SERV = 'P' AND i.COD_ITEM = :classe))
				OR (r.SUBAPLIC_PROD = 'G' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_cfop i WHERE i.PROD_SERV = 'P' AND i.COD_ITEM = :grupo)))))`;
	} else if (tipo === 'S') {
		aplicacao = `AND (r.APLIC_SERV = 'G'
			OR (r.APLIC_SERV = 'E' AND (
				(r.SUBAPLIC_SERV = 'S' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_cfop i WHERE i.PROD_SERV = 'S' AND i.COD_ITEM = :prodServ))
				OR (r.SUBAPLIC_SERV = 'G' AND r.CODIGO IN (SELECT i.REGRA FROM ${PUB}.itens_regra_cfop i WHERE i.PROD_SERV = 'S' AND i.COD_ITEM = :grupo)))))`;
	} else {
		aplicacao = "AND r.APLIC_PROD = 'N' AND r.APLIC_SERV = 'N'";
	}
	return `SELECT r.CODIGO, r.CFOP, r.APLIC_PROD, r.SUBAPLIC_PROD, r.APLIC_SERV, r.SUBAPLIC_SERV, r.ENT_SAI, r.SUBST_TRIBUT,
		r.DOMINIO, r.ATIV_EMIT, r.CONTRIB, r.ATIV_DEST, r.SUFR_DEST, r.GRUPO, r.SUBGRUPO, r.MARCA, r.CLASS_FISCAL, r.FORNECEDOR
	FROM ${PUB}.regras_cfop r
	WHERE r.ENT_SAI = :entSai
		AND r.CODIGO IN (:codigos)
		AND r.SUBST_TRIBUT IN ('*', :st)
		AND r.DOMINIO IN ('*', :dominio)
		AND r.ATIV_EMIT IN ('*', :ativEmit)
		AND r.ATIV_DEST IN ('*', :ativDest)
		AND r.SUFR_DEST IN ('*', :sufrDest)
		AND r.CONTRIB IN ('*', :contrib)
		${aplicacao}
		AND r.ATIVO = 'S'`;
}

const CRITERIOS = [
	asc((l) => prioridade({ E: 1, C: 2, G: 3 }, 4)(l.APLIC_PROD)),
	asc((l) => prioridade({ E: 1, G: 2 }, 3)(l.APLIC_SERV)),
	asc((l) => prioridade({ P: 1, C: 2 }, 3)(l.SUBAPLIC_PROD)),
	asc((l) => prioridade({ S: 1 }, 2)(l.SUBAPLIC_SERV)),
	especifico('SUBST_TRIBUT'), especifico('DOMINIO'), especifico('ATIV_EMIT'), especifico('CONTRIB'), especifico('ATIV_DEST'),
	desc('GRUPO'), desc('SUBGRUPO'), desc('MARCA'), desc('CLASS_FISCAL'), desc('FORNECEDOR'),
	especifico('SUFR_DEST'), // acrescentado no Node
	textoAsc('CFOP'),
];

/** Escolhe a regra entre as candidatas (já filtradas pelo SQL). Puro. */
function escolher(linhas) {
	return primeira(linhas, CRITERIOS);
}

/** Resultado a partir da regra escolhida. Puro. */
function montar(linha, entSai, ufOrigem, ufDestino) {
	if (!linha) return { ...SEM_CFOP };
	const cfop = montarCfop(entSai, ufOrigem, ufDestino, linha.CFOP);
	if (!cfop) return { ...SEM_CFOP };
	return { regraId: numero(linha.CODIGO), cfop, cfopFormatado: formatar(cfop) };
}

/**
 * Busca o CFOP do item.
 * @param {object} ctx cabeçalho (contexto.montarCabecalho)
 * @param {object} item `{ produto }` (linha de contexto.carregarProdutos), `{ servico }` (código ou `{ codigo, grupo }`)
 *   ou nenhum dos dois (item sem cadastro); `substituicao` true quando o item tem ST (valor de ST > 0 ou CST 60/CSOSN
 *   500, como o CFOPFatur do NF.pas); `transacaoCodigo` opcional para outra transação da empresa (ex.: a da permuta)
 * @returns {Promise<{ regraId: number, cfop: string, cfopFormatado: string }>} CFOP '5102' e '5.102'; vazio sem regra
 */
async function buscar(ctx, item = {}, { transaction = null } = {}) {
	const codigoTransacao = numero(item.transacaoCodigo) || numero(ctx.transacao && ctx.transacao.codigo);
	if (!(codigoTransacao > 0)) return { ...SEM_CFOP };
	const transacao = await banco.primeira(
		`SELECT ENT_SAI, CFOP01, CFOP02, CFOP03, CFOP04, CFOP05, CFOP06, CFOP07, CFOP08 FROM ${banco.PRI()}.transacoes
		WHERE FILIAL = :filial AND CODIGO = :codigo`,
		{ filial: numero(ctx.empresaId), codigo: codigoTransacao }, transaction);
	const codigos = codigosDaTransacao(transacao);
	const entSai = texto(transacao && transacao.ENT_SAI).charAt(0);
	if (!codigos.length || !['E', 'S'].includes(entSai)) return { ...SEM_CFOP };

	if (item.servico && !(typeof item.servico === 'object' && item.servico.grupo !== undefined)) {
		const codigo = typeof item.servico === 'object' ? item.servico.codigo : item.servico;
		const serv = await banco.primeira(`SELECT CODIGO, GRUPO FROM ${banco.PUB()}.cad_serv WHERE CODIGO = :codigo`, { codigo: numero(codigo) }, transaction);
		item = { ...item, servico: { codigo: numero(codigo), grupo: numero(serv && serv.GRUPO) } };
	}

	const { _tipo, ...valores } = parametros(ctx, item, entSai, codigos);
	const linhas = await banco.consultar(sql(_tipo), valores, transaction);
	return montar(escolher(linhas), entSai, ctx.origem && ctx.origem.uf, ctx.ufDestinoEfetiva);
}

module.exports = { buscar, parametros, escolher, montar, montarCfop, dominio, codigosDaTransacao, formatar, SEM_CFOP, CRITERIOS };
