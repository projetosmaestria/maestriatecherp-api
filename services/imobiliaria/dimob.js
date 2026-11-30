const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/dimob_filtros');
const geracao = require('./imposto_renda_geracao');

/*
 * Imobiliária > Imposto de renda > Consulta Dimob (SAX desktop: IMOBILIARIA/forms_consulta/u_consultaDimob.pas, consultas
 * de data_module/u_dm_dimob.dfm e a alteração de valores de forms_cadastro/u_alteracaoMvtoIrpf.pas — versão do develop
 * corrigida no commit 857458853). Só regras, sem HTTP.
 *
 * Um registro por par proprietário × locatário de uma locação no ano (principal.mvto_irpf_cnpj, gravado pela geração do
 * movimento na Consulta imposto de renda). Os meses do par são as linhas de mvto_irpf_dimob do ano, empresa, proprietário e
 * locação com o locatário do par — e também as de outro locatário que não tem par próprio (ex.: os meses normais de uma
 * locação cujo par ficou com a empresa porque ela assumiu o I.R. em algum mês), como a sqlConsultaDimob do desktop.
 * Detalhes do mês (pela ligação gravada na geração): recebimentos (sqlAluguelDimob), taxa de administração
 * (sqlTaxaDimob) e imposto (sqlImpostoDimob). Notas fiscais de serviço do proprietário no ano (sqlNotasNf) e as notas do
 * mês (sqlConsNotas). Alterar valores do mês: os 6 valores de mvto_irpf_dimob (u_alteracaoMvtoIrpf).
 *
 * Empresas liberadas ao usuário (Colaboradores > Liberação de filial): par de empresa não liberada não aparece (404); as
 * notas fiscais são só das empresas liberadas.
 */

