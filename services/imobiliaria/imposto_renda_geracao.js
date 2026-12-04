const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Imobiliária > Imposto de renda > Consulta imposto de renda: geração do movimento Dimob / informe de rendimentos do ano
 * (SAX desktop: IMOBILIARIA/forms_consulta/u_consultaOrdensIrpf.pas, GerarMovimentoGeral e FuncaoCorrigirLigacoes, com
 * as consultas e gravações de data_module/u_dm_IrpfImobiliaria.pas — versão do develop corrigida no commit d3486bd16).
 * Só regras, sem HTTP. O desktop continua usando os mesmos dados: grava as mesmas tabelas e as mesmas marcas.
 *
 * Escopo (como os botões do desktop): o ano inteiro da empresa da ordem; um proprietário ("Gerar Mvto Dimob" com o
 * proprietário, ou "Gerar todos os movimentos do proprietário" do quadro Proprietários × Locatários); ou um par
 * proprietário × locação ("Gerar movimento do proprietário e locatário").
 *
 * Passos (tudo numa transação: erro = nada muda; trava GET_LOCK por empresa + ano para não rodar duas ao mesmo tempo):
 *   1) Limpar (LimparDimobMvtoLocacao_MvtoRepasse): apaga mvto_irpf_dimob e mvto_irpf_cnpj do ano/escopo e zera as marcas
 *      ANO_DIMOB/LIG_ID_MVTO_DIMOB do ano em mvto_locacoes, mvto_contrato_adm, locacao_ct_receb, contrato_adm_ct_pagar
 *      (e contabil_mvto_baixa);
 *   2) Pares do ano (qryGeral): proprietário/locação/imóvel/locatário com aluguel faturado no ano (ordens de aluguel) ou
 *      repasse pago no ano (ct_pagar das ordens de repasse); na Dimob da própria imobiliária (proprietário "empresa", ver
 *      abaixo), também as locações de aluguéis não repassados (REPASSAR = N) com recebimento pago no ano;
 *   3) Para cada par × 12 meses:
 *        - base Dimob pelos recebimentos pagos no mês (qryBaseDimob): aluguel - desconto do recebimento quitado
 *          (SALDO_RECEBER <= 0), faturamento (F/FT) pelo VALOR; pula recebimento de outro locatário, já declarado em ano
 *          anterior ou de outra locação (os pulados mantêm a marca que tinham);
 *        - taxa Dimob (TA pago no mês) e IR do locatário (qryIRlocatario): IR com valor zero = "empresa assume" — a linha
 *          do mês sai em nome da empresa (cliente com o CNPJ da empresa) e o locatário volta ao da locação no mês seguinte;
 *        - informe de rendimentos pelos pagamentos ao proprietário no mês (qryBasePagos): base (RA/RF/RR/RFF/RRR), taxa
 *          (TA) e IR (IR, que também é o IR da Dimob);
 *        - grava mvto_irpf_dimob se algum valor ≠ 0 e marca os recebimentos somados e os pagamentos com o ano e a linha;
 *   4) Um mvto_irpf_cnpj por par (empresa + proprietário + locação) que teve linha no ano.
 *
 * Proprietário "empresa" (regra da Ingá no desktop: CNPJ 79.157.889/0001-75 → proprietário 1): o proprietário com o CNPJ
 * da empresa da ordem. A linha dele declara os aluguéis não repassados (REPASSAR = N) dos outros proprietários, sem taxa
 * e com a base do informe igual à da Dimob; os pagamentos do proprietário original não recebem a marca dessa linha.
 * No desktop o CNPJ e o código 1 estavam fixos; aqui são os do cadastro (na Ingá: o mesmo CNPJ e o código 1).
 *
 * Modo simulação (`simular: true`): calcula tudo e devolve as linhas que seriam gravadas, sem gravar nada (para conferir
 * com o desktop numa base que não pode ser alterada). As marcas do ano/escopo que a geração apagaria são tratadas como
 * apagadas e as marcas que a própria geração faria ficam em memória.
 *
 * Diferenças de propósito em relação ao desktop (todas no relatório da tarefa):
 *   - "Gerar todos" também gera a linha da empresa com os aluguéis não repassados (o desktop só gerava com o proprietário 1
 *     informado, e a geração do ano apagava essas linhas);
 *   - EMPRESA_ASSUME volta a "N" a cada mês, como o locatário (o desktop levava o "S" para os meses sem recebimento);
 *   - na geração de um par, apaga as linhas do par pela locação, sem filtrar o locatário (o desktop não apagava os meses
 *     "empresa assume", gravados com o locatário da empresa, e eles ficavam em dobro).
 */

class ErroGeracao extends Error {
	/** tipo: 'invalido' | 'bloqueado' | 'nao_encontrado' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const PRI = () => `\`${bancoEmpresa.prefixo()}_principal\``;
const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;
const n = (v) => Number(v) || 0;
// Textos do banco; HISTORICO de ct_receb/ct_pagar é BLOB gravado pelo desktop em latin1
const t = (v) => (v === undefined || v === null ? '' : Buffer.isBuffer(v) ? v.toString('latin1') : String(v));
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pad = (x) => String(x).padStart(2, '0');
const fimDoMes = (ano, mes) => `${ano}-${pad(mes)}-${pad(new Date(ano, mes, 0).getDate())}`;
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Trava da geração (e de Corrigir ligações) de uma empresa + ano: uma de cada vez. */
const nomeTrava = (filial, ano) => `irpf_${bancoEmpresa.prefixo()}_${n(filial)}_${n(ano)}`.slice(0, 64);
// Gerações em andamento neste processo (a trava do MySQL vale entre processos)
const emAndamento = new Set();

/** Acesso ao banco, dentro da transação quando houver. */
function banco(transaction) {
	const op = transaction ? { transaction } : {};
	return {
		consultar: (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, ...op }),
		executar: (sql, replacements = {}) => principal.query(sql, { replacements, ...op }),
		inserir: async (sql, replacements = {}) => {
			const [id] = await principal.query(sql, { replacements, type: QueryTypes.INSERT, ...op });
			return n(id);
		},
	};
}

/** Linhas afetadas de um UPDATE/DELETE (o retorno do mysql2 varia com o tipo de comando). */
function afetadas(resultado) {
	const r = Array.isArray(resultado) ? resultado[1] !== undefined ? resultado[1] : resultado[0] : resultado;
	if (r && typeof r === 'object' && r.affectedRows !== undefined) return n(r.affectedRows);
	if (r && typeof r === 'object' && r.changedRows !== undefined) return n(r.changedRows);
	return n(r);
}

/**
 * CNPJ da empresa da ordem, o proprietário "empresa" (fornecedor com o mesmo CNPJ, o menor código) e o cliente "empresa"
 * (IDEmpresaNoCadCliente: cliente ativo com o CNPJ como CPF), usado nos meses em que a empresa assume o IR.
 */
