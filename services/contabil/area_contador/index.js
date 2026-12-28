const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const regras = require('./regras');
const { TIPO_DO_PRAZO } = require('../contador_guia/regras');

/*
 * Área do contador (docs/contador/01_decisoes.md, etapa 2): situação do mês de uma empresa e os prazos. Só lê. Cada bloco
 * segue a permissão da tela de origem e volta { bloqueado: true, codigo } sem ela.
 */

const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE/i.test(e.message);

/** Tabela que o banco ainda não tem = nada gravado. */
async function consultarOpcional(sql, repl) {
	try { return await b.consultar(sql, repl); } catch (e) {
		if (semTabela(e)) return [];
		throw e;
	}
}

class ErroArea extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

/** Documentos próprios emitidos no mês (cad_nf, CT-e e MDF-e), por modelo e situação, e as entradas lançadas. */
async function documentos(req, { filial, de, ate }) {
	const visivel = await require('../../../controllers/financeiro/faturamento_acoes').condicao(req, 'N');
	const { MODELOS_NOTA } = require('../../vendas/exportacao_lote/tabelas');
	const repl = { filial, de, ate, modelos: MODELOS_NOTA };
	const classe = (cancelada, situacao) => `CASE WHEN ${cancelada} = 'S' OR ${situacao} = 'C' THEN 'CANCELADA' WHEN ${situacao} = 'D' THEN 'DENEGADA'`;
	const [notas, ctes, mdfes, [entradas]] = await Promise.all([
		b.consultar(`SELECT x.modelo, x.classe, COUNT(*) quantidade, SUM(x.total) valor, SUM(x.nao_exportada) nao_exportadas FROM (
			SELECT S.MODELO modelo, N.TOTAL_NF total, IFNULL(N.EXPORTADO, 'N') <> 'S' nao_exportada,
				CASE WHEN N.CANCELADA = 'S' OR N.SITUACAO_NFE = 'C' OR N.SITUACAO_NFSE = 'C' THEN 'CANCELADA' WHEN N.SITUACAO_NFE = 'D' OR N.SITUACAO_NFSE = 'D' THEN 'DENEGADA'
					WHEN N.SITUACAO_NFE = 'A' OR N.SITUACAO_NFSE = 'A' OR S.MODELO IN ('21', '22', '62') THEN 'AUTORIZADA' ELSE 'PENDENTE' END classe
			FROM ${PRI()}.cad_nf N JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
			WHERE N.FILIAL = :filial AND S.ORIGEM = 'P' AND S.MODELO IN (:modelos) AND N.DATA_EMISSAO BETWEEN :de AND :ate${visivel}) x GROUP BY x.modelo, x.classe`, repl),
		consultarOpcional(`SELECT '57' modelo, x.classe, COUNT(*) quantidade, SUM(x.total) valor, 0 nao_exportadas FROM (
			SELECT N.TOTAL_PRESTACAO_SERVICO total, ${classe('N.CANCELADA', 'N.SITUACAO_CTE')} WHEN N.SITUACAO_CTE = 'A' THEN 'AUTORIZADA' ELSE 'PENDENTE' END classe
			FROM ${PRI()}.cad_cte N JOIN ${PRI()}.series S ON S.CODIGO = N.LIG_ID_SERIE
			WHERE N.LIG_ID_FILIAL = :filial AND S.ORIGEM = 'P' AND N.DATA_EMISSAO BETWEEN :de AND :ate) x GROUP BY x.classe`, repl),
		consultarOpcional(`SELECT '58' modelo, x.classe, COUNT(*) quantidade, 0 valor, 0 nao_exportadas FROM (
			SELECT ${classe('N.CANCELADA', 'N.situacao_mdfe')} WHEN N.situacao_mdfe IN ('A', 'E') THEN 'AUTORIZADA' ELSE 'PENDENTE' END classe
			FROM ${PRI()}.cad_mdfe N WHERE N.codigo <> 0 AND N.filial = :filial AND N.data_emissao BETWEEN :de AND :ate) x GROUP BY x.classe`, repl),
		b.consultar(`SELECT COUNT(*) quantidade, SUM(N.TOTAL_NF) valor FROM ${PRI()}.cad_nf N JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
			JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
			WHERE N.FILIAL = :filial AND S.ORIGEM = 'T' AND T.ENT_SAI = 'E' AND IFNULL(N.CANCELADA, 'N') <> 'S' AND N.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate${visivel}`, repl),
	]);
	return regras.resumoDocumentos([...notas, ...ctes, ...mdfes], entradas);
}

