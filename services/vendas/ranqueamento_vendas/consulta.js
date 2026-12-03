const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Consultas do Ranqueamento de Vendas (Filtrar e FiltrarDepartamento do desktop), só leitura:
 *   vendas      notas de venda (transação de venda e saída) não denegadas, itens não cancelados, dos vendedores com
 *               "Gerar ranque de vendas", no período de saída; bruto = total dos itens (+ frete com "Somar frete")
 *   devoluções  com "Descontar devoluções": notas de entrada de devolução (transação P ou D) dos mesmos vendedores
 *   transações  com transações em Parâmetros de Ranque de Vendas, só elas contam
 *   metas       com o mínimo "proporcional à meta", as metas ativas (Metas de Vendas) dentro do período
 * ctx: { filiais (condição para CN.FILIAL), filiaisEmpresa (para e.FILIAL), empresaLiberada(codigo) }.
 */

/** Parâmetros de Ranque de Vendas do banco (como TParametrosRanqueVendas.Create). */
async function lerParametros() {
	// SELECT *: bases antigas não têm todas as colunas (ex.: SOMAR_FRETE), e algumas nem a tabela; aí valem os padrões
	const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && e.message));
	const [linha] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametros_ranquevendas LIMIT 1`).catch((e) => { if (semTabela(e)) return []; throw e; });
	const [tr] = await b.consultar(`SELECT COUNT(*) AS qtd, IFNULL(SUM(t.TIPO = 'D' AND t.ENT_SAI = 'E'), 0) AS devolucoes
		FROM ${b.PRI()}.parametros_ranquevendas_transacao mt
		LEFT JOIN ${b.PRI()}.transacoes t ON t.CODIGO = mt.LIG_ID_TRANSACAO AND t.FILIAL = mt.FILIAL_TRANSACAO`).catch((e) => { if (semTabela(e)) return [{ qtd: 0, devolucoes: 0 }]; throw e; });
	return regras.parametros(linha, Number(tr && tr.qtd) > 0, Number(tr && tr.devolucoes) > 0);
}

/** Vendedor do usuário logado (cad_vend) com o departamento. */
async function lerUsuario(codigo) {
	const [u] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido, IFNULL(DEPARTAMENTO_ID, 0) AS departamento
		FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
	return u ? { ...u, codigo: Number(u.codigo), departamento: Number(u.departamento) || 0 } : { codigo: Number(codigo) || 0, nome: '', apelido: '', departamento: 0 };
}

/** Opções da tela: empresas liberadas, departamentos que o usuário pode ver, parâmetros e o período inicial. */
async function opcoes({ filiaisEmpresa, pode, usuario }) {
	const [empresas, departamentos, parametros] = await Promise.all([
		b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas e WHERE 1 = 1 ${filiaisEmpresa} ORDER BY e.FILIAL`),
		b.consultar(`SELECT ID AS codigo, TRIM(DESCRICAO) AS nome, COR AS cor FROM ${b.PRI()}.departamento ${pode.outros_departamentos ? '' : 'WHERE ID = :d'} ORDER BY DESCRICAO`, { d: usuario.departamento }),
		lerParametros(),
	]);
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(3, '0')} / ${e.nome || ''}` })),
		departamentos: departamentos.map((d) => ({ codigo: Number(d.codigo), nome: d.nome || '', cor: regras.corDelphi(d.cor) })),
		parametros: { ...parametros, tipo_minimo_nome: t.TIPOS_MINIMO[parametros.tipo_minimo] },
		visoes: t.VISOES, periodo: regras.mesAtual(), usuario, pode,
	};
}

/** Condições comuns às vendas e devoluções (período, empresa, vendedor, departamento e empresas liberadas). */
function condicoes(f, ctx) {
	const cond = [`CN.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate`, `MP.CANCELADA = 'N'`, `CN.SITUACAO_NFE <> 'D'`, `CN.SITUACAO_NFSE <> 'D'`, `CV.GERAR_RANQUE_VENDAS = 'S'`];
	const params = { de: f.de, ate: f.ate };
	if (f.empresa) { cond.push('CN.FILIAL = :empresa'); params.empresa = f.empresa; }
	if (f.vendedor) { cond.push('CN.VEND1 = :vendedor'); params.vendedor = f.vendedor; }
	if (f.departamento) { cond.push('CV.DEPARTAMENTO_ID = :departamento'); params.departamento = f.departamento; }
	return { cond, params, filiais: ctx.filiais };
}

const TRANSACAO_DO_RANQUE = () => `EXISTS (SELECT 1 FROM ${b.PRI()}.parametros_ranquevendas_transacao mt WHERE mt.LIG_ID_TRANSACAO = CN.TRANSACAO AND mt.FILIAL_TRANSACAO = CN.FILIAL)`;

/** Soma por vendedor ou departamento (vendas ou devoluções). */
async function somar(f, ctx, p, { devolucao }) {
	const { cond, params, filiais } = condicoes(f, ctx);
	cond.push(devolucao ? `T.ENT_SAI = 'E' AND T.TIPO IN ('P', 'D')` : `T.ENT_SAI = 'S' AND T.TIPO = 'V'`);
	// Devoluções pela lista só quando ela tem transações de devolução (senão, todas as devoluções de venda)
	if (devolucao ? p.devolucoes_da_lista : p.com_transacoes) cond.push(`${TRANSACAO_DO_RANQUE()}${devolucao ? ` AND T.TIPO = 'D'` : ''}`);
	const frete = p.somar_frete ? ' + MP.FRETE' : '';
	const chave = f.visao === 'departamento' ? 'IFNULL(CV.DEPARTAMENTO_ID, 0)' : 'CN.VEND1';
	const valores = devolucao
		? `SUM(MP.TOTAL${frete} - MP.VALOR_DESCONTO) AS devolucao`
		: `SUM(MP.TOTAL${frete}) AS bruto, SUM(MP.VALOR_DESCONTO) AS desconto`;
	// Pelo índice da data de saída/entrada: a nota no período e depois os itens dela
	return b.consultar(`
		SELECT ${chave} AS chave, ${valores}
		FROM ${b.PRI()}.cad_nf CN FORCE INDEX (DATA_SAIDA_ENTRADA)
		JOIN ${b.PRI()}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		JOIN ${b.PRI()}.mvto_produtos MP ON MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F'
		JOIN ${b.PUB()}.cad_vend CV ON CV.CODIGO = CN.VEND1
		WHERE ${cond.join(' AND ')} ${filiais}
		GROUP BY ${chave}`, params);
}

/** Vendedores do ranque (ou os departamentos deles) dentro dos filtros, para listar também quem não vendeu. */
async function participantes(f) {
	const cond = [`v.CODIGO <> 0`, `v.GERAR_RANQUE_VENDAS = 'S'`];
	const params = {};
	if (f.vendedor) { cond.push('v.CODIGO = :vendedor'); params.vendedor = f.vendedor; }
	if (f.departamento) { cond.push('v.DEPARTAMENTO_ID = :departamento'); params.departamento = f.departamento; }
	const linhas = await b.consultar(`
		SELECT v.CODIGO AS vendedor, TRIM(v.NOME) AS nome, TRIM(v.APELIDO) AS apelido, IFNULL(v.DEPARTAMENTO_ID, 0) AS departamento,
		       TRIM(IFNULL(d.DESCRICAO, '')) AS departamento_nome, d.COR AS cor
		FROM ${b.PUB()}.cad_vend v LEFT JOIN ${b.PRI()}.departamento d ON d.ID = v.DEPARTAMENTO_ID
		WHERE ${cond.join(' AND ')}`, params);
	return linhas.map((l) => ({ ...l, vendedor: Number(l.vendedor), departamento: Number(l.departamento) || 0, cor: regras.corDelphi(l.cor) }));
}

/** Nomes de vendedores/departamentos que venderam mas não estão nos participantes (ex.: departamento sem cadastro). */
async function nomesFaltando(f, chaves) {
	if (!chaves.length) return new Map();
	const linhas = f.visao === 'departamento'
		? await b.consultar(`SELECT ID AS chave, TRIM(DESCRICAO) AS nome, COR AS cor FROM ${b.PRI()}.departamento WHERE ID IN (:chaves)`, { chaves })
		: await b.consultar(`SELECT v.CODIGO AS chave, TRIM(v.NOME) AS nome, TRIM(v.APELIDO) AS apelido, IFNULL(v.DEPARTAMENTO_ID, 0) AS departamento,
			TRIM(IFNULL(d.DESCRICAO, '')) AS departamento_nome, d.COR AS cor FROM ${b.PUB()}.cad_vend v LEFT JOIN ${b.PRI()}.departamento d ON d.ID = v.DEPARTAMENTO_ID WHERE v.CODIGO IN (:chaves)`, { chaves });
	return new Map(linhas.map((l) => [Number(l.chave), { ...l, cor: regras.corDelphi(l.cor) }]));
}

/**
 * Mínimo esperado por vendedor pelas metas (TIPO_VENDA_PROPORCIONAL = CADASTRO_METAS): metas ativas dentro dos meses
 * do período, da empresa escolhida ou de todas; cada meta conta a fração já decorrida (em dias úteis).
 */
async function minimosPelasMetas(f, p, hoje = new Date()) {
	const minimos = new Map();
	if (p.tipo_minimo !== 'CADASTRO_METAS' || f.visao !== 'vendedor') return minimos;
	const ini = `${f.de.slice(0, 8)}01`;
	const fimMes = new Date(Number(f.ate.slice(0, 4)), Number(f.ate.slice(5, 7)), 0);
	const fim = `${f.ate.slice(0, 8)}${String(fimMes.getDate()).padStart(2, '0')}`;
	const linhas = await b.consultar(`
		SELECT mv.LIG_ID_VENDEDOR AS vendedor, mv.VALOR_META AS valor, DATE_FORMAT(m.DATA_INICIAL, '%Y-%m-%d') AS de, DATE_FORMAT(m.DATA_FINAL, '%Y-%m-%d') AS ate
		FROM ${b.PRI()}.metas_vendedor mv JOIN ${b.PRI()}.metas m ON m.ID_META = mv.LIG_ID_META
		WHERE m.ATIVO = 'S' AND m.DATA_INICIAL >= :ini AND m.DATA_FINAL <= :fim AND ${f.empresa ? 'm.LIG_ID_FILIAL IN (0, :empresa)' : 'm.LIG_ID_FILIAL = 0'}`,
	{ ini, fim, empresa: f.empresa });
	for (const l of linhas) {
		const v = Number(l.vendedor);
		const parte = ((Number(l.valor) || 0) / p.divisor) * regras.fracaoDecorrida(l.de, l.ate, hoje);
		minimos.set(v, (minimos.get(v) || 0) + parte);
	}
	return minimos;
}

/** O ranking com os filtros (já com as travas de permissão) e os parâmetros do banco. */
async function ranking(f, ctx) {
	if (f.empresa && !(await ctx.empresaLiberada(f.empresa))) throw new ErroBaixa(403, 'A empresa escolhida não está liberada para você.');
	const p = await lerParametros();
	const [vendas, devolucoes, pessoas, minimos] = await Promise.all([
		somar(f, ctx, p, { devolucao: false }),
		p.descontar_devolucoes ? somar(f, ctx, p, { devolucao: true }) : [],
		participantes(f),
		minimosPelasMetas(f, p),
	]);
	const porDepto = f.visao === 'departamento';
	const descritores = new Map();
	for (const pe of pessoas) {
		if (porDepto) {
			if (!descritores.has(pe.departamento)) descritores.set(pe.departamento, { chave: pe.departamento, nome: pe.departamento_nome || 'Sem departamento', cor: pe.cor });
		} else {
			descritores.set(pe.vendedor, { chave: pe.vendedor, nome: pe.nome, apelido: pe.apelido, departamento: pe.departamento, departamento_nome: pe.departamento_nome, cor: pe.cor });
		}
	}
	const faltando = await nomesFaltando(f, vendas.map((v) => Number(v.chave)).filter((c) => c && !descritores.has(c)));
	const descrever = (chave) => {
		if (descritores.has(chave)) return descritores.get(chave);
		const x = faltando.get(chave) || {};
		return porDepto ? { chave, nome: x.nome || (chave ? `Departamento ${chave}` : 'Sem departamento'), cor: x.cor || '' }
			: { chave, nome: x.nome || `Vendedor ${chave}`, apelido: x.apelido || '', departamento: Number(x.departamento) || 0, departamento_nome: x.departamento_nome || '', cor: x.cor || '' };
	};
	const linhas = regras.montarRanking({
		vendas: vendas.map((v) => ({ ...descrever(Number(v.chave)), bruto: (Number(v.bruto) || 0) / p.divisor, desconto: (Number(v.desconto) || 0) / p.divisor })),
		devolucoes: new Map(devolucoes.map((d) => [Number(d.chave), (Number(d.devolucao) || 0) / p.divisor])),
		semVenda: [...descritores.values()],
		minimos, minimoFixo: p.valor_minimo,
	});
	return { filtros: f, parametros: p, linhas, totais: regras.totais(linhas), metas: minimos.size };
}

module.exports = { lerParametros, lerUsuario, opcoes, ranking, minimosPelasMetas, participantes, somar, nomesFaltando };
