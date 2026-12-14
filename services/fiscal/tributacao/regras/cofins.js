const banco = require('../banco');
const { num } = require('../numero');

/*
 * Regra de PIS, COFINS e CSLL (tabela `regras_cofins`), como a RegraCofins do desktop
 * (uFuncoesRegrasImpostos.pas:652; levantamento 01_regras.md, seção 5).
 *
 * O SQL só filtra as regras que valem para o item; a escolha entre elas fica em `escolher` (pura, testada sem banco).
 *
 * Diferenças do desktop (erros corrigidos):
 * - Serviço: o grupo do serviço (cad_serv.GRUPO) é passado para a regra específica por grupo (SUBAPLIC_SERV = 'G');
 *   o desktop só atribuía o grupo no caminho de produto e o parâmetro ficava sem valor.
 * - CFOP e transação: valem o código da regra de CFOP do item (`item.cfopId`, regras_cfop.CODIGO) e o código da
 *   transação da empresa (transacoes.CODIGO); o item de transação (PROD_SERV = 'T') confere também a FILIAL
 *   (o código da transação é por empresa e o desktop não filtrava).
 * - Padronizado: mesmo filtro de CFOP e de transação dos demais itens (o desktop não filtrava, e uma regra específica
 *   de uma transação valia para qualquer transação); sem parâmetros que o SQL não usa.
 * - Ordem: só a prioridade da família do item (produto: PRIOR_PROD/SUBPRIOR_PROD; serviço: PRIOR_SERV/SUBPRIOR_SERV);
 *   o desktop ordenava também pela prioridade da outra família, que não tem relação com o item. Desempate completo
 *   (SUFR_DEST, REGIME_TRIBUT e, por fim, o código da regra) para o resultado não depender do banco.
 * - Campos de uma letra vazios (FRETE_BASE, RETER_VALOR, TOTALIZA_EM_CSLL) valem 'N' (o desktop lia lixo).
 * - INCIDENCIA_IPI/II/OUTRAS_* vazios valem 'S' (incide; decisão de 11/11/2026, etapa 2 ponto 1).
 *
 * "N" nos campos de aplicação (APLIC_PROD, APLIC_SERV, APLIC_CFOP, APLIC_TRANS) = a regra não vale naquela dimensão
 * (decisão 12, como o desktop): não casa com nenhum filtro.
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();
const sn = (v, padrao = 'N') => (texto(v) || padrao).charAt(0) === 'S';
const brOuEx = (uf) => (texto(uf) === 'EX' ? 'EX' : 'BR');

/** Valores quando nenhuma regra é encontrada (uFuncoesRegrasImpostos.pas:869-890). */
function semRegra() {
	return {
		regraId: 0,
		freteNaBase: false,
		reterValor: false,
		valorMinimoRetencao: 0,
		cstCofins: '99',
		cstPis: '99',
		aliquotaCofins: 0,
		aliquotaPis: 0,
		aliquotaCsll: 0,
		justificativaCofins: '',
		justificativaPis: '',
		justificativaCsll: '',
		indiceIncidenciaPis: 0,
		indiceIncidenciaCofins: 0,
		ipiNaBasePis: true,
		ipiNaBaseCofins: true,
		iiNaBasePis: true,
		iiNaBaseCofins: true,
		outrasDespesasNaBasePis: true,
		outrasDespesasNaBaseCofins: true,
		somarPisTotalNota: false,
		somarCofinsTotalNota: false,
		subtrairIcmsStBasePis: false,
		subtrairIcmsStBaseCofins: false,
		totalizaEmCsll: false,
	};
}

/** Prioridades do desktop (CASE do SQL): menor = mais forte. */
const PRIOR_PROD = { E: 1, C: 2, G: 3 };
const SUBPRIOR_PROD = { P: 1, C: 2, G: 3 };
const PRIOR_SERV = { E: 1, G: 2 };
const SUBPRIOR_SERV = { S: 1 };
const PRIOR_TRANS = { E: 1, C: 2, G: 3 };

const prior = (tabela, v, outro) => tabela[texto(v)] || outro;
/** "Mais específica primeiro": valor informado antes do "*" (o `Desc` do desktop). */
const especifico = (v) => (texto(v) === '*' || texto(v) === '' ? 1 : 0);
const maiorPrimeiro = (v) => -(Number(v) || 0);

/**
 * Escolhe a regra entre as candidatas (todas já filtradas pelo SQL). Pura.
 * @param {object[]} linhas linhas de `regras_cofins`
 * @param {'P'|'S'} familia produto ou serviço
 * @returns {object|null}
 */