const geracoesFiscal = ({ filial, ano, mesNumero }) => consultarOpcional(`SELECT G.ID id, G.SITUACAO situacao, ${DATA('G.DATA_TRANSMISSAO')} transmitida_em, ${DATA('G.DATA_FIM')} gerada_em
	FROM ${PRI()}.sped_geracao G WHERE G.FILIAL = :filial AND G.ANO = :ano AND G.MES = :mesNumero ORDER BY G.ID DESC`, { filial, ano, mesNumero });

// Situações do SPED PIS/COFINS com as letras das do SPED Fiscal
const LETRA = { PROCESSANDO: 'P', CONCLUIDA: 'C', ERRO: 'E', TRANSMITIDA: 'T' };

/** O SPED PIS/COFINS é um por CNPJ raiz: só aparece para quem tem todas as empresas da raiz. Nulo = não tem. */
async function geracoesContribuicoes(req, { filial, ano, mesNumero }) {
	const pessoas = await require('../../sped_contribuicoes/consulta').pessoasJuridicas(req);
	const pessoa = pessoas.find((p) => p.empresas.some((e) => e.valor === filial));
	if (!pessoa || !pessoa.completa) return null;
	const linhas = await consultarOpcional(`SELECT ID id, SITUACAO situacao, ${DATA('DATA_TRANSMISSAO')} transmitida_em, ${DATA('DATA_FIM')} gerada_em FROM ${PRI()}.sped_contrib_geracao
		WHERE RAIZ_CNPJ = :raiz AND ANO = :ano AND MES = :mesNumero ORDER BY ID DESC`, { raiz: pessoa.raiz, ano, mesNumero });
	return linhas.map((l) => ({ ...l, situacao: LETRA[l.situacao] || 'E' }));
}

/** O mês ainda tem PIS/COFINS? A data do fim está na vigência do leiaute (services/sped_contribuicoes/leiaute.js). */
async function temPisCofins(ate) {
	const leiaute = require('../../sped_contribuicoes/leiaute');
	try {
		leiaute.versaoPorData(ate, await leiaute.versoes().catch(() => undefined));
		return true;
	} catch (e) { return false; }
}

async function vencimentosIcms(filial) {
	const colunas = await require('../../../utils/parametros_cliente').colunasExistentes('empresa_parametros', ['sped_dia_venc_icms', 'sped_dia_venc_st', 'sped_dia_venc_difal']).catch(() => []);
	const [p] = colunas.length ? await b.consultar(`SELECT ${colunas.join(', ')} FROM ${PRI()}.empresa_parametros WHERE empresa_id = :filial LIMIT 1`, { filial }) : [];
	return { icms: n(p && p.sped_dia_venc_icms), st: n(p && p.sped_dia_venc_st), difal: n(p && p.sped_dia_venc_difal) };
}

/** Prazo de imposto com a guia do mês: `guia` nulo = ainda não enviada; ausente = prazo sem guia ou usuário sem a 1076.01. */
function comGuia(prazo, guias) {
	const tipo = TIPO_DO_PRAZO[prazo.chave];
	if (!guias || !tipo) return prazo;
	const guia = guias[tipo] || null;
	return { ...prazo, tipo_guia: tipo, guia, ...(guia && guia.situacao === 'PAGA' ? { feito: true } : {}) };
}

/**
 * Situação do mês. req: usuário (empresas liberadas); pode(codigo) → Promise<boolean>; q: { filial, mes: 'AAAA-MM' (padrão: o anterior) }.
 */
