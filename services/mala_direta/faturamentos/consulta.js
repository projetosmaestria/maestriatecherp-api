/*
 * Mala direta de faturamentos: leitura no banco (listagem e opções dos filtros), só das empresas liberadas ao usuário. As
 * etiquetas leem as notas de novo em services/etiquetas/dados.js (origem FATURAMENTO).
 */
const filiais = require('../../../utils/filiais_usuario');
const { empresasLiberadas } = require('../../enderecamento/comum');
const { PUB, PRI, FIN, consultar, numero, dataIso } = require('../banco');
const { MAX_LISTAGEM, limitar, limpo } = require('../comum');
const regras = require('./regras');

const sn = (v) => (v === 'S' ? 'S' : 'N');

/** Linha do banco → linha da grid. `volumes` = etiquetas por nota (a quantidade de volumes da nota ou 1, como o desktop). */
function linhaDaGrid(r) {
	return {
		id: numero(r.CODIGO), codigo: numero(r.CODIGO), filial: numero(r.FILIAL), empresa: limpo(r.EMPRESA), serie: limpo(r.SERIE), numero: numero(r.NUMERO_NF),
		emissao: r.EMISSAO, vencimento: r.VENCIMENTO, pedido: numero(r.PEDIDO) || null, cliente: numero(r.CODIGO_CLI_FOR), nome: limpo(r.NOME),
		destinatario: r.CLI_FOR === 'F' ? 'FORNECEDOR' : 'CLIENTE', cidade_uf: [r.CIDADE, r.UF].map(limpo).filter(Boolean).join(' - '), transportadora: limpo(r.TRANSP),
		total: Number(r.TOTAL_NF) || 0, etiqueta_marketplace: Number(r.TEM_MARKETPLACE) ? 'S' : 'N', etiqueta_impressa: sn(r.ETIQUETA_IMPRESSA),
		danfe_impressa: sn(r.DANFE_SIMPLIFICADA_IMPRESSA), etiqueta_correios: Number(r.TEM_CORREIOS) ? 'S' : 'N', tem_chave: /^\d{44}$/.test(String(r.CHAVE_NFE || '').trim()) ? 'S' : 'N',
		volumes: Math.max(Math.ceil(Number(r.QUANTIDADE) || 0), 1),
	};
}

/** cad_nf (N) com a empresa, a série, o destinatário (C cliente, F fornecedor) e a transportadora. */
const tabelas = () => `${PRI()}.cad_nf N
		LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = N.FILIAL
		LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
		LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR <> 'F'
		LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'F'
		LEFT JOIN ${PUB()}.cad_forn TR ON TR.CODIGO = N.TRANSPORTADORA AND N.TRANSPORTADORA > 0`;

/** Dados da grid das notas já filtradas, na ordem recebida (o vencimento e as etiquetas são calculados só para elas). */
async function lerNotas(notas) {
	if (!notas.length) return [];
	return consultar(`SELECT N.CODIGO, N.FILIAL, COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), E.RAZAO_SOCIAL) EMPRESA, S.SERIE, N.NUMERO_NF, ${dataIso('N.DATA_EMISSAO')} EMISSAO,
			DATE_FORMAT(${regras.vencimento(FIN())}, '%Y-%m-%d') VENCIMENTO, N.PEDIDO, N.CODIGO_CLI_FOR, N.CLI_FOR, ${regras.destinatario('NOME', 'RAZAO_SOCIAL')} NOME,
			${regras.destinatario('CIDADE', 'CIDADE')} CIDADE, ${regras.destinatario('ESTADO', 'ESTADO')} UF, TR.RAZAO_SOCIAL TRANSP, N.TOTAL_NF, N.QUANTIDADE, N.CHAVE_NFE,
			N.ETIQUETA_IMPRESSA, N.DANFE_SIMPLIFICADA_IMPRESSA, ${regras.existeMarketplace(PRI())} TEM_MARKETPLACE, ${regras.existeCorreios(PRI())} TEM_CORREIOS
		FROM ${tabelas()}
		WHERE N.CODIGO IN (:notas)
		ORDER BY FIELD(N.CODIGO, :notas)`, { notas });
}

async function listar(req, f) {
	const { join, sql, replacements } = regras.condicoes(f, { pri: PRI(), fin: FIN() });
	const ordena = f.ordem === 'VENCIMENTO' ? regras.vencimento(FIN()) : 'NULL';
	const achadas = await consultar(`SELECT N.CODIGO, ${regras.destinatario('NOME', 'RAZAO_SOCIAL')} NOME, ${ordena} VENCIMENTO
		FROM ${tabelas()}
		${join}
		WHERE ${sql}${await filiais.condicao(req, 'N.FILIAL')}
		ORDER BY ${regras.ordem(f)}
		LIMIT ${MAX_LISTAGEM + 1}`, replacements);
	const { linhas, truncado, avisos } = limitar(achadas, 'notas');
	const data = (await lerNotas(linhas.map((l) => numero(l.CODIGO)))).map(linhaDaGrid);
	return { data, total: data.length, truncado, avisos };
}

/** Empresas liberadas, transações e séries delas, cidades e estados dos clientes. */
async function opcoes(req) {
	const { transacoesESeries } = require('../../../controllers/compra/planilha_estoque');
	const pub = PUB();
	const [empresas, { transacoes, series }, cidades, estados] = await Promise.all([
		empresasLiberadas(req),
		transacoesESeries(req),
		consultar(`SELECT DISTINCT TRIM(CIDADE) nome FROM ${pub}.cad_clie WHERE TRIM(CIDADE) <> '' ORDER BY 1`),
		consultar(`SELECT DISTINCT UPPER(TRIM(ESTADO)) nome FROM ${pub}.cad_clie WHERE TRIM(ESTADO) <> '' ORDER BY 1`),
	]);
	return {
		empresas: empresas.map((e) => ({ codigo: numero(e.codigo), nome: e.nome })),
		transacoes: transacoes.map(({ valor, filial, nome }) => ({ valor, filial, nome })), series,
		cidades: cidades.map((c) => c.nome), estados: estados.map((e) => e.nome),
	};
}

module.exports = { listar, opcoes, linhaDaGrid };