class ErroDimob extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'bloqueado' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const PRI = () => `\`${bancoEmpresa.prefixo()}_principal\``;
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;
const consultar = (sql, replacements = {}, opcoes = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });
const n = (v) => Number(v) || 0;
// HISTORICO/OBSERVACAO podem vir como BLOB gravado pelo desktop em latin1
const t = (v) => (v === undefined || v === null ? '' : Buffer.isBuffer(v) ? v.toString('latin1') : String(v)).trim();
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) && x > 0 ? x : 0; };
const listaIds = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter((x) => x > 0))];
const nomeValido = (v) => (/[\p{L}\p{N}]/u.test(t(v)) ? t(v) : '');
const dataSql = filtros.dataSql;
const MESES = ['', 'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const pad = (x) => String(x).padStart(2, '0');
const fimDoMes = (ano, mes) => `${ano}-${pad(mes)}-${pad(new Date(ano, mes, 0).getDate())}`;

function condicaoFilial(acesso = {}, coluna = 'CN.LIG_ID_FILIAL') {
	const lista = acesso.filiais;
	if (!Array.isArray(lista)) return '';
	return lista.length ? ` AND ${coluna} IN (${lista.map(n).join(',')})` : ' AND 1 = 0';
}

/* ---------------------------------------------------------------------------------------------------------------
 * Listagem
 * ------------------------------------------------------------------------------------------------------------- */

const CAMPOS = () => `CN.ID_CONTROLE id, CN.LIG_ID_FILIAL filial, ${filtros.SQL.empresa()} empresa_nome, CN.EXERCICIO ano, CN.EXERCICIO_IR exercicio_ir,
	CN.LIG_ID_PROPRIETARIO proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_razao, TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.CNPJ) proprietario_documento,
	CN.LIG_ID_LOCATARIO locatario, TRIM(C.NOME) locatario_razao, TRIM(C.APELIDO) locatario_apelido, TRIM(C.CPF) locatario_documento,
	CN.LIG_ID_LOCACAO locacao, CN.LIG_ID_IMOVEL imovel, TRIM(B.NUMERO) imovel_nome,
	${filtros.SQL.meses()} meses, ${filtros.SQL.aluguelDimob()} total_aluguel_dimob, ${filtros.SQL.taxaDimob()} total_taxa_dimob, ${filtros.SQL.irDimob()} total_ir_dimob,
	${filtros.SQL.baseInforme()} total_base_informe, ${filtros.SQL.taxaInforme()} total_taxa_informe, ${filtros.SQL.irInforme()} total_ir_informe,
	${filtros.SQL.empresaAssume()} empresa_assume, ${filtros.SQL.outroLocatario()} outro_locatario`;

function normalizar(r) {
	const filial = n(r.filial);
	return {
		id: n(r.id), filial, empresa_nome: filial ? t(r.empresa_nome) || `Empresa ${filial}` : 'Sem empresa', ano: n(r.ano), exercicio_ir: n(r.exercicio_ir) || n(r.ano) + 1,
		proprietario: n(r.proprietario),
		proprietario_nome: nomeValido(r.proprietario_razao) || nomeValido(r.proprietario_fantasia) || (n(r.proprietario) ? `Fornecedor ${n(r.proprietario)}` : ''),
		proprietario_fantasia: nomeValido(r.proprietario_fantasia), proprietario_documento: t(r.proprietario_documento),
		locatario: n(r.locatario),
		locatario_nome: nomeValido(r.locatario_razao) || nomeValido(r.locatario_apelido) || (n(r.locatario) ? `Cliente ${n(r.locatario)}` : ''),
		locatario_apelido: nomeValido(r.locatario_apelido), locatario_documento: t(r.locatario_documento),
		locacao: n(r.locacao), imovel: n(r.imovel), imovel_nome: t(r.imovel_nome),
		meses: n(r.meses), total_aluguel_dimob: centavos(r.total_aluguel_dimob), total_taxa_dimob: centavos(r.total_taxa_dimob),
		total_ir_dimob: centavos(r.total_ir_dimob), total_base_informe: centavos(r.total_base_informe), total_taxa_informe: centavos(r.total_taxa_informe),
		total_ir_informe: centavos(r.total_ir_informe), empresa_assume: n(r.empresa_assume), outro_locatario: n(r.outro_locatario),
		...Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('col_'))),
	};
}

const ORDENACOES = {
	id: 'CN.ID_CONTROLE',
	filial: 'CN.LIG_ID_FILIAL',
	ano: 'CN.EXERCICIO',
	proprietario: 'F.RAZAO_SOCIAL',
	locatario: 'C.NOME',
	imovel: 'B.NUMERO',
	locacao: 'CN.LIG_ID_LOCACAO',
	meses: 'meses',
	total_aluguel_dimob: 'total_aluguel_dimob',
	total_taxa_dimob: 'total_taxa_dimob',
	total_ir_dimob: 'total_ir_dimob',
	total_base_informe: 'total_base_informe',
	total_taxa_informe: 'total_taxa_informe',
	total_ir_informe: 'total_ir_informe',
};