async function montar(req, q, pode, hoje = hojeSP()) {
	const mes = q.mes ? String(q.mes) : regras.somarMeses(hoje.slice(0, 7), -1);
	if (!regras.mesValido(mes)) throw new ErroArea(422, 'Informe o mês no formato AAAA-MM.');
	const filial = n(q.filial);
	if (!filial) throw new ErroArea(422, 'Escolha a empresa.');
	if (!(await filiais.liberada(req, filial))) throw new ErroArea(404, 'Empresa não encontrada.');
	const [empresa] = await b.consultar(`SELECT FILIAL filial, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome, TRIM(CNPJ) cnpj, TRIM(ESTADO) uf, TRIM(REGIME_TRIBUT) regime FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial });
	if (!empresa) throw new ErroArea(404, 'Empresa não encontrada.');

	const simples = regras.ehSimples(empresa.regime);
	const ctx = { filial, ano: n(mes.slice(0, 4)), mesNumero: n(mes.slice(5, 7)), de: `${mes}-01`, ate: regras.ultimoDia(mes) };
	const [p368, p383, p163, p1074, p1076] = await Promise.all(['368.01', '383.01', '163.01', '1074.01', '1076.01'].map((c) => pode(c)));
	const bloqueado = (codigo) => ({ bloqueado: true, codigo });
	const [docs, fiscal, contribuicoes, competencia, comPisCofins, vencimentos, fechamento, guias] = await Promise.all([
		p368 ? documentos(req, ctx) : null,
		p383 ? geracoesFiscal(ctx) : null,
		p383 ? geracoesContribuicoes(req, ctx) : null,
		p163 ? consultarOpcional(`SELECT STATUS situacao, ${DATA('DATA_ENCERRAMENTO')} encerrada_em FROM ${PRI()}.contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :ano AND COMPETENCIA = :mesNumero LIMIT 1`, ctx) : null,
		temPisCofins(ctx.ate),
		vencimentosIcms(filial),
		p1074 ? require('../fechamento_fiscal').lerLinha(ctx) : null,
		p1076 ? require('../contador_guia/consulta').doMes({ filial, mes }) : null,
	]);
	const quando = { mes, hoje };
	const transmitido = (linhas) => !!linhas && linhas.some((l) => l.situacao === 'T');
	const neutro = (texto, nome = 'Não se aplica') => ({ situacao: 'NEUTRO', situacao_nome: nome, texto });
	const blocoContribuicoes = () => {
		if (!p383) return bloqueado('383.01');
		if (contribuicoes === null) return neutro('Só aparece para quem tem liberadas todas as empresas deste CNPJ', 'Sem acesso');
		if (!contribuicoes.length && simples) return neutro('Não se aplica ao Simples Nacional');
		if (!contribuicoes.length && !comPisCofins) return neutro('Não há PIS/COFINS neste mês');
		return regras.situacaoSped(contribuicoes, quando);
	};
	return {
		mes, hoje, mes_atual: hoje.slice(0, 7) === mes, empresa: { ...empresa, filial, simples },
		blocos: {
			documentos: p368 ? docs : bloqueado('368.01'),
			sped_fiscal: p383 ? regras.situacaoSped(fiscal, { ...quando, simples }) : bloqueado('383.01'),
			sped_contribuicoes: blocoContribuicoes(),
			competencia: p163 ? regras.situacaoCompetencia(competencia[0], quando) : bloqueado('163.01'),
			fechamento: p1074 ? regras.situacaoFechamento(fechamento, quando) : bloqueado('1074.01'),
		},
		prazos: regras.prazos({ ...quando, simples, temPisCofins: comPisCofins, vencimentos, feito: { sped_contribuicoes: transmitido(contribuicoes), sped_fiscal: transmitido(fiscal) } })
			.map((p) => comGuia(p, guias)),
	};
}

module.exports = { montar, ErroArea, regras };