function escolher(linhas, familia) {
	if (!linhas || !linhas.length) return null;
	const chaves = [
		(l) => prior(PRIOR_TRANS, l.APLIC_TRANS, 4),
		...(familia === 'S'
			? [(l) => prior(PRIOR_SERV, l.APLIC_SERV, 3), (l) => prior(SUBPRIOR_SERV, l.SUBAPLIC_SERV, 2)]
			: [(l) => prior(PRIOR_PROD, l.APLIC_PROD, 4), (l) => prior(SUBPRIOR_PROD, l.SUBAPLIC_PROD, 4)]),
		(l) => especifico(l.TIPO_TRANS), (l) => especifico(l.ORIGEM), (l) => especifico(l.REGIME_EMIT),
		(l) => especifico(l.ATIV_EMIT), (l) => especifico(l.DESTINO), (l) => especifico(l.PESSOA_DEST),
		(l) => especifico(l.CONSUM_FINAL), (l) => especifico(l.ATIV_DEST),
		(l) => maiorPrimeiro(l.GRUPO), (l) => maiorPrimeiro(l.SUBGRUPO), (l) => maiorPrimeiro(l.MARCA),
		(l) => maiorPrimeiro(l.CLASS_FISCAL), (l) => maiorPrimeiro(l.FORNECEDOR),
		(l) => especifico(l.SUFR_DEST), (l) => especifico(l.REGIME_TRIBUT),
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

/** Converte a linha da regra no resultado (uFuncoesRegrasImpostos.pas:808-866). */
function resultado(linha, familia) {
	if (!linha) return semRegra();
	return {
		regraId: Number(linha.CODIGO) || 0,
		freteNaBase: sn(linha.FRETE_BASE),
		reterValor: sn(linha.RETER_VALOR),
		valorMinimoRetencao: num(linha.VALOR_MINIMO_RETENCAO),
		cstCofins: texto(linha.CST_COFINS) || '99',
		cstPis: texto(linha.CST_PIS) || '99',
		aliquotaCofins: num(linha.ALIQ_COFINS),
		aliquotaPis: num(linha.ALIQ_PIS),
		// CSLL só no serviço (:822-825)
		aliquotaCsll: familia === 'S' ? num(linha.ALIQ_CSLL) : 0,
		justificativaCofins: String(linha.JUST_COFINS || ''),
		justificativaPis: String(linha.JUST_PISPASEP || ''),
		justificativaCsll: String(linha.JUST_CSLL || ''),
		// índice da incidência (1 = exclui o ICMS da base; ver 03_tributos_nfe.md seção 8)
		indiceIncidenciaPis: Number(linha.INCIDENCIA_PIS) || 0,
		indiceIncidenciaCofins: Number(linha.INCIDENCIA_COFINS) || 0,
		// "S" = soma na base; no desktop só "S" é verdadeiro (campo vazio = não soma)
		ipiNaBasePis: texto(linha.INCIDENCIA_IPI_PIS) !== 'N',
		ipiNaBaseCofins: texto(linha.INCIDENCIA_IPI_COFINS) !== 'N',
		iiNaBasePis: texto(linha.INCIDENCIA_II_PIS) !== 'N',
		iiNaBaseCofins: texto(linha.INCIDENCIA_II_COFINS) !== 'N',
		outrasDespesasNaBasePis: texto(linha.INCIDENCIA_OUTRAS_PIS) !== 'N',
		outrasDespesasNaBaseCofins: texto(linha.INCIDENCIA_OUTRAS_COFINS) !== 'N',
		somarPisTotalNota: texto(linha.SOMAR_PIS_TOTAL_NOTA_FISCAL) === 'S',
		somarCofinsTotalNota: texto(linha.SOMAR_COFINS_TOTAL_NOTA_FISCAL) === 'S',
		subtrairIcmsStBasePis: texto(linha.SUBTRAIR_ICMSST_BASE_PIS) === 'S',
		subtrairIcmsStBaseCofins: texto(linha.SUBTRAIR_ICMSST_BASE_COFINS) === 'S',
		totalizaEmCsll: sn(linha.TOTALIZA_EM_CSLL),
	};
}

/** Lê o grupo do serviço quando o item traz só o código. */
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
 * Monta o SQL e os parâmetros da busca. Exportada para teste.
 * @param {object} e entrada normalizada (ver `entrada`)
 */
function montarConsulta(e) {
	const PUB = banco.PUB();
	const itens = `${PUB}.itens_regra_cofins`;
	const r = {
		trans: e.tipoTrans, origem: e.origem, regimeEmit: e.regimeEmit, ativEmit: e.ativEmit, destino: e.destino,
		pessoa: e.pessoaDest, consumidor: e.consumidorFinal, suframa: e.suframaDest, ativDest: e.ativDest,
		regimeDest: e.regimeDest, uf: e.ufDestino, cfop: e.cfopId, transacao: e.transacaoCodigo, filial: e.filial,
	};
	let sql = `SELECT * FROM ${PUB}.regras_cofins
		WHERE TIPO_TRANS IN ('*', :trans) AND ORIGEM IN ('*', :origem) AND REGIME_EMIT IN ('*', :regimeEmit)
		AND ATIV_EMIT IN ('*', :ativEmit) AND DESTINO IN ('*', :destino) AND PESSOA_DEST IN ('*', :pessoa)
		AND CONSUM_FINAL IN ('*', :consumidor) AND SUFR_DEST IN ('*', :suframa) AND ATIV_DEST IN ('*', :ativDest)
		AND REGIME_TRIBUT IN ('*', :regimeDest)
		AND CODIGO IN (SELECT REGRA_COFINS_ID FROM ${PUB}.itens_regra_cofins_uf WHERE UF IN ('*', :uf))`;

	if (e.familia === 'P' && e.padronizado > 0) {
		r.padronizado = e.padronizado;
		sql += `
		AND (APLIC_PROD = 'G' OR (APLIC_PROD = 'E' AND SUBAPLIC_PROD = 'Z'
			AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE PROD_SERV = 'P' AND COD_ITEM = :padronizado)))`;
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
				(SUBAPLIC_PROD = 'P' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE PROD_SERV = 'P' AND COD_ITEM = :produto))
				OR (SUBAPLIC_PROD = 'C' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE PROD_SERV = 'P' AND COD_ITEM = :classe))
				OR (SUBAPLIC_PROD = 'G' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE PROD_SERV = 'P' AND COD_ITEM = :grupo)))))`;
	} else {
		Object.assign(r, { servico: e.servico, grupoServico: e.grupoServico });
		sql += `
		AND (APLIC_SERV = 'G'
			OR (APLIC_SERV = 'E' AND (
				(SUBAPLIC_SERV = 'S' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE PROD_SERV = 'S' AND COD_ITEM = :servico))
				OR (SUBAPLIC_SERV = 'G' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE PROD_SERV = 'S' AND COD_ITEM = :grupoServico)))))`;
	}
	sql += `
		AND (APLIC_CFOP = 'G' OR (APLIC_CFOP = 'E' AND CODIGO IN (SELECT REGRA FROM ${itens} WHERE PROD_SERV = 'C' AND COD_ITEM = :cfop)))
		AND (APLIC_TRANS = 'G' OR (APLIC_TRANS = 'E' AND CODIGO IN (SELECT REGRA FROM ${itens}
			WHERE PROD_SERV = 'T' AND COD_ITEM = :transacao AND FILIAL IN (0, :filial))))`;
	return { sql, replacements: r };
}

/**
 * Entrada normalizada a partir do cabeçalho e do item. Pura.
 * Origem e destino como o desktop (UF_ORIG/UF_DEST, regimes, atividades, pessoa e SUFRAMA do destino); a lista de UFs
 * da regra usa a UF do destino (o desktop não aplica aqui a UF efetiva do consumidor presencial sem frete).
 */
function entrada(ctx, item, servico = null) {
	const origem = ctx.origem || {};
	const destino = ctx.destino || {};
	const produto = item.produto || {};
	const familia = item.servico !== undefined && item.servico !== null ? 'S' : 'P';
	return {
		familia,
		tipoTrans: texto(ctx.transacao && ctx.transacao.tipo) || 'V',
		origem: brOuEx(origem.uf),
		regimeEmit: texto(origem.regime) || 'N',
		ativEmit: texto(origem.atividade) || 'U',
		destino: brOuEx(destino.uf),
		pessoaDest: texto(destino.fisicaJuridica) || 'F',
		consumidorFinal: texto(ctx.consumidorFinal) || 'N',
		suframaDest: texto(destino.suframa) ? 'S' : 'N',
		ativDest: texto(destino.atividade) || 'U',
		regimeDest: texto(destino.regime) || 'N',
		ufDestino: texto(destino.uf),
		cfopId: Number(item.cfopId) || 0,
		transacaoCodigo: Number(ctx.transacao && ctx.transacao.codigo) || 0,
		filial: Number(ctx.empresaId) || 0,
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
	};
}

/**
 * Busca a regra de PIS/COFINS/CSLL do item.
 * @param {object} ctx cabeçalho (contexto.montarCabecalho)
 * @param {object} item `{ produto, padronizado?, cfopId? }` ou `{ servico, cfopId? }` (`servico` = código ou
 *   `{ codigo, grupo }`); `padronizado` = código do padronizado do item (vale no lugar do produto, como o desktop)
 * @param {object} [opts] `{ transaction }`
 */
async function buscar(ctx, item, { transaction = null } = {}) {
	if (!item || (!item.produto && (item.servico === undefined || item.servico === null) && !(Number(item.padronizado) > 0))) {
		return semRegra();
	}
	const servico = item.servico !== undefined && item.servico !== null ? await dadosServico(item.servico, transaction) : null;
	const e = entrada(ctx, item, servico);
	const { sql, replacements } = montarConsulta(e);
	const linhas = await banco.consultar(sql, replacements, transaction);
	return resultado(escolher(linhas, e.familia), e.familia);
}

module.exports = { buscar, escolher, resultado, entrada, montarConsulta, semRegra };