async function dadosDaEmpresa(db, filial) {
	const [e] = await db.consultar(`SELECT TRIM(CNPJ) cnpj FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: n(filial) });
	const cnpj = e ? t(e.cnpj).trim() : '';
	let proprietario = 0;
	let cliente = 0;
	if (cnpj) {
		const [f] = await db.consultar(`SELECT MIN(CODIGO) c FROM ${PUB()}.cad_forn WHERE TRIM(CNPJ) = :cnpj`, { cnpj });
		proprietario = f ? n(f.c) : 0;
		const [c] = await db.consultar(`SELECT CODIGO c FROM ${PUB()}.cad_clie WHERE ATIVO = 'S' AND CPF = :cnpj ORDER BY CODIGO LIMIT 1`, { cnpj });
		cliente = c ? n(c.c) : 0;
	}
	return { cnpj, proprietario, cliente };
}

/** Condição do escopo sobre o proprietário do movimento (a Dimob da empresa inclui os aluguéis não repassados). */
function condicaoProprietario(alias, escopo, empresa, repl, sufixo = '') {
	if (!escopo.proprietario) return '';
	repl[`prop${sufixo}`] = escopo.proprietario;
	if (empresa.proprietario && escopo.proprietario === empresa.proprietario) return ` AND (${alias}.LIG_ID_PROPRIETARIO = :prop${sufixo} OR ${alias}.REPASSAR = 'N')`;
	return ` AND ${alias}.LIG_ID_PROPRIETARIO = :prop${sufixo}`;
}

/* ---------------------------------------------------------------------------------------------------------------
 * 1) Limpar o ano/escopo (LimparDimobMvtoLocacao_MvtoRepasse)
 * ------------------------------------------------------------------------------------------------------------- */

/** Condição das linhas de mvto_irpf_dimob / mvto_irpf_cnpj apagadas pela geração. */
function condicaoMovimento(ordem, escopo, repl) {
	repl.ano = ordem.ano;
	repl.filial = ordem.filial;
	let c = 'EXERCICIO = :ano AND LIG_ID_FILIAL = :filial';
	if (escopo.proprietario) { c += ' AND LIG_ID_PROPRIETARIO = :prop'; repl.prop = escopo.proprietario; }
	// Par proprietário × locação: pela locação (o locatário dos meses "empresa assume" é a empresa)
	if (escopo.locacao) { c += ' AND LIG_ID_LOCACAO = :loc'; repl.loc = escopo.locacao; } else if (escopo.locatario) {
		c += ' AND LIG_ID_LOCATARIO = :locatario';
		repl.locatario = escopo.locatario;
	}
	return c;
}

async function limpar(db, ordem, escopo, empresa) {
	const r = {};
	const repl = {};
	const cond = condicaoMovimento(ordem, escopo, repl);
	r.mvto_irpf_dimob = afetadas(await db.executar(`DELETE FROM ${PRI()}.mvto_irpf_dimob WHERE ${cond}`, repl));
	r.mvto_irpf_cnpj = afetadas(await db.executar(`DELETE FROM ${PRI()}.mvto_irpf_cnpj WHERE ${cond}`, repl));

	const base = { ano: ordem.ano, filial: ordem.filial };
	const imovelLocacao = (alias, rp) => {
		let s = '';
		if (escopo.imovel) { s += ` AND ${alias}.LIG_ID_IMOVEL = :imovel`; rp.imovel = escopo.imovel; }
		if (escopo.locacao) { s += ` AND ${alias}.LIG_ID_LOCACAO = :loc`; rp.loc = escopo.locacao; }
		return s;
	};
	// mvto_locacoes
	let rp = { ...base };
	r.mvto_locacoes = afetadas(await db.executar(`UPDATE ${PRI()}.mvto_locacoes m LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = m.LIG_ID_LOCACAO
		SET m.ANO_DIMOB = 0, m.LIG_ID_MVTO_DIMOB = 0
		WHERE m.ANO_DIMOB = :ano AND lo.LIG_ID_FILIAL = :filial${condicaoProprietario('m', escopo, empresa, rp)}${imovelLocacao('m', rp)}`, rp));
	// mvto_contrato_adm (sem a regra da empresa, como o desktop)
	rp = { ...base };
	r.mvto_contrato_adm = afetadas(await db.executar(`UPDATE ${PRI()}.mvto_contrato_adm m LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = m.LIG_ID_LOCACAO
		SET m.ANO_DIMOB = 0, m.LIG_ID_MVTO_DIMOB = 0
		WHERE m.ANO_DIMOB = :ano AND lo.LIG_ID_FILIAL = :filial${escopo.proprietario ? ' AND m.LIG_ID_PROPRIETARIO = :prop' : ''}${imovelLocacao('m', rp)}`,
	escopo.proprietario ? { ...rp, prop: escopo.proprietario } : rp));
	// locacao_ct_receb
	rp = { ...base };
	r.locacao_ct_receb = afetadas(await db.executar(`UPDATE ${PRI()}.locacao_ct_receb pp
		LEFT JOIN ${PRI()}.mvto_locacoes m ON m.ID_CONTROLE = pp.LIG_ID_MVTO_LOCA
		LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = m.LIG_ID_LOCACAO
		SET pp.ANO_DIMOB = 0, pp.LIG_ID_MVTO_DIMOB = 0
		WHERE pp.ANO_DIMOB = :ano AND lo.LIG_ID_FILIAL = :filial${condicaoProprietario('m', escopo, empresa, rp)}${imovelLocacao('m', rp)}`, rp));
	// contrato_adm_ct_pagar (pela pré-nota; como o desktop, sem o filtro do imóvel)
	rp = { ...base };
	let s = '';
	if (escopo.proprietario) { s += ' AND b.LIG_ID_PROPRIETARIO = :prop'; rp.prop = escopo.proprietario; }
	if (escopo.locacao) { s += ' AND m.LIG_ID_LOCACAO = :loc'; rp.loc = escopo.locacao; }
	r.contrato_adm_ct_pagar = afetadas(await db.executar(`UPDATE ${PRI()}.contrato_adm_ct_pagar a
		LEFT JOIN ${PRI()}.mvto_contrato_adm m ON m.LIG_ID_PRENOTA = a.LIG_ID_PRENOTA
		LEFT JOIN ${PRI()}.prenota_servico b ON b.ID = a.LIG_ID_PRENOTA
		SET a.ANO_DIMOB = 0, a.LIG_ID_MVTO_DIMOB = 0
		WHERE a.ANO_DIMOB = :ano AND b.LIG_ID_FILIAL = :filial${s}`, rp));
	// contabil_mvto_baixa (baixas parciais marcadas por versões antigas do desktop)
	const [coluna] = await db.consultar(`SELECT 1 x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${bancoEmpresa.prefixo()}_principal'
		AND TABLE_NAME = 'contabil_mvto_baixa' AND COLUMN_NAME = 'ANO_DIMOB'`);
	if (coluna) {
		rp = { ...base, ini: `${ordem.ano}-01-01`, fim: `${ordem.ano}-12-31` };
		let f = '';
		if (escopo.proprietario) { f += ' AND pp.LIG_ID_PROPRIETARIO = :prop'; rp.prop = escopo.proprietario; }
		if (escopo.imovel) { f += ' AND a.LIG_ID_IMOVEL = :imovel'; rp.imovel = escopo.imovel; }
		if (escopo.locacao) { f += ' AND a.LIG_ID_LOCACAO = :loc'; rp.loc = escopo.locacao; }
		if (escopo.locatario) { f += ' AND lo.LIG_ID_LOCATARIO = :locatario'; rp.locatario = escopo.locatario; }
		r.contabil_mvto_baixa = afetadas(await db.executar(`UPDATE ${PRI()}.contabil_mvto_baixa co
			JOIN (SELECT DISTINCT a.TIPO_LANCAMENTO tipo, pp.LIG_CODIGO_CT_RECEB receb
				FROM ${PRI()}.locacao_ct_receb pp
				JOIN ${FIN()}.ct_receb p ON p.CODIGO = pp.LIG_CODIGO_CT_RECEB
				JOIN ${PRI()}.mvto_locacoes a ON a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO
				JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
				JOIN ${PRI()}.contabil_mvto_baixa c2 ON c2.LIG_CODIGO_CT_RECEB = pp.LIG_CODIGO_CT_RECEB
				WHERE pp.LIG_CODIGO_CT_RECEB <> 0 AND p.DATA_PGTO BETWEEN :ini AND :fim AND p.FILIAL = :filial${f}
				  AND a.ID_CONTROLE = pp.LIG_ID_MVTO_LOCA AND a.LIG_ID_PROPRIETARIO = pp.LIG_ID_PROPRIETARIO AND a.DECIMO = pp.DECIMO
				  AND p.CLIENTE = lo.LIG_ID_LOCATARIO AND lo.LIG_ID_FILIAL = p.FILIAL AND COALESCE(c2.VALOR_UTILIZADO, 0) <> 0) x
			  ON x.receb = co.LIG_CODIGO_CT_RECEB AND x.tipo = co.TIPO_LANCAMENTO
			SET co.ANO_DIMOB = 0, co.LIG_ID_MVTO_DIMOB = 0
			WHERE co.ANO_DIMOB = :ano`, rp));
	}
	return r;
}

/* ---------------------------------------------------------------------------------------------------------------
 * 2) Pares do ano (qryGeral)
 * ------------------------------------------------------------------------------------------------------------- */

function sqlGeral(ordem, escopo, empresa, comEmpresa) {
	const repl = { ini: `${ordem.ano}-01-01`, fim: `${ordem.ano}-12-31`, filial: ordem.filial };
	const filtros = (aProp, aLoc) => {
		let s = '';
		if (escopo.proprietario) { s += ` AND ${aProp} = :prop`; repl.prop = escopo.proprietario; }
		if (escopo.locatario) { s += ' AND lo.LIG_ID_LOCATARIO = :locatario'; repl.locatario = escopo.locatario; }
		if (escopo.locacao) { s += ` AND ${aLoc}.LIG_ID_LOCACAO = :loc`; repl.loc = escopo.locacao; }
		if (escopo.imovel) { s += ` AND ${aLoc}.LIG_ID_IMOVEL = :imovel`; repl.imovel = escopo.imovel; }
		return s;
	};
	// Aluguel faturado no ano (ordens de aluguel)
	let sql = `SELECT o.LIG_ID_FILIAL AS FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, lo.LIG_ID_LOCATARIO, f.CNPJ
		FROM ${PRI()}.mvto_locacoes a
		JOIN ${PRI()}.ordens_locacao_parcelas o ON o.ID_ORDEM = a.LIG_ID_ORDEM
		LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
		JOIN ${PUB()}.cad_forn f ON f.CODIGO = a.LIG_ID_PROPRIETARIO
		WHERE a.LIG_ID_ORDEM > 0 AND o.DATA_FATURAMENTO BETWEEN :ini AND :fim AND o.LIG_ID_FILIAL = :filial${filtros('a.LIG_ID_PROPRIETARIO', 'a')}`;
	// Repasse pago no ano (títulos a pagar das ordens de repasse)
	sql += `
		UNION DISTINCT
		SELECT DISTINCT p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, lo.LIG_ID_LOCATARIO, f.CNPJ
		FROM ${PRI()}.contrato_adm_ct_pagar pp
		INNER JOIN ${FIN()}.ct_pagar p ON p.CODIGO = pp.LIG_CODIGO_CT_PAGAR
		INNER JOIN ${PRI()}.prenota_servico pre ON pre.ID = pp.LIG_ID_PRENOTA
		INNER JOIN ${PRI()}.mvto_contrato_adm a ON a.LIG_ID_PRENOTA = pp.LIG_ID_PRENOTA
		LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
		JOIN ${PUB()}.cad_forn f ON f.CODIGO = a.LIG_ID_PROPRIETARIO
		WHERE pp.LIG_CODIGO_CT_PAGAR <> 0 AND p.DATA_PGTO BETWEEN :ini AND :fim
		  AND a.LIG_ID_PROPRIETARIO = pre.LIG_ID_PROPRIETARIO AND a.LIG_ID_ORDEM_ADM = pp.LIG_ID_ORDEM_ADM
		  AND p.FORNECEDOR = a.LIG_ID_PROPRIETARIO AND p.FILIAL = lo.LIG_ID_FILIAL AND p.FILIAL = :filial${filtros('pre.LIG_ID_PROPRIETARIO', 'a')}`;
	// Dimob da empresa: aluguéis não repassados dos outros proprietários, com recebimento pago no ano (só lançamentos de
	// aluguel: P, F, FT e R; locação só com extras ou I.R. não repassados não entra, senão o I.R. sairia duas vezes)
	if (comEmpresa) {
		repl.propEmpresa = empresa.proprietario;
		let s = '';
		if (escopo.locatario) s += ' AND lo.LIG_ID_LOCATARIO = :locatario';
		if (escopo.locacao) s += ' AND a.LIG_ID_LOCACAO = :loc';
		if (escopo.imovel) s += ' AND a.LIG_ID_IMOVEL = :imovel';
		sql += `
		UNION DISTINCT
		SELECT DISTINCT p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, lo.LIG_ID_LOCATARIO, f.CNPJ
		FROM ${PRI()}.mvto_locacoes a
		JOIN ${PRI()}.locacao_ct_receb pp ON pp.LIG_ID_MVTO_LOCA = a.ID_CONTROLE
		JOIN ${FIN()}.ct_receb p ON p.CODIGO = pp.LIG_CODIGO_CT_RECEB
		LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
		JOIN ${PUB()}.cad_forn f ON f.CODIGO = :propEmpresa
		WHERE a.LIG_ID_ORDEM > 0 AND a.REPASSAR = 'N' AND a.LIG_ID_PROPRIETARIO <> :propEmpresa
		  AND a.TIPO_LANCAMENTO IN ('P', 'F', 'FT', 'R')
		  AND p.DATA_PGTO BETWEEN :ini AND :fim AND p.FILIAL = :filial${s}`;
	}
	sql += ' ORDER BY 1, 2, 3, 4, 5, 6';
	return { sql, repl };
}

/* ---------------------------------------------------------------------------------------------------------------
 * 3) Movimento de um par em um mês
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * Marca do movimento da locação (LIG_ID_MVTO_DIMOB) como a geração a vê: na gravação, a do banco (já limpa no passo 1 e
 * com as marcas feitas nesta geração); na simulação, as do ano/escopo contam como limpas e as feitas nesta geração vêm de
 * `marcadas` (ID_CONTROLE do mvto_locacoes → proprietário e REPASSAR).
 */
function marcaDoMovimento(ctx, marcadas) {
	const base = 'COALESCE(a.LIG_ID_MVTO_DIMOB, 0)';
	if (!ctx.simular) return base;
	const rp = ctx.limpeza.repl;
	const ids = [...marcadas.keys()];
	const limpa = `(a.ANO_DIMOB = ${n(rp.ano)} AND lo.LIG_ID_FILIAL = ${n(rp.filial)}${ctx.limpeza.condicao('a')})`;
	return `IF(${ids.length ? `a.ID_CONTROLE IN (${ids.join(',')})` : '0'}, 1, IF(${limpa}, 0, ${base}))`;
}

/** Condição do escopo da limpeza do mvto_locacoes (para a simulação), com os valores já no SQL. */
function condicaoLimpeza(ordem, escopo, empresa) {
	return {
		repl: { ano: ordem.ano, filial: ordem.filial },
		condicao: (alias) => {
			let s = '';
			if (escopo.proprietario) {
				s += empresa.proprietario && escopo.proprietario === empresa.proprietario
					? ` AND (${alias}.LIG_ID_PROPRIETARIO = ${n(escopo.proprietario)} OR ${alias}.REPASSAR = 'N')`
					: ` AND ${alias}.LIG_ID_PROPRIETARIO = ${n(escopo.proprietario)}`;
			}
			if (escopo.imovel) s += ` AND ${alias}.LIG_ID_IMOVEL = ${n(escopo.imovel)}`;
			if (escopo.locacao) s += ` AND ${alias}.LIG_ID_LOCACAO = ${n(escopo.locacao)}`;
			return s;
		},
	};
}

/** Recebimentos pagos no mês (qryBaseDimob), na ordem do desktop. */
async function baseDimob(ctx, par, mes) {
	const ini = `${ctx.ordem.ano}-${pad(mes)}-01`;
	const fim = fimDoMes(ctx.ordem.ano, mes);
	const chave = `${par.prop}|${par.locacao}|${par.imovel}`;
	const marcadas = ctx.marcadas.get(chave) || new Map();
	const repl = { fim, ini, prop: par.prop, loc: par.locacao, imovel: par.imovel, filial: par.filial };
	let filtro;
	if (par.daEmpresa) {
		// HISTORICO é BLOB em latin1: o nome é comparado nos mesmos bytes (o desktop manda o texto em latin1)
		filtro = "AND a.REPASSAR = 'N' AND p.HISTORICO LIKE CONVERT(:historico USING latin1)";
		repl.historico = `%${par.nomeProp}%`;
	} else {
		filtro = "AND a.REPASSAR = 'S' AND p.DOCUMENTO LIKE :documento";
		repl.documento = `%${par.prop}%`;
	}
	const marca = marcaDoMovimento(ctx, marcadas);
	return ctx.db.consultar(`SELECT DISTINCT p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, a.LIG_ID_ORDEM, a.VALOR, a.VALOR_ALUGUEL,
			a.VALOR_DESCONTO, a.TIPO_LANCAMENTO, a.REPASSAR, a.DECIMO, pp.LIG_CODIGO_CT_RECEB, pp.LIG_ID_MVTO_LOCA, lo.LIG_ID_LOCATARIO,
			p.DATA_PGTO, p.DOCUMENTO, p.HISTORICO,
			COALESCE((SELECT SUM(y.VALOR) FROM ${PRI()}.locacao_ct_receb x
				LEFT JOIN ${FIN()}.ct_receb y ON y.CODIGO = x.LIG_CODIGO_CT_RECEB
				WHERE x.LIG_ID_MVTO_LOCA = a.ID_CONTROLE AND y.AGRUP_ORIGEM = 0
				  AND ((y.DATA_PGTO > :fim OR y.DATA_PGTO = '0000-00-00') OR y.VALOR_PAGO = 0)), 0) AS SALDO_RECEBER
		FROM ${PRI()}.mvto_locacoes a
		LEFT OUTER JOIN ${PRI()}.locacao_ct_receb pp ON pp.LIG_ID_MVTO_LOCA = a.ID_CONTROLE
		LEFT OUTER JOIN ${FIN()}.ct_receb p ON p.CODIGO = pp.LIG_CODIGO_CT_RECEB
		INNER JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
		WHERE pp.LIG_CODIGO_CT_RECEB <> 0 AND pp.LIG_ID_PROPRIETARIO = :prop AND a.LIG_ID_PROPRIETARIO = :prop
		  AND a.TIPO_LANCAMENTO IN ('P', 'IR', 'EX', 'R', 'FT', 'F') AND p.DATA_PGTO BETWEEN :ini AND :fim
		  AND a.LIG_ID_LOCACAO = :loc AND a.LIG_ID_IMOVEL = :imovel AND p.FILIAL = :filial AND p.AGRUP_ORIGEM = 0
		  AND a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO AND p.CLIENTE = lo.LIG_ID_LOCATARIO AND lo.LIG_ID_FILIAL = p.FILIAL
		  AND ${marca} = 0 AND a.DECIMO = pp.DECIMO ${filtro}
		GROUP BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, a.LIG_ID_ORDEM, a.TIPO_LANCAMENTO, DATE_FORMAT(p.DATA_PGTO, '%y/%m'), a.DECIMO
		ORDER BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, a.LIG_ID_ORDEM, a.TIPO_LANCAMENTO, p.DATA_PGTO`, repl);
}

/** Ano Dimob da ligação do recebimento com o locatário da locação (null: o recebimento não é do locatário). */
async function anoDaLigacao(ctx, l) {
	const [x] = await ctx.db.consultar(`SELECT pp.ANO_DIMOB ano FROM ${PRI()}.locacao_ct_receb pp
		JOIN ${FIN()}.ct_receb r ON r.CODIGO = pp.LIG_CODIGO_CT_RECEB
		WHERE pp.LIG_ID_MVTO_LOCA = :m AND pp.LIG_CODIGO_CT_RECEB = :c AND r.CLIENTE = :cli ORDER BY pp.ID_LIGACAO LIMIT 1`,
	{ m: n(l.LIG_ID_MVTO_LOCA), c: n(l.LIG_CODIGO_CT_RECEB), cli: n(l.LIG_ID_LOCATARIO) });
	return x ? n(x.ano) : null;
}

/** Taxa de administração paga ao proprietário no mês (a "taxa Dimob"). */
async function taxaDimob(ctx, par, mes) {
	const linhas = await ctx.db.consultar(`SELECT a.VALOR FROM ${PRI()}.contrato_adm_ct_pagar pp
		INNER JOIN ${FIN()}.ct_pagar p ON p.CODIGO = pp.LIG_CODIGO_CT_PAGAR
		INNER JOIN ${PRI()}.mvto_contrato_adm a ON a.LIG_ID_ORDEM_ADM = pp.LIG_ID_ORDEM_ADM
		WHERE pp.LIG_CODIGO_CT_PAGAR <> 0 AND pp.BAIXA_PARCIAL = 'N' AND p.DATA_PGTO BETWEEN :ini AND :fim
		  AND a.LIG_ID_PROPRIETARIO = :prop AND a.LIG_ID_LOCACAO = :loc AND a.LIG_ID_IMOVEL = :imovel
		  AND a.TIPO_LANCAMENTO = 'TA' AND a.DEFINITIVO = 'S' AND p.FILIAL = :filial
		GROUP BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, DATE_FORMAT(p.DATA_PGTO, '%y/%m'), a.DECIMO`,
	{ ini: `${ctx.ordem.ano}-${pad(mes)}-01`, fim: fimDoMes(ctx.ordem.ano, mes), prop: par.prop, loc: par.locacao, imovel: par.imovel, filial: par.filial });
	return linhas.reduce((s, l) => s + n(l.VALOR), 0);
}

/** IR do locatário no mês (qryIRlocatario): IR com valor zero = a empresa assume. */
async function irLocatario(ctx, par, mes) {
	const chave = `${par.prop}|${par.locacao}|${par.imovel}`;
	const marca = marcaDoMovimento(ctx, ctx.marcadas.get(chave) || new Map());
	return ctx.db.consultar(`SELECT DISTINCT p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, a.VALOR, a.VALOR_ORIGINAL, a.DECIMO,
			${marca} AS LIG_ID_MVTO_DIMOB
		FROM ${PRI()}.locacao_ct_receb pp
		LEFT JOIN ${FIN()}.ct_receb p ON p.CODIGO = pp.LIG_CODIGO_CT_RECEB
		LEFT JOIN ${PRI()}.mvto_locacoes a ON a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO
		LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
		WHERE pp.LIG_CODIGO_CT_RECEB <> 0 AND pp.BAIXA_PARCIAL = 'N' AND a.TIPO_LANCAMENTO = 'IR'
		  AND p.DATA_PGTO BETWEEN :ini AND :fim AND pp.LIG_ID_PROPRIETARIO = :prop AND a.LIG_ID_LOCACAO = :loc
		  AND a.LIG_ID_IMOVEL = :imovel AND p.FILIAL = :filial AND a.LIG_ID_PROPRIETARIO = pp.LIG_ID_PROPRIETARIO
		  AND a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO AND lo.LIG_ID_LOCATARIO = p.CLIENTE AND lo.LIG_ID_FILIAL = p.FILIAL
		GROUP BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, a.DECIMO
		ORDER BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, p.DATA_PGTO`,
	{ ini: `${ctx.ordem.ano}-${pad(mes)}-01`, fim: fimDoMes(ctx.ordem.ano, mes), prop: par.prop, loc: par.locacao, imovel: par.imovel, filial: par.filial });
}

/** Pagamentos ao proprietário no mês (qryBasePagos): base, taxa e IR do informe de rendimentos. */
async function basePagos(ctx, par, mes) {
	return ctx.db.consultar(`SELECT DISTINCT p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, a.LIG_ID_ORDEM_ADM, p.PARCIAL, a.VALOR,
			a.VALOR_ALUGUEL, a.VALOR_DESCONTO, (a.VALOR_ALUGUEL - a.VALOR_DESCONTO) AS ALUGUEL_LIQUIDO, a.BASE_CALCULO_IR, a.TIPO_LANCAMENTO,
			a.LIG_CODIGO_CT_RECEB_GERADOR, pp.LIG_ID_MVTO_DIMOB, pp.LIG_CODIGO_CT_PAGAR, p.VALOR_PAGO, p.DATA_PGTO, lo.LIG_ID_LOCATARIO,
			p.DOCUMENTO, p.HISTORICO
		FROM ${PRI()}.mvto_contrato_adm a
		JOIN ${PRI()}.contrato_adm_ct_pagar pp ON pp.LIG_ID_PRENOTA = a.LIG_ID_PRENOTA AND pp.LIG_ID_ORDEM_ADM = a.LIG_ID_ORDEM_ADM
		LEFT OUTER JOIN ${FIN()}.ct_pagar p ON p.CODIGO = pp.LIG_CODIGO_CT_PAGAR
		LEFT OUTER JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
		LEFT OUTER JOIN ${PRI()}.contabil_mvto_baixa co ON co.LIG_CODIGO_CT_RECEB = a.LIG_CODIGO_CT_RECEB_GERADOR
		WHERE a.LIG_ID_PROPRIETARIO > 0 AND a.TIPO_LANCAMENTO IN ('RA', 'IR', 'RR', 'RF', 'RFF', 'RRR', 'RE', 'REE', 'TA')
		  AND p.DATA_PGTO BETWEEN :ini AND :fim AND a.LIG_ID_PROPRIETARIO = :prop AND a.LIG_ID_LOCACAO = :loc
		  AND a.LIG_ID_IMOVEL = :imovel AND p.FILIAL = :filial
		ORDER BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, a.LIG_ID_ORDEM_ADM, a.TIPO_LANCAMENTO, p.DATA_PGTO`,
	{ ini: `${ctx.ordem.ano}-${pad(mes)}-01`, fim: fimDoMes(ctx.ordem.ano, mes), prop: par.prop, loc: par.locacao, imovel: par.imovel, filial: par.filial });
}

/**
 * Um mês de um par: os valores da linha (ou null se tudo zero), o locatário da linha e os recebimentos/pagamentos a marcar.
 * Regras de GerarMovimentoGeral (laço "for xCompetencia := 1 to 12").
 */
async function calcularMes(ctx, par, mes) {
	let locatario = par.locatario;
	let empresaAssume = 'N';
	let aluguelDimob = 0;
	let taxaDimobMes = 0;
	let observacao = '';
	const pulados = new Set();

	const recebimentos = await baseDimob(ctx, par, mes);
	if (recebimentos.length) {
		for (let i = 0; i < recebimentos.length; i++) {
			const l = recebimentos[i];
			const ano = await anoDaLigacao(ctx, l);
			// Recebimento que não é do locatário, já declarado em ano anterior ou de outra locação: pulado (mantém a marca)
			if (ano === null || (ano < ctx.ordem.ano && ano !== 0)
				|| n(l.LIG_ID_LOCACAO) !== par.locacao || n(l.LIG_ID_PROPRIETARIO) !== par.prop || n(l.LIG_ID_IMOVEL) !== par.imovel) {
				pulados.add(i);
				continue;
			}
			const tipo = t(l.TIPO_LANCAMENTO).toUpperCase();
			if (['E', 'X', 'IR'].includes(tipo)) continue;
			observacao = t(l.HISTORICO);
			if (tipo === 'FT' || tipo === 'F') aluguelDimob += n(l.VALOR);
			else if (n(l.SALDO_RECEBER) <= 0) aluguelDimob += n(l.VALOR_ALUGUEL) - n(l.VALOR_DESCONTO);
		}
		// Taxa da Dimob: zero na linha da empresa
		if (!par.daEmpresa) taxaDimobMes = await taxaDimob(ctx, par, mes);
		// IR do locatário: valor zero = a empresa assume (a linha do mês sai em nome da empresa)
		for (const l of await irLocatario(ctx, par, mes)) {
			if (n(l.LIG_ID_LOCACAO) !== par.locacao || n(l.LIG_ID_IMOVEL) !== par.imovel) continue;
			if (n(l.LIG_ID_MVTO_DIMOB) !== 0) continue;
			if (n(l.VALOR) === 0) {
				empresaAssume = 'S';
				locatario = ctx.empresa.cliente;
			}
		}
	}

	// Informe de rendimentos: pagamentos ao proprietário no mês
	const pagamentos = await basePagos(ctx, par, mes);
	let baseInforme = 0;
	let taxaInforme = 0;
	let irInforme = 0;
	let irDimob = 0;
	let mesInforme = 0;
	for (const l of pagamentos) {
		if (n(l.LIG_ID_LOCACAO) !== par.locacao || n(l.LIG_ID_PROPRIETARIO) !== par.prop || n(l.LIG_ID_IMOVEL) !== par.imovel) continue;
		const tipo = t(l.TIPO_LANCAMENTO).toUpperCase();
		if (tipo === 'RE' || tipo === 'REE') continue;
		if (['RA', 'RF', 'RR', 'RFF', 'RRR'].includes(tipo)) {
			if (n(l.VALOR_ALUGUEL) === 0 || tipo === 'RF' || tipo === 'RFF') baseInforme += n(l.VALOR);
			else baseInforme += n(l.VALOR_ALUGUEL) - n(l.VALOR_DESCONTO);
		} else if (tipo === 'TA') {
			taxaInforme += n(l.VALOR);
		} else if (tipo === 'IR') {
			irInforme += n(l.VALOR);
			irDimob += n(l.VALOR);
			if (n(l.VALOR) > 0) mesInforme = mes;
		}
		if (!observacao) observacao = t(l.HISTORICO);
	}

	// Linha da empresa: o informe é o da Dimob, só com o aluguel. O I.R. foi retido do proprietário original e sai na linha
	// dele; repetido aqui, sairia duas vezes (e criaria linhas da empresa só com I.R., sem aluguel)
	if (par.daEmpresa) {
		baseInforme = aluguelDimob;
		irDimob = 0;
		irInforme = 0;
		taxaInforme = taxaDimobMes;
	}
	if ((irInforme + baseInforme + taxaInforme + irDimob + aluguelDimob + taxaDimobMes) === 0) {
		return { linha: null, recebimentos, pulados, pagamentos, locatario, empresaAssume };
	}
	// Fora da linha da empresa, a taxa da Dimob é a do informe
	if (!par.daEmpresa) taxaDimobMes = taxaInforme;
	return {
		linha: {
			filial: par.filial, exercicio: ctx.ordem.ano, competencia: mes, locatario, proprietario: par.xProp, locacao: par.locacao,
			imovel: par.imovel, mes_informe: mesInforme, empresa_assume: empresaAssume,
			valor_ir: centavos(irInforme), base_calculo: centavos(baseInforme), valor_taxa: centavos(taxaInforme),
			valor_ir_dimob: centavos(irDimob), valor_aluguel_dimob: centavos(aluguelDimob), valor_taxa_dimob: centavos(taxaDimobMes),
			observacao: observacao || 'sem recebimento e pagamento',
		},
		recebimentos, pulados, pagamentos, locatario, empresaAssume,
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Gravação da linha e marcas (GravarMovimentoGeral + AtualizarMvtoLocacao_MvtoRepasse)
 * ------------------------------------------------------------------------------------------------------------- */

async function gravarLinha(ctx, l) {
	if (ctx.simular) return --ctx.idSimulado;
	return ctx.db.inserir(`INSERT INTO ${PRI()}.mvto_irpf_dimob (LIG_ID_FILIAL, EXERCICIO, COMPETENCIA, LIG_ID_PROPRIETARIO, LIG_ID_LOCACAO, LIG_ID_IMOVEL,
			LIG_ID_LOCATARIO, MES_INFORME, BASE_CALCULO, VALOR_IR, VALOR_TAXA, DATA_CADASTRO, EMPRESA_ASSUME, OBSERVACAO, VALOR_ALUGUEL_DIMOB,
			VALOR_IR_DIMOB, VALOR_TAXA_DIMOB)
		VALUES (:filial, :exercicio, :competencia, :proprietario, :locacao, :imovel, :locatario, :mes_informe, :base_calculo, :valor_ir, :valor_taxa,
			:data, :empresa_assume, :observacao, :valor_aluguel_dimob, :valor_ir_dimob, :valor_taxa_dimob)`, { ...l, data: ctx.data });
}

/** Marca os recebimentos somados (não pulados e quitados) e, fora da linha da empresa, os pagamentos com o ano e a linha. */
async function marcar(ctx, par, mes, r, idLinha) {
	const chave = `${par.prop}|${par.locacao}|${par.imovel}`;
	if (!ctx.marcadas.has(chave)) ctx.marcadas.set(chave, new Map());
	for (let i = 0; i < r.recebimentos.length; i++) {
		const l = r.recebimentos[i];
		if (n(l.SALDO_RECEBER) > 0 || r.pulados.has(i)) continue;
		const rr = { ano: ctx.ordem.ano, id: idLinha, ordem: n(l.LIG_ID_ORDEM), prop: n(l.LIG_ID_PROPRIETARIO), receb: n(l.LIG_CODIGO_CT_RECEB), decimo: t(l.DECIMO) };
		const rm = { ano: ctx.ordem.ano, id: idLinha, ordem: n(l.LIG_ID_ORDEM), prop: n(l.LIG_ID_PROPRIETARIO), loc: n(l.LIG_ID_LOCACAO), imovel: n(l.LIG_ID_IMOVEL), decimo: t(l.DECIMO) };
		const ondeMvto = 'LIG_ID_ORDEM = :ordem AND LIG_ID_PROPRIETARIO = :prop AND LIG_ID_LOCACAO = :loc AND LIG_ID_IMOVEL = :imovel AND DECIMO = :decimo';
		if (ctx.simular) {
			const ids = await ctx.db.consultar(`SELECT ID_CONTROLE id, LIG_ID_PROPRIETARIO p, REPASSAR r FROM ${PRI()}.mvto_locacoes WHERE ${ondeMvto}`, rm);
			ids.forEach((x) => ctx.marcadas.get(chave).set(n(x.id), { prop: n(x.p), repassar: t(x.r).toUpperCase() }));
			const [c] = await ctx.db.consultar(`SELECT COUNT(*) q FROM ${PRI()}.locacao_ct_receb WHERE LIG_ID_ORDEM_LOCACAO = :ordem AND LIG_ID_PROPRIETARIO = :prop
				AND LIG_CODIGO_CT_RECEB = :receb AND DECIMO = :decimo`, rr);
			ctx.marcas.locacao_ct_receb += n(c && c.q);
			ctx.marcas.mvto_locacoes += ids.length;
		} else {
			ctx.marcas.locacao_ct_receb += afetadas(await ctx.db.executar(`UPDATE ${PRI()}.locacao_ct_receb SET ANO_DIMOB = :ano, LIG_ID_MVTO_DIMOB = :id
				WHERE LIG_ID_ORDEM_LOCACAO = :ordem AND LIG_ID_PROPRIETARIO = :prop AND LIG_CODIGO_CT_RECEB = :receb AND DECIMO = :decimo`, rr));
			ctx.marcas.mvto_locacoes += afetadas(await ctx.db.executar(`UPDATE ${PRI()}.mvto_locacoes SET ANO_DIMOB = :ano, LIG_ID_MVTO_DIMOB = :id WHERE ${ondeMvto}`, rm));
		}
	}
	// Na linha da empresa os pagamentos do proprietário original não recebem a marca
	if (par.daEmpresa) return;
	for (const l of r.pagamentos) {
		const rp = { ano: ctx.ordem.ano, id: idLinha, ordem: n(l.LIG_ID_ORDEM_ADM), pagar: n(l.LIG_CODIGO_CT_PAGAR) };
		const rm = { ano: ctx.ordem.ano, id: idLinha, ordem: n(l.LIG_ID_ORDEM_ADM), prop: par.xProp, loc: par.locacao, imovel: par.imovel };
		if (ctx.simular) {
			ctx.marcas.contrato_adm_ct_pagar += 1;
			continue;
		}
		ctx.marcas.contrato_adm_ct_pagar += afetadas(await ctx.db.executar(`UPDATE ${PRI()}.contrato_adm_ct_pagar SET ANO_DIMOB = :ano, LIG_ID_MVTO_DIMOB = :id
			WHERE LIG_ID_ORDEM_ADM = :ordem AND LIG_CODIGO_CT_PAGAR = :pagar`, rp));
		ctx.marcas.mvto_contrato_adm += afetadas(await ctx.db.executar(`UPDATE ${PRI()}.mvto_contrato_adm SET ANO_DIMOB = :ano, LIG_ID_MVTO_DIMOB = :id
			WHERE LIG_ID_ORDEM_ADM = :ordem AND LIG_ID_PROPRIETARIO = :prop AND LIG_ID_LOCACAO = :loc AND LIG_ID_IMOVEL = :imovel`, rm));
	}
}

/** mvto_irpf_cnpj já gravado para empresa + proprietário + locação (na simulação: os que a limpeza não apagaria + os desta geração). */
async function temCnpj(ctx, filial, prop, locacao) {
	const chave = `${filial}|${prop}|${locacao}`;
	if (ctx.cnpjGravados.has(chave)) return true;
	if (ctx.simular) return ctx.cnpjExistentes.has(chave);
	const [x] = await ctx.db.consultar(`SELECT ID_CONTROLE FROM ${PRI()}.mvto_irpf_cnpj WHERE EXERCICIO = :ano AND LIG_ID_FILIAL = :filial
		AND LIG_ID_PROPRIETARIO = :prop AND LIG_ID_LOCACAO = :loc LIMIT 1`, { ano: ctx.ordem.ano, filial, prop, loc: locacao });
	return !!x;
}

/** Pares de mvto_irpf_cnpj que continuam depois da limpeza (simulação). */
async function cnpjQueFicam(db, ordem, escopo) {
	const linhas = await db.consultar(`SELECT LIG_ID_FILIAL f, LIG_ID_PROPRIETARIO p, LIG_ID_LOCACAO l, LIG_ID_LOCATARIO c FROM ${PRI()}.mvto_irpf_cnpj
		WHERE EXERCICIO = :ano`, { ano: ordem.ano });
	const apagada = (x) => n(x.f) === ordem.filial && (!escopo.proprietario || n(x.p) === escopo.proprietario)
		&& (escopo.locacao ? n(x.l) === escopo.locacao : !escopo.locatario || n(x.c) === escopo.locatario);
	return new Set(linhas.filter((x) => !apagada(x)).map((x) => `${n(x.f)}|${n(x.p)}|${n(x.l)}`));
}

/* ---------------------------------------------------------------------------------------------------------------
 * Geração
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * Uma passada da geração: limpa o escopo (na simulação, o que a passada anterior fez nele) e gera os pares do escopo.
 * Acumula em ctx.linhas / ctx.cnpj.
 */
async function passada(ctx, escopo, comEmpresa, opcoes, total) {
	const { db, ordem: o, empresa } = ctx;
	if (ctx.passadas) {
		// O que a passada anterior gravou no escopo desta é apagado pela limpeza desta
		const repl = {};
		condicaoMovimento(o, escopo, repl);
		const noEscopo = (x) => x.filial === o.filial && (!escopo.proprietario || x.proprietario === escopo.proprietario)
			&& (!escopo.locacao || x.locacao === escopo.locacao);
		ctx.linhas = ctx.linhas.filter((x) => !noEscopo(x));
		ctx.cnpj = ctx.cnpj.filter((x) => !noEscopo(x));
		ctx.cnpjGravados = new Set(ctx.cnpj.map((x) => `${x.filial}|${x.proprietario}|${x.locacao}`));
		if (ctx.simular) {
			const limpa = (m) => (!escopo.proprietario || m.prop === escopo.proprietario
				|| (empresa.proprietario && escopo.proprietario === empresa.proprietario && m.repassar === 'N'));
			for (const mapa of ctx.marcadas.values()) for (const [id, m] of mapa) if (limpa(m)) mapa.delete(id);
		}
	}
	ctx.passadas = (ctx.passadas || 0) + 1;
	if (!ctx.simular) ctx.limpezas.push(await limpar(db, o, escopo, empresa));

	const g = sqlGeral(o, escopo, empresa, comEmpresa);
	const pares = await db.consultar(g.sql, g.repl);
	ctx.pares += pares.length;
	ctx.nomes = ctx.nomes || new Map();
	for (let i = 0; i < pares.length; i++) {
		const r = pares[i];
		const prop = n(r.LIG_ID_PROPRIETARIO);
		if (!ctx.nomes.has(prop)) {
			const [f] = await db.consultar(`SELECT RAZAO_SOCIAL nome FROM ${PUB()}.cad_forn WHERE CODIGO = :c`, { c: prop });
			ctx.nomes.set(prop, t(f && f.nome).slice(0, 50));
		}
		const daEmpresa = !!empresa.cnpj && t(r.CNPJ).trim() === empresa.cnpj;
		const par = {
			filial: n(r.FILIAL), prop, locacao: n(r.LIG_ID_LOCACAO), imovel: n(r.LIG_ID_IMOVEL), locatario: n(r.LIG_ID_LOCATARIO),
			daEmpresa, xProp: daEmpresa && empresa.proprietario ? empresa.proprietario : prop, nomeProp: ctx.nomes.get(prop),
		};
		let gravadas = 0;
		let locatarioCnpj = par.locatario;
		for (let mes = 1; mes <= 12; mes++) {
			const r2 = await calcularMes(ctx, par, mes);
			if (!r2.linha) continue;
			if (r2.empresaAssume === 'S') locatarioCnpj = r2.locatario;
			const id = await gravarLinha(ctx, r2.linha);
			if (!id) continue;
			ctx.linhas.push({ ...r2.linha, id: ctx.simular ? 0 : id });
			gravadas++;
			await marcar(ctx, par, mes, r2, id);
		}
		if (gravadas && !(await temCnpj(ctx, par.filial, par.xProp, par.locacao))) {
			const c = { exercicio: o.ano, locacao: par.locacao, imovel: par.imovel, locatario: locatarioCnpj, proprietario: par.xProp,
				exercicio_ir: o.exercicio_ir, filial: par.filial };
			if (!ctx.simular) {
				await db.inserir(`INSERT INTO ${PRI()}.mvto_irpf_cnpj (EXERCICIO, LIG_ID_LOCACAO, LIG_ID_IMOVEL, LIG_ID_LOCATARIO, LIG_ID_PROPRIETARIO,
					DATA_CADASTRO, EXERCICIO_IR, LIG_ID_FILIAL) VALUES (:exercicio, :locacao, :imovel, :locatario, :proprietario, :data, :exercicio_ir, :filial)`,
				{ ...c, data: ctx.data });
			}
			ctx.cnpjGravados.add(`${par.filial}|${par.xProp}|${par.locacao}`);
			ctx.cnpj.push(c);
		}
		total.feito++;
		if (opcoes.aoProgresso) await opcoes.aoProgresso(i + 1, pares.length, par, ctx.passadas);
	}
}

/** Normaliza o escopo { proprietario, locatario, locacao, imovel } (0 = todos). */
function normalizarEscopo(e = {}) {
	const inteiro = (v) => Math.max(parseInt(v, 10) || 0, 0);
	return { proprietario: inteiro(e.proprietario), locatario: inteiro(e.locatario), locacao: inteiro(e.locacao), imovel: inteiro(e.imovel) };
}

/** Texto do escopo para mensagens e auditoria. */
function descreverEscopo(escopo, nomes = {}) {
	if (!escopo.proprietario && !escopo.locacao && !escopo.locatario) return 'todos os proprietários';
	const partes = [];
	if (escopo.proprietario) partes.push(`proprietário ${escopo.proprietario}${nomes.proprietario ? ` - ${nomes.proprietario}` : ''}`);
	if (escopo.locatario) partes.push(`locatário ${escopo.locatario}${nomes.locatario ? ` - ${nomes.locatario}` : ''}`);
	if (escopo.locacao) partes.push(`locação ${escopo.locacao}`);
	if (escopo.imovel) partes.push(`imóvel ${escopo.imovel}`);
	return partes.join(', ');
}

/**
 * Gera o movimento do ano da ordem. ordem: { filial, ano, exercicio_ir }; escopo: { proprietario, locatario, locacao,
 * imovel }; opcoes: { simular, aoProgresso(feito, total, par) }.
 * Devolve { linhas, cnpj, pares, limpeza, marcas, totais } — na simulação nada é gravado.
 */
async function gerar(ordem, escopoPedido = {}, opcoes = {}) {
	const escopo = normalizarEscopo(escopoPedido);
	const o = { filial: n(ordem.filial), ano: n(ordem.ano), exercicio_ir: n(ordem.exercicio_ir) || n(ordem.ano) + 1 };
	if (!o.filial || !o.ano) throw new ErroGeracao('invalido', 'Ordem sem empresa ou ano-calendário.');

	const executarGeracao = async (transaction) => {
		const db = banco(transaction);
		const empresa = await dadosDaEmpresa(db, o.filial);
		const ctx = {
			db, ordem: o, empresa, simular: !!opcoes.simular, data: hoje(), idSimulado: 0,
			marcadas: new Map(), marcas: { mvto_locacoes: 0, locacao_ct_receb: 0, mvto_contrato_adm: 0, contrato_adm_ct_pagar: 0 },
			cnpjGravados: new Set(), cnpjExistentes: new Set(), limpeza: condicaoLimpeza(o, escopo, empresa),
			linhas: [], cnpj: [], pares: 0, limpezas: [],
		};
		if (ctx.simular) ctx.cnpjExistentes = await cnpjQueFicam(db, o, escopo);
		const total = { feito: 0 };
		await passada(ctx, escopo, !!empresa.proprietario && escopo.proprietario === empresa.proprietario, opcoes, total);
		// "Todos": como o desktop gerando o ano e depois o proprietário "empresa" (os aluguéis não repassados que ela declara)
		if (!escopo.proprietario && !escopo.locacao && !escopo.locatario && !escopo.imovel && empresa.proprietario) {
			await passada(ctx, { proprietario: empresa.proprietario, locatario: 0, locacao: 0, imovel: 0 }, true, opcoes, total);
		}
		return {
			linhas: ctx.linhas, cnpj: ctx.cnpj, pares: ctx.pares, limpeza: ctx.simular ? null : ctx.limpezas, marcas: ctx.marcas,
			totais: totaisDasLinhas(ctx.linhas), empresa,
		};
	};

	if (opcoes.simular) return executarGeracao(null);

	const chave = nomeTrava(o.filial, o.ano);
	if (emAndamento.has(chave)) throw new ErroGeracao('bloqueado', `Já há uma geração do movimento de ${o.ano} da empresa ${o.filial} em andamento. Aguarde o aviso no sino.`);
	emAndamento.add(chave);
	try {
		return await principal.transaction(async (transaction) => {
			const db = banco(transaction);
			const [trava] = await db.consultar('SELECT GET_LOCK(:nome, 5) ok', { nome: chave });
			if (!trava || n(trava.ok) !== 1) throw new ErroGeracao('bloqueado', `Já há uma geração do movimento de ${o.ano} da empresa ${o.filial} em andamento (em outra sessão ou no MaestriaTech desktop). Tente de novo quando ela terminar.`);
			try {
				return await executarGeracao(transaction);
			} finally {
				await db.consultar('SELECT RELEASE_LOCK(:nome) ok', { nome: chave }).catch(() => null);
			}
		});
	} finally {
		emAndamento.delete(chave);
	}
}

/** A geração (ou Corrigir ligações) desta empresa + ano está em andamento? (neste processo ou em outra conexão) */
async function geracaoEmAndamento(filial, ano) {
	const chave = nomeTrava(filial, ano);
	if (emAndamento.has(chave)) return true;
	const [x] = await principal.query('SELECT IS_FREE_LOCK(:nome) livre', { replacements: { nome: chave }, type: QueryTypes.SELECT }).catch(() => [{ livre: 1 }]);
	return !!x && x.livre !== null && n(x.livre) === 0;
}

function totaisDasLinhas(linhas) {
	const s = { linhas: linhas.length, aluguel_dimob: 0, taxa_dimob: 0, ir_dimob: 0, base_informe: 0, ir_informe: 0, taxa_informe: 0, empresa_assume: 0 };
	const props = new Set();
	const locs = new Set();
	for (const l of linhas) {
		s.aluguel_dimob = centavos(s.aluguel_dimob + l.valor_aluguel_dimob);
		s.taxa_dimob = centavos(s.taxa_dimob + l.valor_taxa_dimob);
		s.ir_dimob = centavos(s.ir_dimob + l.valor_ir_dimob);
		s.base_informe = centavos(s.base_informe + l.base_calculo);
		s.ir_informe = centavos(s.ir_informe + l.valor_ir);
		s.taxa_informe = centavos(s.taxa_informe + l.valor_taxa);
		if (l.empresa_assume === 'S') s.empresa_assume++;
		props.add(l.proprietario);
		locs.add(`${l.filial}|${l.locacao}`);
	}
	s.proprietarios = props.size;
	s.locacoes = locs.size;
	return s;
}

/* ---------------------------------------------------------------------------------------------------------------
 * Corrigir ligações (FuncaoCorrigirLigacoes): liga os recebimentos das ordens de aluguel do ano ao movimento da locação
 * (locacao_ct_receb), pelo número da ordem no histórico do título e pelo texto do histórico na observação do movimento.
 * Versão corrigida do desktop: número da ordem como palavra inteira, histórico por parâmetro, contadores do total.
 * ------------------------------------------------------------------------------------------------------------- */

/** Código do proprietário no documento do recebimento ("x/<proprietário>/y"); 0 se não houver. */
function proprietarioDoDocumento(documento) {
	const d = t(documento);
	const p1 = d.indexOf('/');
	if (p1 < 0) return 0;
	const p2 = d.indexOf('/', p1 + 1);
	if (p2 < 0) return 0;
	const trecho = d.slice(p1 + 1, p2).trim();
	return /^\d+$/.test(trecho) ? Number(trecho) : 0;
}

async function corrigirLigacoes(ordem, { proprietario = 0, aoProgresso } = {}) {
	const o = { filial: n(ordem.filial), ano: n(ordem.ano) };
	const prop = Math.max(parseInt(proprietario, 10) || 0, 0);
	const chave = nomeTrava(o.filial, o.ano);
	if (emAndamento.has(chave)) throw new ErroGeracao('bloqueado', `Há uma geração ou correção de ${o.ano} da empresa ${o.filial} em andamento. Aguarde o aviso no sino.`);
	emAndamento.add(chave);
	try {
		return await principal.transaction(async (transaction) => {
			const db = banco(transaction);
			const [trava] = await db.consultar('SELECT GET_LOCK(:nome, 5) ok', { nome: chave });
			if (!trava || n(trava.ok) !== 1) throw new ErroGeracao('bloqueado', `Há uma geração ou correção de ${o.ano} da empresa ${o.filial} em andamento. Tente de novo quando ela terminar.`);
			try {
				const repl = { ini: `${o.ano}-01-01`, fim: `${o.ano}-12-31`, filial: o.filial };
				const ordens = await db.consultar(`SELECT DISTINCT a.LIG_ID_ORDEM ordem FROM ${PRI()}.mvto_locacoes a
						JOIN ${PRI()}.ordens_locacao_parcelas o ON o.ID_ORDEM = a.LIG_ID_ORDEM
						LEFT JOIN ${PRI()}.locacoes lo ON lo.ID_LOCACAO = a.LIG_ID_LOCACAO
						JOIN ${PUB()}.cad_forn f ON f.CODIGO = a.LIG_ID_PROPRIETARIO
						WHERE a.LIG_ID_ORDEM > 0 AND o.DATA_FATURAMENTO BETWEEN :ini AND :fim AND a.LIG_ID_PROPRIETARIO > 0
						  AND a.LIG_ID_LOCACAO > 0 AND o.LIG_ID_FILIAL = :filial
					UNION DISTINCT
					SELECT DISTINCT a.LIG_ID_ORDEM_LOCACAO FROM ${PRI()}.contrato_adm_ct_pagar pp
						INNER JOIN ${FIN()}.ct_pagar p ON p.CODIGO = pp.LIG_CODIGO_CT_PAGAR
						INNER JOIN ${PRI()}.prenota_servico pre ON pre.ID = pp.LIG_ID_PRENOTA
						INNER JOIN ${PRI()}.mvto_contrato_adm a ON a.LIG_ID_PRENOTA = pp.LIG_ID_PRENOTA
						WHERE pp.LIG_CODIGO_CT_PAGAR <> 0 AND p.DATA_PGTO BETWEEN :ini AND :fim AND a.LIG_ID_PROPRIETARIO = pre.LIG_ID_PROPRIETARIO
						  AND a.LIG_ID_ORDEM_ADM = pp.LIG_ID_ORDEM_ADM AND p.FORNECEDOR = a.LIG_ID_PROPRIETARIO AND a.LIG_ID_LOCACAO > 0
						  AND a.LIG_ID_ORDEM_LOCACAO > 0 AND p.FILIAL = :filial
					ORDER BY 1`, repl);
				const cont = { ordens: ordens.length, recebimentos: 0, inseridas: 0, atualizadas: 0, movimentos: 0 };
				for (let k = 0; k < ordens.length; k++) {
					const pOrdem = n(ordens[k].ordem);
					const recebs = await db.consultar(`SELECT CODIGO, DOCUMENTO, HISTORICO FROM ${FIN()}.ct_receb
						WHERE CODIGO > 0 AND AGRUP_ORIGEM = 0 AND HISTORICO REGEXP :padrao ORDER BY DOCUMENTO`, { padrao: `(^|[^0-9])${pOrdem}([^0-9]|$)` });
					for (const rec of recebs) {
						cont.recebimentos++;
						const propDoc = proprietarioDoDocumento(rec.DOCUMENTO);
						const rm = { ordem: pOrdem, obs: `%${t(rec.HISTORICO).slice(0, 200)}%` };
						let f = '';
						if (propDoc) { f += ' AND m.LIG_ID_PROPRIETARIO = :propDoc'; rm.propDoc = propDoc; }
						if (prop) { f += ' AND m.LIG_ID_PROPRIETARIO = :prop'; rm.prop = prop; }
						f += propDoc === 1 ? " AND m.REPASSAR = 'N'" : " AND m.REPASSAR = 'S'";
						const movs = await db.consultar(`SELECT m.ID_CONTROLE, m.PARCELA, m.LIG_ID_PROPRIETARIO, m.LIG_ID_IMOVEL, m.LIG_ID_LOCACAO, m.DECIMO,
								m.LIG_ID_ORDEM_ADM
							FROM ${PRI()}.mvto_locacoes m
							WHERE m.LIG_ID_ORDEM = :ordem${f} AND m.OBSERVACAO LIKE :obs AND m.TIPO_LANCAMENTO NOT IN ('X', 'IR', 'E')
							ORDER BY m.ID_CONTROLE`, rm);
						if (!movs.length) continue;
						if (propDoc && n(movs[0].LIG_ID_PROPRIETARIO) !== propDoc) continue;
						if (prop && n(movs[0].LIG_ID_PROPRIETARIO) !== prop) continue;
						const xLocacao = n(movs[0].LIG_ID_LOCACAO);
						const xBox = n(movs[0].LIG_ID_IMOVEL);
						const xDecimo = t(movs[0].DECIMO);
						for (const m of movs) {
							const xProp = n(m.LIG_ID_PROPRIETARIO);
							const xControle = n(m.ID_CONTROLE);
							const [lig] = await db.consultar(`SELECT * FROM ${PRI()}.locacao_ct_receb WHERE LIG_CODIGO_CT_RECEB = :c ORDER BY ID_LIGACAO LIMIT 1`, { c: n(rec.CODIGO) });
							if (!lig) {
								await db.executar(`INSERT INTO ${PRI()}.locacao_ct_receb (LIG_ID_CONTROLE_PARCELA, LIG_CODIGO_CT_RECEB, LIG_ID_MVTO_LOCA, LIG_ID_ORDEM_LOCACAO,
										DECIMO, LIG_ID_PROPRIETARIO, LIG_ID_ORDEM_CONTRATO_ADM, LIG_ID_LOCACAO, LIG_ID_IMOVEL)
									VALUES (:parcela, :receb, :mvto, :ordem, :decimo, :prop, :ordemAdm, :loc, :imovel)`, {
									parcela: n(m.PARCELA), receb: n(rec.CODIGO), mvto: xControle, ordem: pOrdem, prop: xProp, ordemAdm: n(m.LIG_ID_ORDEM_ADM),
									loc: xLocacao, imovel: xBox, decimo: t(m.DECIMO).trim() || 'N',
								});
								cont.inseridas++;
								continue;
							}
							if (n(lig.LIG_ID_ORDEM_LOCACAO) !== pOrdem) continue;
							const id = n(lig.ID_LIGACAO);
							if (n(lig.LIG_ID_MVTO_LOCA) !== xControle) {
								await db.executar(`UPDATE ${PRI()}.locacao_ct_receb SET LIG_ID_MVTO_LOCA = :mvto, LIG_ID_LOCACAO = :loc, LIG_ID_IMOVEL = :imovel, DECIMO = :decimo
									WHERE ID_LIGACAO = :id`, { mvto: xControle, loc: xLocacao, imovel: xBox, decimo: xDecimo, id });
								cont.atualizadas++;
							}
							if (n(lig.LIG_ID_PROPRIETARIO) !== xProp) {
								await db.executar(`UPDATE ${PRI()}.locacao_ct_receb SET LIG_ID_PROPRIETARIO = :prop, LIG_ID_LOCACAO = :loc, LIG_ID_IMOVEL = :imovel, DECIMO = :decimo
									WHERE ID_LIGACAO = :id`, { prop: xProp, loc: xLocacao, imovel: xBox, decimo: xDecimo, id });
								cont.atualizadas++;
							}
							if (n(lig.LIG_ID_MVTO_LOCA) === xControle) {
								await db.executar(`UPDATE ${PRI()}.locacao_ct_receb SET LIG_ID_LOCACAO = :loc, LIG_ID_IMOVEL = :imovel, DECIMO = :decimo WHERE ID_LIGACAO = :id`,
									{ loc: xLocacao, imovel: xBox, decimo: xDecimo, id });
								cont.atualizadas++;
							}
							await db.executar(`UPDATE ${PRI()}.mvto_locacoes SET LIG_CODIGO_CT_RECEB = :receb WHERE ID_CONTROLE = :id`, { receb: n(rec.CODIGO), id: xControle });
							cont.movimentos++;
						}
					}
					if (aoProgresso) await aoProgresso(k + 1, ordens.length);
				}
				return cont;
			} finally {
				await db.consultar('SELECT RELEASE_LOCK(:nome) ok', { nome: chave }).catch(() => null);
			}
		});
	} finally {
		emAndamento.delete(chave);
	}
}

module.exports = {
	ErroGeracao, gerar, corrigirLigacoes, geracaoEmAndamento, normalizarEscopo, descreverEscopo, totaisDasLinhas,
	_interno: { sqlGeral, calcularMes, limpar, condicaoMovimento, dadosDaEmpresa, proprietarioDoDocumento, nomeTrava, emAndamento, marcaDoMovimento },
};