/** ORDER BY pedida; sem ordem, a do desktop: proprietário e locatário pelo nome. */
function ordenacao(ordemPedida, extras = []) {
	const padrao = 'F.RAZAO_SOCIAL, C.NOME, CN.LIG_ID_LOCACAO';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, ${padrao}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

const anoDe = (q) => (inteiro(q.ano) >= 1900 && inteiro(q.ano) <= 2999 ? inteiro(q.ano) : 0);

/** Condição da listagem. q: { texto, ano, filial, proprietario, locatario, imovel, ids, avancado }. */
function condicao(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const where = ['CN.ID_CONTROLE > 0'];
	const repl = {};
	const cf = condicaoFilial(acesso);
	if (cf) where.push(cf.replace(/^\s*AND\s+/i, ''));
	if (anoDe(q)) { where.push('CN.EXERCICIO = :ano'); repl.ano = anoDe(q); }
	if (inteiro(q.filial)) { where.push('CN.LIG_ID_FILIAL = :filial'); repl.filial = inteiro(q.filial); }
	if (inteiro(q.proprietario)) { where.push('CN.LIG_ID_PROPRIETARIO = :prop'); repl.prop = inteiro(q.proprietario); }
	if (inteiro(q.locatario)) { where.push('CN.LIG_ID_LOCATARIO = :locatario'); repl.locatario = inteiro(q.locatario); }
	if (inteiro(q.imovel)) { where.push('CN.LIG_ID_IMOVEL = :imovel'); repl.imovel = inteiro(q.imovel); }
	if (q.ids !== undefined && q.ids !== '') {
		const ids = listaIds(q.ids);
		where.push(ids.length ? `CN.ID_CONTROLE IN (${ids.join(',')})` : '1 = 0');
	}
	const texto = t(q.texto).slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['F.RAZAO_SOCIAL LIKE :texto', 'F.NOME_FANTASIA LIKE :texto', 'F.CNPJ LIKE :texto', 'C.NOME LIKE :texto', 'C.APELIDO LIKE :texto',
			'C.CPF LIKE :texto', 'B.NUMERO LIKE :texto'];
		if (/^\d+$/.test(texto)) {
			busca.unshift('CN.LIG_ID_PROPRIETARIO = :numero', 'CN.LIG_ID_LOCATARIO = :numero', 'CN.LIG_ID_LOCACAO = :numero');
			repl.numero = Number(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroDimob('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { sql: where.join(' AND '), repl };
}

/** Listagem com contagem, totais, colunas escolhidas, ordem e página. */
async function listar(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const c = condicao(q, { permitido, acesso });
	const from = filtros.FROM(anoDe(q));
	const [tot] = await consultar(`SELECT COUNT(*) total, SUM(${filtros.SQL.aluguelDimob()}) aluguel_dimob, SUM(${filtros.SQL.taxaDimob()}) taxa_dimob,
		SUM(${filtros.SQL.irDimob()}) ir_dimob, SUM(${filtros.SQL.baseInforme()}) base_informe, SUM(${filtros.SQL.taxaInforme()}) taxa_informe,
		SUM(${filtros.SQL.irInforme()}) ir_informe, COUNT(DISTINCT CN.LIG_ID_PROPRIETARIO) proprietarios FROM ${from} WHERE ${c.sql}`, c.repl);
	const resposta = {
		total: n(tot.total),
		totais: {
			proprietarios: n(tot.proprietarios), aluguel_dimob: centavos(tot.aluguel_dimob), taxa_dimob: centavos(tot.taxa_dimob), ir_dimob: centavos(tot.ir_dimob),
			base_informe: centavos(tot.base_informe), taxa_informe: centavos(tot.taxa_informe), ir_informe: centavos(tot.ir_informe),
		},
	};
	if (q.somente_total === '1' || q.somente_total === 1) return resposta;
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((k) => catalogo[k].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS()} ${colunasGrid.selectExtra(catalogo, extras)} FROM ${from}
		WHERE ${c.sql} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, c.repl);
	return { ...resposta, data: linhas.map(normalizar) };
}

/** Par pelo número, só se o usuário o vê; ErroDimob 'nao_encontrado' (404) se não. */
async function lerOuFalhar(id, acesso = {}) {
	const codigo = inteiro(id);
	const [r0] = codigo ? await consultar('SELECT EXERCICIO ano FROM mvto_irpf_cnpj WHERE ID_CONTROLE = :id', { id: codigo }) : [];
	const c = condicao({ ids: String(codigo || 0) }, { acesso });
	const [r] = r0 ? await consultar(`SELECT ${CAMPOS()} FROM ${filtros.FROM(n(r0.ano))} WHERE ${c.sql}`, c.repl) : [];
	if (!r) throw new ErroDimob('nao_encontrado', 'Registro da Dimob não encontrado (pode ter sido gerado de novo, excluído ou ser de uma empresa não liberada para você).');
	return normalizar(r);
}

/* ---------------------------------------------------------------------------------------------------------------
 * Meses do par e detalhes de um mês
 * ------------------------------------------------------------------------------------------------------------- */

/** Linhas do movimento do par (sqlConsultaDimob): do locatário do par e de outro locatário sem par próprio. */
async function meses(id, acesso = {}) {
	const r = await lerOuFalhar(id, acesso);
	const linhas = await consultar(`SELECT a.ID_CONTROLE id, a.COMPETENCIA competencia, a.LIG_ID_LOCATARIO locatario, TRIM(c.NOME) locatario_nome,
			a.LIG_ID_IMOVEL imovel, TRIM(b.NUMERO) imovel_nome, a.BASE_CALCULO base_informe, a.VALOR_TAXA taxa_informe, a.VALOR_IR ir_informe,
			a.VALOR_ALUGUEL_DIMOB aluguel_dimob, a.VALOR_TAXA_DIMOB taxa_dimob, a.VALOR_IR_DIMOB ir_dimob, a.EMPRESA_ASSUME empresa_assume,
			a.MES_INFORME mes_informe, a.OBSERVACAO observacao, ${dataSql('a.DATA_CADASTRO')} data_cadastro
		FROM mvto_irpf_dimob a
		LEFT JOIN boxes b ON b.ID_BOX = a.LIG_ID_IMOVEL
		LEFT JOIN ${filtros.publico()}.cad_clie c ON c.CODIGO = a.LIG_ID_LOCATARIO
		WHERE a.EXERCICIO = :ano AND a.LIG_ID_FILIAL = :filial AND a.LIG_ID_PROPRIETARIO = :prop AND a.LIG_ID_LOCACAO = :loc
		  AND (a.LIG_ID_LOCATARIO = :locatario OR NOT EXISTS (SELECT 1 FROM mvto_irpf_cnpj c2 WHERE c2.EXERCICIO = a.EXERCICIO
			AND c2.LIG_ID_FILIAL = a.LIG_ID_FILIAL AND c2.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO AND c2.LIG_ID_LOCACAO = a.LIG_ID_LOCACAO
			AND c2.LIG_ID_LOCATARIO = a.LIG_ID_LOCATARIO))
		ORDER BY a.LIG_ID_LOCACAO, a.COMPETENCIA, a.ID_CONTROLE`, { ano: r.ano, filial: r.filial, prop: r.proprietario, loc: r.locacao, locatario: r.locatario });
	return {
		registro: r,
		data: linhas.map((l) => ({
			id: n(l.id), competencia: n(l.competencia), mes: MESES[n(l.competencia)] || '', locatario: n(l.locatario), locatario_nome: t(l.locatario_nome),
			outro_locatario: n(l.locatario) !== r.locatario, imovel: n(l.imovel), imovel_nome: t(l.imovel_nome),
			aluguel_dimob: centavos(l.aluguel_dimob), taxa_dimob: centavos(l.taxa_dimob), ir_dimob: centavos(l.ir_dimob),
			base_informe: centavos(l.base_informe), taxa_informe: centavos(l.taxa_informe), ir_informe: centavos(l.ir_informe),
			empresa_assume: t(l.empresa_assume).toUpperCase() === 'S' ? 'S' : 'N', mes_informe: n(l.mes_informe), observacao: t(l.observacao),
			data_cadastro: l.data_cadastro || '',
		})),
	};
}

/** A linha do mês, só se for um dos meses do par (o par é o que o usuário vê). */
async function linhaDoMes(id, idMes, acesso = {}) {
	const m = await meses(id, acesso);
	const linha = m.data.find((x) => x.id === inteiro(idMes));
	if (!linha) throw new ErroDimob('nao_encontrado', 'Mês do movimento não encontrado neste registro (o movimento pode ter sido gerado de novo).');
	return { registro: m.registro, linha };
}

/** Recebimentos do mês (sqlAluguelDimob): os títulos a receber ligados à linha pela geração. */
async function recebimentos(id, idMes, acesso = {}) {
	const { registro, linha } = await linhaDoMes(id, idMes, acesso);
	const linhas = await consultar(`SELECT DISTINCT r.FILIAL filial, pp.LIG_CODIGO_CT_RECEB titulo, pp.LIG_ID_ORDEM_LOCACAO ordem_locacao, pp.DECIMO decimo,
			r.DOCUMENTO documento, r.PARCIAL parcial, a.TIPO_LANCAMENTO tipo, a.VALOR_ALUGUEL valor_aluguel, a.VALOR_DESCONTO valor_desconto,
			co.VALOR_UTILIZADO valor_utilizado, ${dataSql('r.DATA_PGTO')} data_pgto, a.OBSERVACAO observacao, a.VALOR valor
		FROM ${PRI()}.locacao_ct_receb pp
		LEFT JOIN ${FIN()}.ct_receb r ON r.CODIGO = pp.LIG_CODIGO_CT_RECEB
		INNER JOIN ${PRI()}.mvto_locacoes a ON a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO
		LEFT JOIN ${PRI()}.contabil_mvto_baixa co ON co.LIG_CODIGO_CT_RECEB = pp.LIG_CODIGO_CT_RECEB AND co.TIPO_LANCAMENTO = a.TIPO_LANCAMENTO
		WHERE pp.ANO_DIMOB = :ano AND pp.LIG_ID_MVTO_DIMOB = :idMes AND a.ID_CONTROLE = pp.LIG_ID_MVTO_LOCA
		  AND a.LIG_ID_PROPRIETARIO = pp.LIG_ID_PROPRIETARIO AND a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO AND a.DECIMO = pp.DECIMO
		ORDER BY r.DATA_PGTO, pp.LIG_CODIGO_CT_RECEB`, { ano: registro.ano, idMes: linha.id });
	return {
		mes: linha,
		data: linhas.map((l) => ({
			filial: n(l.filial), titulo: n(l.titulo), documento: t(l.documento), ordem_locacao: n(l.ordem_locacao), decimo: t(l.decimo) === 'S' ? 'S' : 'N',
			parcial: t(l.parcial) === 'S' ? 'S' : 'N', tipo: t(l.tipo), valor_aluguel: centavos(l.valor_aluguel), valor_desconto: centavos(l.valor_desconto),
			valor_utilizado: centavos(l.valor_utilizado), valor: centavos(l.valor), data_pgto: l.data_pgto || '', observacao: t(l.observacao),
		})),
	};
}

/** Taxa de administração do mês (sqlTaxaDimob): os pagamentos ao proprietário ligados à linha. */
async function taxa(id, idMes, acesso = {}) {
	const { registro, linha } = await linhaDoMes(id, idMes, acesso);
	const linhas = await consultar(`SELECT p.FILIAL filial, a.LIG_ID_IMOVEL imovel, a.LIG_ID_ORDEM_ADM ordem_repasse, ${dataSql('p.DATA_PGTO')} data_pgto,
			a.VALOR valor, pp.LIG_CODIGO_CT_PAGAR titulo, p.DOCUMENTO documento, a.OBSERVACAO observacao
		FROM ${PRI()}.contrato_adm_ct_pagar pp
		INNER JOIN ${FIN()}.ct_pagar p ON p.CODIGO = pp.LIG_CODIGO_CT_PAGAR
		INNER JOIN ${PRI()}.prenota_servico pre ON pre.ID = pp.LIG_ID_PRENOTA
		LEFT JOIN ${PRI()}.mvto_contrato_adm a ON a.LIG_ID_PRENOTA = pp.LIG_ID_PRENOTA
		LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
		WHERE pp.LIG_CODIGO_CT_PAGAR <> 0 AND pp.ANO_DIMOB = :ano AND a.LIG_ID_MVTO_DIMOB = :idMes AND a.LIG_ID_PROPRIETARIO = :prop
		  AND a.LIG_ID_LOCACAO = :loc AND a.TIPO_LANCAMENTO = 'TA' AND p.FILIAL = lo.LIG_ID_FILIAL AND a.LIG_ID_ORDEM_ADM = pp.LIG_ID_ORDEM_ADM
		  AND p.FORNECEDOR = a.LIG_ID_PROPRIETARIO
		ORDER BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, lo.LIG_ID_LOCATARIO, p.DATA_PGTO`,
	{ ano: registro.ano, idMes: linha.id, prop: registro.proprietario, loc: registro.locacao });
	return {
		mes: linha,
		data: linhas.map((l) => ({
			filial: n(l.filial), titulo: n(l.titulo), documento: t(l.documento), ordem_repasse: n(l.ordem_repasse), imovel: n(l.imovel),
			valor: centavos(l.valor), data_pgto: l.data_pgto || '', observacao: t(l.observacao),
		})),
	};
}

/** Imposto do mês (sqlImpostoDimob): os lançamentos de I.R. da locação ligados à linha e o título do locatário. */
async function imposto(id, idMes, acesso = {}) {
	const { registro, linha } = await linhaDoMes(id, idMes, acesso);
	const linhas = await consultar(`SELECT p.FILIAL filial, a.LIG_ID_LOCACAO locacao, a.LIG_ID_IMOVEL imovel, a.VALOR valor, a.VALOR_ORIGINAL valor_original,
			a.BASE_CALCULO_IR base_calculo, a.DECIMO decimo, a.OBSERVACAO observacao, pp.LIG_CODIGO_CT_RECEB titulo, p.DOCUMENTO documento,
			${dataSql('p.DATA_PGTO')} data_pgto
		FROM ${PRI()}.locacao_ct_receb pp
		INNER JOIN ${FIN()}.ct_receb p ON p.CODIGO = pp.LIG_CODIGO_CT_RECEB
		INNER JOIN ${PRI()}.mvto_locacoes a ON a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO
		INNER JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
		WHERE pp.LIG_CODIGO_CT_RECEB <> 0 AND a.ANO_DIMOB = :ano AND a.LIG_ID_MVTO_DIMOB = :idMes AND a.TIPO_LANCAMENTO = 'IR'
		  AND a.LIG_ID_PROPRIETARIO = pp.LIG_ID_PROPRIETARIO AND a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO AND a.DECIMO = pp.DECIMO
		  AND p.CLIENTE = lo.LIG_ID_LOCATARIO AND p.FILIAL = lo.LIG_ID_FILIAL
		ORDER BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, p.DATA_PGTO`, { ano: registro.ano, idMes: linha.id });
	return {
		mes: linha,
		data: linhas.map((l) => ({
			filial: n(l.filial), titulo: n(l.titulo), documento: t(l.documento), locacao: n(l.locacao), imovel: n(l.imovel), valor: centavos(l.valor),
			valor_original: centavos(l.valor_original), base_calculo: centavos(l.base_calculo), decimo: t(l.decimo) === 'S' ? 'S' : 'N',
			data_pgto: l.data_pgto || '', observacao: t(l.observacao),
		})),
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Notas fiscais de serviço do proprietário no ano (sqlNotasNf) e as notas do mês (sqlConsNotas)
 * ------------------------------------------------------------------------------------------------------------- */

async function notas(id, acesso = {}) {
	const r = await lerOuFalhar(id, acesso);
	const linhas = await consultar(`SELECT a.CODIGO_CLI_FOR cliente, b.LIG_ID_PROPRIETARIO proprietario, DATE_FORMAT(a.DATA_SAIDA_ENTRADA, '%m/%Y') mes_ano,
			MIN(${dataSql('a.DATA_SAIDA_ENTRADA')}) data, COUNT(DISTINCT a.CODIGO) notas, SUM(a.TOTAL_SERVICOS) servicos, SUM(b.TOTAL_REPASSE) repasse,
			SUM(b.TOTAL_ALUGUEL) aluguel, SUM(b.TOTAL_EXTRA) extra, SUM(b.TOTAL_DESCONTO) desconto, SUM(b.TOTAL_OUTROS) outros, SUM(b.VALOR_IRRF) irrf,
			SUM(b.VALOR_PIS) pis, SUM(b.VALOR_COFINS) cofins, SUM(b.VALOR_CSLL) csll
		FROM ${PRI()}.cad_nf a
		INNER JOIN ${PRI()}.prenota_servico b ON b.LIG_CODIGO_NF = a.CODIGO
		WHERE a.TOTAL_SERVICOS > 0 AND a.DATA_SAIDA_ENTRADA BETWEEN :ini AND :fim AND b.LIG_ID_PROPRIETARIO = :prop${condicaoFilial(acesso, 'a.FILIAL')}
		GROUP BY a.CODIGO_CLI_FOR, b.LIG_ID_PROPRIETARIO, DATE_FORMAT(a.DATA_SAIDA_ENTRADA, '%Y%m')
		ORDER BY DATE_FORMAT(a.DATA_SAIDA_ENTRADA, '%Y%m'), a.CODIGO_CLI_FOR`,
	{ ini: `${r.ano}-01-01`, fim: `${r.ano}-12-31 23:59:59`, prop: r.proprietario });
	return {
		registro: r,
		data: linhas.map((l) => ({
			cliente: n(l.cliente), proprietario: n(l.proprietario), mes_ano: t(l.mes_ano), data: l.data || '', notas: n(l.notas),
			servicos: centavos(l.servicos), repasse: centavos(l.repasse), aluguel: centavos(l.aluguel), extra: centavos(l.extra), desconto: centavos(l.desconto),
			outros: centavos(l.outros), irrf: centavos(l.irrf), pis: centavos(l.pis), cofins: centavos(l.cofins), csll: centavos(l.csll),
		})),
	};
}

/** Notas do mês de uma linha de notas (cliente da nota + mês). q: { cliente, mes: 'AAAA-MM' }. */
async function notasDoMes(id, acesso = {}, q = {}) {
	const r = await lerOuFalhar(id, acesso);
	const cliente = inteiro(q.cliente);
	const m = /^(\d{4})-(\d{2})$/.exec(t(q.mes));
	if (!cliente || !m || n(m[1]) !== r.ano || n(m[2]) < 1 || n(m[2]) > 12) throw new ErroDimob('invalido', 'Informe o cliente e o mês (AAAA-MM) do ano do registro.');
	const linhas = await consultar(`SELECT DISTINCT a.CODIGO codigo, CONCAT(TRIM(s.NOME), '-', a.NUMERO_NF) documento, ${dataSql('a.DATA_SAIDA_ENTRADA')} data,
			a.TOTAL_NF total_nf, a.TOTAL_SERVICOS servicos, a.IRRF irrf, a.PIS_DEST pis, a.COFINS_DEST cofins, a.CSLL_DEST csll, a.FILIAL filial
		FROM ${PRI()}.cad_nf a
		INNER JOIN ${PRI()}.prenota_servico b ON b.LIG_CODIGO_NF = a.CODIGO
		JOIN ${PRI()}.series s ON s.FILIAL = a.FILIAL AND s.CODIGO = a.SERIE
		WHERE a.CODIGO_CLI_FOR = :cliente AND a.DATA_SAIDA_ENTRADA BETWEEN :ini AND :fim${condicaoFilial(acesso, 'a.FILIAL')}
		ORDER BY a.DATA_SAIDA_ENTRADA, a.CODIGO`, { cliente, ini: `${m[1]}-${m[2]}-01`, fim: `${fimDoMes(n(m[1]), n(m[2]))} 23:59:59` });
	return {
		data: linhas.map((l) => ({
			codigo: n(l.codigo), documento: t(l.documento), data: l.data || '', filial: n(l.filial), total_nf: centavos(l.total_nf), servicos: centavos(l.servicos),
			irrf: centavos(l.irrf), pis: centavos(l.pis), cofins: centavos(l.cofins), csll: centavos(l.csll),
		})),
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Alterar os valores de um mês (u_alteracaoMvtoIrpf)
 * ------------------------------------------------------------------------------------------------------------- */

const VALORES = [
	['valor_aluguel_dimob', 'VALOR_ALUGUEL_DIMOB', 'Aluguel (Dimob)'],
	['valor_taxa_dimob', 'VALOR_TAXA_DIMOB', 'Taxa de administração (Dimob)'],
	['valor_ir_dimob', 'VALOR_IR_DIMOB', 'I.R. (Dimob)'],
	['base_calculo', 'BASE_CALCULO', 'Rendimento bruto (informe)'],
	['valor_taxa', 'VALOR_TAXA', 'Taxa de administração (informe)'],
	['valor_ir', 'VALOR_IR', 'I.R. retido (informe)'],
];

/** Converte "1.234,56" / "1234.56" / número; null se inválido. */
function valor(v) {
	if (v === undefined || v === null || v === '') return null;
	if (typeof v === 'number') return Number.isFinite(v) ? v : null;
	const s = String(v).trim();
	const x = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
	return Number.isFinite(x) ? x : null;
}

/**
 * Grava os 6 valores do mês. Devolve { registro, antes, depois } (linhas do mês). Erros: 'invalido' (422) com a lista,
 * 'nao_encontrado' (404), 'bloqueado' (409) com uma geração da empresa/ano em andamento.
 */
async function alterarMes(id, idMes, dados = {}, acesso = {}) {
	const { registro, linha } = await linhaDoMes(id, idMes, acesso);
	const erros = [];
	const novo = {};
	for (const [campo, , rotulo] of VALORES) {
		const v = valor(dados[campo]);
		if (v === null) erros.push(`Informe ${rotulo.toLowerCase()} (número).`);
		else if (v < 0) erros.push(`${rotulo} não pode ser negativo.`);
		else if (v > 99999999.99) erros.push(`${rotulo} acima do limite (99.999.999,99).`);
		else novo[campo] = centavos(v);
	}
	if (erros.length) throw new ErroDimob('invalido', erros.join(' '), { erros });
	if (await geracao.geracaoEmAndamento(registro.filial, registro.ano)) {
		throw new ErroDimob('bloqueado', `A geração do movimento de ${registro.ano} da empresa ${registro.filial} está em andamento. Tente de novo quando ela terminar.`);
	}
	const antes = { valor_aluguel_dimob: linha.aluguel_dimob, valor_taxa_dimob: linha.taxa_dimob, valor_ir_dimob: linha.ir_dimob,
		base_calculo: linha.base_informe, valor_taxa: linha.taxa_informe, valor_ir: linha.ir_informe };
	await principal.query(`UPDATE mvto_irpf_dimob SET ${VALORES.map(([c, col]) => `${col} = :${c}`).join(', ')} WHERE ID_CONTROLE = :id`,
		{ replacements: { ...novo, id: linha.id } });
	return { registro, mes: linha, antes, depois: novo };
}

const descrever = (r) => `${r.proprietario} - ${r.proprietario_nome} × ${r.locatario} - ${r.locatario_nome} · locação ${r.locacao} · ${r.ano}`;

module.exports = {
	ErroDimob, listar, lerOuFalhar, meses, recebimentos, taxa, imposto, notas, notasDoMes, alterarMes, descrever, VALORES, MESES,
	_interno: { condicao, ordenacao, normalizar, valor, linhaDoMes },
};
