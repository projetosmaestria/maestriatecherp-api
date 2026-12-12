const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const modulos = require('../../utils/modulos_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { colunasValidas, colunasPadrao } = require('../../utils/colunas_grid');
const juros = require('../../services/financeiro/baixa/juros');
const receber = require('./contas_receber');
const cat = require('./relatorio_recebimentos_filtros');

/*
 * Financeiro > Relatórios gerenciais > Relatório de recebimentos (SAX Web): o relatório 375 do desktop
 * (FINANCEIRO/forms_relatorio/u_relRecebimentos.pas), sintético (uma linha por grupo) ou analítico (os títulos com o
 * subtotal de cada grupo), totalizado pelo que o usuário escolher.
 *
 *   GET /relatorio_recebimentos?tipo=sintetico|analitico&agrupar=&situacoes=recebidos,pendentes,perdidos,caucao,cartorio
 *       &cartorio_pendente=S&filial=&cliente=&tipo_data=vencimento|recebimento|lancamento|competencia&data_inicial=&data_final=
 *       &posicao=AAAA-MM-DD&agrupamento=gerados|originadores|todos&vencidos=considerar|desconsiderar&fora_resultado=S
 *       &nome=R|F&avancado=&colunas=&texto=&ordem=&direcao=&offset=&limit=&somente_total=1
 *   GET /relatorio_recebimentos/opcoes    agrupamentos, situações, tipos de data, empresas liberadas
 *   GET /relatorio_recebimentos/filtros   catálogo do filtro avançado
 *
 * Regras do desktop mantidas: situações como o filtro múltiplo (pendente = sem recebimento e fora de perdido, caução e
 * cartório); "Gerados" = não agrupado em outro título, "Originadores" = não gerado por agrupamento; "Posição em" (o
 * "Retroativo" do desktop): só títulos lançados até a data, com a situação daquele dia; clientes com títulos vencidos
 * (ao menos um título em aberto vencido antes da data base: a data inicial do vencimento ou hoje); agrupar pela conta de
 * desconto mostra só os títulos descontados.
 *
 * Diferenças do desktop (decisões de 11/12/2026):
 *   - juros e multa dos títulos em aberto calculados pelo serviço único (services/financeiro/baixa/juros.js: carência e
 *     dias úteis do tipo de recebimento, como na baixa), até hoje ou até a "Posição em"; nada é gravado (o desktop
 *     gravava JUROS_ATUALIZADO/VALOR_MULTA em ct_receb a cada relatório); título recebido mostra os juros e a multa
 *     gravados na baixa;
 *   - visibilidade igual à da listagem de Contas a receber (empresas liberadas, 102.14/102.39, 141.07/154.01, 142.04);
 *     no desktop o filtro de empresas liberadas não era aplicado;
 *   - "Agrupado" saiu (o SQL era o mesmo do sintético);
 *   - títulos sem plano financeiro entram; os planos fora do resultado só com fora_resultado=S;
 *   - por centro de custo, plano, projeto ou atividade, o título com rateio (ct_rateio) entra dividido pelas linhas do
 *     rateio, na proporção de cada uma (decisão 9a);
 *   - na "Posição em", o título recebido depois da data aparece em aberto (sem o valor recebido) e o pendente também
 *     exclui os perdidos, em caução e em cartório até a data.
 *
 * Permissão 375.01 (Aba Financeiro > Relatório Gerencial > 375). O resultado fica 3 minutos em memória por usuário e
 * filtros: busca, ordem e páginas não consultam de novo.
 */

const PERMISSAO = '375.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Relatório Gerencial &gt; 375 - Relatório de recebimentos';
const LIMITE_TITULOS = 100000;
const LIMITE_EXPORTACAO = 100000;
const CACHE_MS = 3 * 60 * 1000;
const CACHE_MAX = 30;
const GRAFICO_MAX = 15;
const LOTE_RATEIO = 5000;
const VALORES = ['valor', 'desconto', 'acrescimo', 'juros', 'multa', 'valor_pago', 'total_atualizado'];
const cache = new Map();

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(new Date(`${v}T12:00:00`));
const dataOu = (v) => {
	const s = v instanceof Date ? iso(v) : String(v || '').slice(0, 10);
	return dataValida(s) && s > '1900-01-01' ? s : null;
};
const br = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const inteiro = (v) => (/^\d{1,9}$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const valida = (c) => `(${c} > '1900-01-01')`;
const semData = (c) => `(${c} IS NULL OR ${c} <= '1900-01-01')`;
const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
// Telefones de preenchimento ("(00)0000-0000", "(  )    -") não aparecem
const telefone = (t) => (/\d/.test(String(t || '').replace(/0/g, '')) ? limpo(t) : '');

const negado = () => ({
	status: 403,
	corpo: { message: `Você não tem permissão para acessar o relatório de recebimentos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Visualizar (${PERMISSAO})</small>`, permissao: PERMISSAO },
});

/** Parâmetro do sistema (principal.parametros). */
async function parametro(coluna) {
	const [p] = await consultar(`SELECT ${coluna} v FROM ${PRI()}.parametros LIMIT 1`).catch(() => [null]);
	return p ? String(p.v || '').toUpperCase() : '';
}

/** Permissão, filtros, visibilidade, filtro avançado e colunas da requisição. */
async function contexto(req) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return { erro: negado() };
	const q = req.query || {};

	const tipo = q.tipo === 'analitico' ? 'analitico' : 'sintetico';
	const agrupar = cat.AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'cliente';
	const situacoes = [...new Set(String(q.situacoes === undefined ? 'pendentes' : q.situacoes).split(',').map((s) => s.trim()).filter((s) => cat.SITUACOES[s]))];
	if (!situacoes.length) return { erro: { status: 422, corpo: { message: 'Marque ao menos uma situação.' } } };

	const tipoData = cat.TIPOS_DATA[q.tipo_data] ? q.tipo_data : 'vencimento';
	const ini = dataValida(q.data_inicial) ? q.data_inicial : '';
	const fim = dataValida(q.data_final) ? q.data_final : '';
	if (ini && fim && fim < ini) return { erro: { status: 422, corpo: { message: 'A data final é anterior à inicial.' } } };
	const posicao = dataValida(q.posicao) ? q.posicao : '';

	let lista = await filiais.permitidas(req);
	const filial = inteiro(q.filial);
	if (filial) {
		if (lista && !lista.includes(filial)) return { erro: { status: 403, corpo: { message: 'Esta empresa não está liberada para você.' } } };
		lista = [filial];
	}

	let avancado = null;
	if (q.avancado) {
		try {
			avancado = compilar(q.avancado, cat.campos(), { permitido: await cat.permitido(req) });
		} catch (e) {
			if (e instanceof ErroFiltro) return { erro: { status: 422, corpo: { message: e.message } } };
			throw e;
		}
	}

	// Visibilidade da listagem de Contas a receber; a permissão da tela é a 375 (não exige a 102.01)
	const acesso = { ...(await receber.acessoRecebimentos(req)), permitido: true };

	const catalogoColunas = cat.colunas();
	const colunas = q.colunas ? colunasValidas(catalogoColunas, q.colunas) : colunasPadrao(catalogoColunas);
	const nomeParametro = await parametro('EXIBIR_NOME_CLI_FOR');
	const nome = ['R', 'F'].includes(q.nome) ? q.nome : (nomeParametro === 'F' ? 'F' : 'R');

	return {
		tipo, agrupar, situacoes, tipoData, ini, fim, posicao, filiais: lista, avancado, acesso, colunas, nome,
		filtros: {
			cliente: inteiro(q.cliente),
			cartorio_pendente: q.cartorio_pendente === 'S',
			agrupamento: ['originadores', 'todos'].includes(q.agrupamento) ? q.agrupamento : 'gerados',
			vencidos: ['considerar', 'desconsiderar'].includes(q.vencidos) ? q.vencidos : '',
			fora_resultado: q.fora_resultado === 'S',
		},
		hoje: iso(new Date()),
		usuario: n(req.userId),
	};
}

/** Condição de cada situação (com a "Posição em", a situação naquele dia). */
function condicaoSituacao(s, ctx) {
	const d = ctx.posicao;
	const pago = `(${valida('ct_receb.DATA_PGTO')} AND IFNULL(ct_receb.VALOR_PAGO, 0) > 0)`;
	if (d) {
		const ate = (c) => `(${valida(c)} AND ${c} <= :posicao)`;
		const naoAte = (c) => `NOT ${ate(c)}`;
		switch (s) {
			case 'recebidos': return `(${pago} AND ct_receb.DATA_PGTO <= :posicao)`;
			case 'pendentes': return `(NOT (${pago} AND ct_receb.DATA_PGTO <= :posicao) AND ${naoAte('ct_receb.INADIMPLENCIA')} AND ${naoAte('ct_receb.CAUCAO')} AND ${naoAte('ct_receb.CARTORIO')})`;
			case 'perdidos': return ate('ct_receb.INADIMPLENCIA');
			case 'caucao': return ate('ct_receb.CAUCAO');
			default: return `(${ate('ct_receb.CARTORIO')}${ctx.filtros.cartorio_pendente ? ' AND NOT (' + pago + ' AND ct_receb.DATA_PGTO <= :posicao)' : ''})`;
		}
	}
	const aberto = `(${semData('ct_receb.DATA_PGTO')} AND IFNULL(ct_receb.VALOR_PAGO, 0) = 0)`;
	switch (s) {
		case 'recebidos': return pago;
		case 'pendentes': return `(${aberto} AND ${semData('ct_receb.INADIMPLENCIA')} AND ${semData('ct_receb.CAUCAO')} AND ${semData('ct_receb.CARTORIO')})`;
		case 'perdidos': return valida('ct_receb.INADIMPLENCIA');
		case 'caucao': return valida('ct_receb.CAUCAO');
		default: return `(${valida('ct_receb.CARTORIO')}${ctx.filtros.cartorio_pendente ? ` AND ${aberto}` : ''})`;
	}
}

/** Condições e parâmetros (filtros da tela, visibilidade e filtro avançado). */
function condicoes(ctx) {
	const f = ctx.filtros;
	const cond = ['ct_receb.CODIGO > 0'];
	const repl = {};
	if (ctx.filiais !== null) cond.push(`ct_receb.FILIAL IN (${ctx.filiais.length ? ctx.filiais.map(Number).join(',') : '-1'})`);

	if (ctx.posicao) {
		repl.posicao = ctx.posicao;
		cond.push('ct_receb.DATA_LANCAMENTO <= :posicao');
	}
	if (ctx.situacoes.length < Object.keys(cat.SITUACOES).length || ctx.posicao) {
		cond.push(`(${ctx.situacoes.map((s) => condicaoSituacao(s, ctx)).join(' OR ')})`);
	}

	const coluna = cat.TIPOS_DATA[ctx.tipoData].coluna;
	if (ctx.ini) { cond.push(`${coluna} >= :ini`); repl.ini = cat.TIPOS_DATA[ctx.tipoData].mes ? `${ctx.ini.slice(0, 7)}-01` : ctx.ini; }
	if (ctx.fim) { cond.push(`${coluna} <= :fim`); repl.fim = ctx.fim; }

	if (f.agrupamento === 'gerados') cond.push('IFNULL(ct_receb.AGRUP_DESTINO, 0) = 0');
	else if (f.agrupamento === 'originadores') cond.push('IFNULL(ct_receb.AGRUP_ORIGEM, 0) = 0');

	if (cat.AGRUPAMENTOS[ctx.agrupar].soDescontados) cond.push(valida('ct_receb.DATA_DESCONTO'));
	if (!f.fora_resultado) cond.push('(pf.CODIGO IS NULL OR pf.TOTAL_RESULT = \'S\')');
	if (f.cliente) { cond.push('ct_receb.CLIENTE = :cliente'); repl.cliente = f.cliente; }

	if (f.vencidos) {
		// Como o getCodigosClientesVencidos do desktop: ao menos um título em aberto vencido antes da data base
		repl.base_vencidos = ctx.tipoData === 'vencimento' && ctx.ini ? ctx.ini : ctx.hoje;
		const sub = `SELECT x.CLIENTE FROM ${FIN()}.ct_receb x WHERE x.VENCIMENTO < :base_vencidos AND IFNULL(x.VALOR_PAGO, 0) = 0
			AND (IFNULL(x.DESCONTO, 0) = 0 OR x.VALOR > x.DESCONTO) AND ${semData('x.INADIMPLENCIA')} AND ${semData('x.CAUCAO')}
			AND ${semData('x.CARTORIO')} AND IFNULL(x.AGRUP_DESTINO, 0) = 0`;
		cond.push(`ct_receb.CLIENTE ${f.vencidos === 'considerar' ? 'IN' : 'NOT IN'} (${sub})`);
	}

	const regra = receber.condicaoAcesso(ctx.acesso, 'ct_receb').replace(/^ AND /, '');
	if (regra) cond.push(regra);
	if (ctx.avancado && ctx.avancado.sql) cond.push(`(${sqlComValores(ctx.avancado, (v) => db_financeiro.escape(v))})`);
	return { cond, repl };
}

/** Nome da empresa como o parâmetro EXIBIR_NOME_FILIAL manda (R razão, F fantasia, senão o nome reduzido). */
const nomeEmpresa = (exibir) => (exibir === 'R' ? 'e.RAZAO_SOCIAL' : exibir === 'F' ? 'e.NOME_FANTASIA' : 'e.NOME_REDUZ');

/** SELECT dos títulos (uma linha por título; os grupos e os juros são feitos em memória). */
function sqlTitulos(ctx, exibirFilial) {
	const { cond, repl } = condicoes(ctx);
	return {
		sql: `SELECT ct_receb.CODIGO codigo, ct_receb.FILIAL filial, TRIM(ct_receb.DOCUMENTO) documento, ct_receb.PARCELA parcela,
			ct_receb.CLIENTE cliente, TRIM(c.NOME) cliente_razao, TRIM(c.APELIDO) cliente_fantasia, TRIM(c.CPF) cliente_documento,
			c.CELULAR cel, c.TELEFONE_COM fone_com, c.TELEFONE_RES fone_res, TRIM(c.EMAIL) cliente_email, c.CREDITO cliente_credito,
			ct_receb.VENDEDOR vendedor, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) vendedor_nome,
			ct_receb.RESPONSAVEL_ID responsavel, COALESCE(NULLIF(TRIM(vr.NOME), ''), vr.APELIDO) responsavel_nome,
			ct_receb.TIPO_RECEBIMENTO tipo_recebimento, TRIM(tr.NOME) tipo_recebimento_nome,
			ct_receb.CENTRO_CUSTO plano_financeiro, TRIM(SUBSTRING_INDEX(pf.NOME, '\\r', 1)) plano_financeiro_nome,
			ct_receb.DEPART centro_custo, TRIM(cc.NOME) centro_custo_nome,
			ct_receb.ID_PROJETO projeto, TRIM(pp.DESCRICAO) projeto_nome, ct_receb.ID_ATIVIDADE atividade, TRIM(pa.DESCRICAO) atividade_desc,
			ct_receb.CONTA_DESCONTO conta_desconto, TRIM(cm.NOME) conta_desconto_nome, NULLIF(TRIM(nf.BOX), '') box,
			TRIM(${nomeEmpresa(exibirFilial)}) empresa_nome, ct_receb.COMPETENCIA competencia,
			ct_receb.DATA_LANCAMENTO data_lancamento, ct_receb.VENCIMENTO vencimento, ct_receb.DATA_PGTO data_pagamento,
			ct_receb.DATA_DESCONTO data_desconto, ct_receb.CARTORIO data_cartorio, ct_receb.CAUCAO data_caucao,
			ct_receb.INADIMPLENCIA data_perdido, ct_receb.DATA_PROTESTO_ENT data_protesto,
			ct_receb.VALOR valor, ct_receb.DESCONTO desconto, ct_receb.ACRESCIMO acrescimo, ct_receb.JUROS juros_gravado,
			ct_receb.VALOR_MULTA multa_gravada, ct_receb.VALOR_PAGO valor_pago,
			NULLIF(TRIM(CONVERT(CAST(LEFT(ct_receb.HISTORICO, 200) AS CHAR CHARACTER SET latin1) USING utf8)), '') historico
		  FROM ${FIN()}.ct_receb ct_receb
		  LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = ct_receb.CLIENTE
		  LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = ct_receb.CENTRO_CUSTO AND ct_receb.CENTRO_CUSTO > 0
		  LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = ct_receb.DEPART AND ct_receb.DEPART > 0
		  LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = ct_receb.TIPO_RECEBIMENTO
		  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = ct_receb.VENDEDOR AND ct_receb.VENDEDOR > 0
		  LEFT JOIN ${PUB()}.cad_vend vr ON vr.CODIGO = ct_receb.RESPONSAVEL_ID AND ct_receb.RESPONSAVEL_ID > 0
		  LEFT JOIN ${FIN()}.ct_mvto cm ON cm.CODIGO = ct_receb.CONTA_DESCONTO AND ct_receb.CONTA_DESCONTO > 0
		  LEFT JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = ct_receb.CHAVE_MVTO AND ct_receb.CHAVE_MVTO > 0
		  LEFT JOIN ${PUB()}.projeto pp ON pp.ID_PROJETO = ct_receb.ID_PROJETO AND ct_receb.ID_PROJETO > 0
		  LEFT JOIN ${PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = ct_receb.ID_ATIVIDADE AND ct_receb.ID_ATIVIDADE > 0
		  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = ct_receb.FILIAL
		 WHERE ${cond.join('\n		   AND ')}
		 LIMIT ${LIMITE_TITULOS + 1}`,
		repl,
	};
}

/** Situação do título para a tela (na data de referência). */
function situacaoDe(t) {
	if (t.data_pagamento && n(t.valor_pago) > 0) return 'recebido';
	if (t.data_perdido) return 'perdido';
	if (t.data_cartorio) return 'cartorio';
	if (t.data_caucao) return 'caucao';
	return 'pendente';
}

/**
 * Linha do título: datas, nomes, situação e, nos em aberto, juros e multa até a data de referência pelo serviço único
 * (carência e dias úteis do tipo de recebimento); nos recebidos, os gravados na baixa.
 */
function montarTitulo(l, ctx, regras, dataRef) {
	const t = { ...l };
	for (const c of ['data_lancamento', 'vencimento', 'data_pagamento', 'data_desconto', 'data_cartorio', 'data_caucao', 'data_perdido', 'data_protesto']) t[c] = dataOu(l[c]);
	for (const c of ['valor', 'desconto', 'acrescimo', 'valor_pago', 'cliente_credito']) t[c] = n(l[c]);
	for (const c of ['codigo', 'filial', 'parcela', 'cliente', 'vendedor', 'responsavel', 'tipo_recebimento', 'plano_financeiro', 'centro_custo', 'projeto', 'atividade', 'conta_desconto']) t[c] = n(l[c]);
	// "Posição em": o recebido depois da data estava em aberto naquele dia; as datas especiais posteriores não valem
	if (ctx.posicao) {
		if (t.data_pagamento && t.data_pagamento > ctx.posicao) { t.data_pagamento = null; t.valor_pago = 0; }
		for (const c of ['data_desconto', 'data_cartorio', 'data_caucao', 'data_perdido', 'data_protesto']) if (t[c] && t[c] > ctx.posicao) t[c] = null;
	}
	const razao = limpo(l.cliente_razao);
	const fantasia = limpo(l.cliente_fantasia);
	t.cliente_nome = (ctx.nome === 'F' ? fantasia || razao : razao || fantasia) || (t.cliente ? `Cliente ${t.cliente}` : '(Sem cliente)');
	t.cliente_sub = ctx.nome === 'F' ? (razao !== t.cliente_nome ? razao : '') : (fantasia !== t.cliente_nome ? fantasia : '');
	t.cliente_telefone = telefone(l.cel) || telefone(l.fone_com) || telefone(l.fone_res);
	t.cliente_documento = limpo(l.cliente_documento);
	t.cliente_email = limpo(l.cliente_email);
	t.empresa_nome = t.filial ? `${t.filial} - ${limpo(l.empresa_nome) || 'Empresa'}` : '';
	t.atividade_chave = `${t.projeto}/${t.atividade}`;
	t.atividade_nome = t.projeto ? [limpo(l.projeto_nome) || `Projeto ${t.projeto}`, t.atividade ? limpo(l.atividade_desc) || `Atividade ${t.atividade}` : ''].filter(Boolean).join(' / ') : '';
	t.situacao = situacaoDe(t);
	t.linha = String(t.codigo);

	const recebido = t.situacao === 'recebido';
	if (recebido) {
		t.juros = n(l.juros_gravado);
		t.multa = n(l.multa_gravada);
		t.dias_atraso = juros.diasDeAtraso(t.vencimento, t.data_pagamento);
	} else {
		const c = juros.calcular({ valor: t.valor, vencimento: t.vencimento }, regras.get(t.tipo_recebimento), dataRef);
		t.juros = c.juros;
		t.multa = c.multa;
		t.dias_atraso = c.dias_atraso;
	}
	t.total_atualizado = t.valor - t.desconto + t.acrescimo + t.juros + t.multa;
	delete t.cliente_razao; delete t.cliente_fantasia; delete t.cel; delete t.fone_com; delete t.fone_res;
	delete t.juros_gravado; delete t.multa_gravada; delete t.atividade_desc;
	return t;
}

/**
 * Rateio (decisão 9a): por centro de custo, plano, projeto ou atividade, o título com linhas em ct_rateio vira uma parte
 * por linha, com os valores na proporção dela (PERCENTUAL; sem percentual, VALOR sobre a soma das linhas).
 */
async function aplicarRateio(titulos) {
	if (!titulos.length) return titulos;
	const codigos = titulos.map((t) => t.codigo);
	const linhas = [];
	for (let i = 0; i < codigos.length; i += LOTE_RATEIO) {
		const lote = codigos.slice(i, i + LOTE_RATEIO);
		linhas.push(...(await consultar(`SELECT ra.RECEBER_ID receber, IFNULL(ra.PLANO_ID, 0) plano, IFNULL(ra.CENTROCUSTO_ID, 0) centro,
			IFNULL(ra.PROJETO_ID, 0) projeto, IFNULL(ra.ATIVIDADE_ID, 0) atividade, IFNULL(ra.VALOR, 0) valor, IFNULL(ra.PERCENTUAL, 0) percentual,
			TRIM(SUBSTRING_INDEX(p.NOME, '\\r', 1)) plano_nome, TRIM(cc.NOME) centro_nome, TRIM(po.DESCRICAO) projeto_nome, TRIM(pa.DESCRICAO) atividade_nome
			FROM ${FIN()}.ct_rateio ra
			LEFT JOIN ${PRI()}.plano_financeiro p ON p.CODIGO = ra.PLANO_ID
			LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = ra.CENTROCUSTO_ID
			LEFT JOIN ${PUB()}.projeto po ON po.ID_PROJETO = ra.PROJETO_ID
			LEFT JOIN ${PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = ra.ATIVIDADE_ID
			WHERE ra.RECEBER_ID IN (:lote) AND IFNULL(ra.AGRUP_DESTINO, 0) = 0 ORDER BY ra.RECEBER_ID, ra.ID`, { lote })));
	}
	const porTitulo = new Map();
	for (const l of linhas) {
		const k = n(l.receber);
		if (!porTitulo.has(k)) porTitulo.set(k, []);
		porTitulo.get(k).push(l);
	}
	const saida = [];
	for (const t of titulos) {
		const partes = porTitulo.get(t.codigo);
		if (!partes || !partes.length) { saida.push(t); continue; }
		const somaPerc = partes.reduce((s, p) => s + n(p.percentual), 0);
		const somaValor = partes.reduce((s, p) => s + n(p.valor), 0);
		const usarPerc = Math.abs(somaPerc - 100) < 0.5;
		if (!usarPerc && somaValor <= 0) { saida.push(t); continue; }
		for (const [i, p] of partes.entries()) {
			const fracao = usarPerc ? n(p.percentual) / 100 : n(p.valor) / somaValor;
			const o = { ...t, linha: `${t.codigo}-${i + 1}`, rateio_percentual: r2(fracao * 100) };
			for (const k of VALORES) o[k] = t[k] * fracao;
			if (n(p.plano)) { o.plano_financeiro = n(p.plano); o.plano_financeiro_nome = limpo(p.plano_nome); }
			o.centro_custo = n(p.centro); o.centro_custo_nome = limpo(p.centro_nome);
			if (n(p.projeto)) {
				o.projeto = n(p.projeto); o.projeto_nome = limpo(p.projeto_nome); o.atividade = n(p.atividade);
				o.atividade_chave = `${o.projeto}/${o.atividade}`;
				o.atividade_nome = [o.projeto_nome || `Projeto ${o.projeto}`, o.atividade ? limpo(p.atividade_nome) || `Atividade ${o.atividade}` : ''].filter(Boolean).join(' / ');
			}
			saida.push(o);
		}
	}
	return saida;
}

/** Chave e nome do grupo do título. */
function grupoDe(t, a) {
	if (!a.chave) return { chave: 'total', nome: 'Total geral', sub: '' };
	const chave = t[a.chave];
	const vazio = chave === null || chave === undefined || chave === '' || chave === 0 || chave === '0/0';
	if (a.data) return { chave: chave || '', nome: chave ? br(chave) : a.vazio, sub: '' };
	const nome = vazio ? a.vazio || '(Sem informação)' : limpo(t[a.nome]) || `Código ${chave}`;
	return { chave: vazio ? '' : String(chave), nome, sub: a.sub ? t[a.sub] || '' : '' };
}

/** Soma dos valores de uma lista de títulos. */
function somar(lista) {
	const s = { titulos: new Set(lista.map((t) => t.codigo)).size };
	for (const k of VALORES) s[k] = lista.reduce((x, t) => x + n(t[k]), 0);
	return s;
}

/** Resultado (títulos já montados e agrupados), com cache de 3 minutos por usuário e filtros. */
async function resultado(ctx, req) {
	const chave = JSON.stringify([P(), ctx.usuario, ctx.agrupar, ctx.situacoes, ctx.tipoData, ctx.ini, ctx.fim, ctx.posicao, ctx.filiais,
		ctx.filtros, ctx.nome, ctx.acesso, ctx.hoje, req.query.avancado || '']);
	const guardado = cache.get(chave);
	if (guardado && Date.now() - guardado.em < CACHE_MS) return guardado;

	const exibirFilial = await parametro('EXIBIR_NOME_FILIAL');
	const s = sqlTitulos(ctx, exibirFilial);
	const linhas = await consultar(s.sql, s.repl);
	if (linhas.length > LIMITE_TITULOS) return { excedeu: true };

	const regras = await juros.regras(null, linhas.map((l) => l.tipo_recebimento)).catch(() => new Map());
	const dataRef = ctx.posicao || ctx.hoje;
	let titulos = linhas.map((l) => montarTitulo(l, ctx, regras, dataRef));
	const a = cat.AGRUPAMENTOS[ctx.agrupar];
	if (a.rateio) titulos = await aplicarRateio(titulos);
	for (const t of titulos) {
		const g = grupoDe(t, a);
		t.grupo_chave = g.chave;
		t.grupo_nome = g.nome;
		t.grupo_sub = g.sub;
	}

	const novo = { em: Date.now(), titulos, data_referencia: dataRef };
	if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
	cache.set(chave, novo);
	return novo;
}

/** Grupos (sintético): uma linha por grupo com as somas. */
function agrupar(titulos, a) {
	const mapa = new Map();
	for (const t of titulos) {
		if (!mapa.has(t.grupo_chave)) mapa.set(t.grupo_chave, { chave: t.grupo_chave, nome: t.grupo_nome, sub: t.grupo_sub, itens: [] });
		mapa.get(t.grupo_chave).itens.push(t);
	}
	return [...mapa.values()].map((g) => {
		const s = somar(g.itens);
		const o = { chave: g.chave, nome: g.nome, sub: g.sub, ...s };
		if (a === cat.AGRUPAMENTOS.cliente) o.cliente_credito = n(g.itens[0].cliente_credito);
		return o;
	});
}

const numerico = (v) => typeof v === 'number' || (v !== null && v !== undefined && v !== '' && /^-?\d+(\.\d+)?$/.test(String(v)));

/** Comparação com nulos por último. */
function comparar(a, b, direcao) {
	const vazioA = a === null || a === undefined || a === '';
	const vazioB = b === null || b === undefined || b === '';
	if (vazioA !== vazioB) return vazioA ? 1 : -1;
	if (vazioA) return 0;
	const fator = direcao === 'desc' ? -1 : 1;
	if (numerico(a) && numerico(b)) return (n(a) - n(b)) * fator;
	return String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' }) * fator;
}

/** Ordem dos grupos: pela chave nas datas, senão pelo nome (o "(Sem ...)" no fim). */
function compararGrupos(a, x, y) {
	if (a.natural) return comparar(x.chave, y.chave, 'asc');
	if (!x.chave !== !y.chave) return x.chave ? -1 : 1;
	return comparar(x.nome, y.nome, 'asc');
}

const arredondar = (o) => {
	const r = { ...o };
	for (const k of [...VALORES, 'cliente_credito']) if (r[k] !== undefined && r[k] !== null) r[k] = r2(r[k]);
	return r;
};

module.exports.listar = async function (req, res) {
	try {
		const ctx = await contexto(req);
		if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
		const q = req.query;
		const r = await resultado(ctx, req);
		if (r.excedeu) {
			return res.status(422).json({ message: `O relatório passa de ${LIMITE_TITULOS.toLocaleString('pt-BR')} títulos. Escolha um período ou mais filtros.` });
		}
		const a = cat.AGRUPAMENTOS[ctx.agrupar];

		// Busca: cliente, documento e nome do grupo
		const texto = semAcento(String(q.texto || '').trim());
		let titulos = r.titulos;
		if (texto) titulos = titulos.filter((t) => semAcento(`${t.cliente_nome} ${t.cliente_sub} ${t.documento} ${t.grupo_nome} ${t.codigo}`).includes(texto));

		const resumo = arredondar(somar(titulos));
		const offset = Math.max(0, n(q.offset));
		const limite = q.limit === '-1' ? LIMITE_EXPORTACAO : Math.min(n(q.limit) || 50, 500);
		const grupos = agrupar(titulos, a);
		const grafico = [...grupos].sort((x, y) => Math.abs(y.total_atualizado) - Math.abs(x.total_atualizado)).slice(0, GRAFICO_MAX)
			.map((g) => ({ nome: g.nome, total: r2(g.total_atualizado) }));
		const comum = {
			tipo: ctx.tipo, agrupar: ctx.agrupar, agrupamento: a.rotulo, rateio: !!a.rateio, resumo, grafico, colunas: ctx.colunas, nome: ctx.nome,
			data_referencia: r.data_referencia, posicao: ctx.posicao || null, grupos_total: grupos.length,
		};

		if (ctx.tipo === 'sintetico') {
			if (q.somente_total === '1') return res.json({ total: grupos.length });
			const campos = new Set(['nome', 'titulos', ...VALORES, 'cliente_credito', 'participacao']);
			const campo = campos.has(q.ordem) ? q.ordem : null;
			const direcao = q.direcao === 'desc' ? 'desc' : 'asc';
			const base = resumo.total_atualizado;
			let linhas = grupos.map((g) => ({ ...g, participacao: base ? (g.total_atualizado / base) * 100 : null }));
			linhas.sort((x, y) => (campo && campo !== 'nome' ? comparar(x[campo], y[campo], direcao) || compararGrupos(a, x, y) : (direcao === 'desc' ? -1 : 1) * compararGrupos(a, x, y)));
			linhas = linhas.slice(offset, offset + limite).map((g) => ({ ...arredondar(g), participacao: g.participacao === null ? null : Math.round(g.participacao * 100) / 100 }));
			return res.json({ ...comum, data: linhas, total: grupos.length });
		}

		// Analítico: os títulos na ordem dos grupos; dentro do grupo, pela coluna escolhida (padrão: vencimento)
		if (q.somente_total === '1') return res.json({ total: titulos.length });
		const ordens = new Set(Object.values(cat.colunas()).map((c) => c.ordem).filter(Boolean));
		const campo = ordens.has(q.ordem) ? q.ordem : 'vencimento';
		const direcao = q.direcao === 'desc' ? 'desc' : 'asc';
		const ordemGrupo = new Map([...grupos].sort((x, y) => compararGrupos(a, x, y)).map((g, i) => [g.chave, i]));
		const lista = [...titulos].sort((x, y) => (ordemGrupo.get(x.grupo_chave) - ordemGrupo.get(y.grupo_chave))
			|| comparar(x[campo], y[campo], direcao) || comparar(x.documento, y.documento, 'asc') || (x.codigo - y.codigo));
		const pagina = lista.slice(offset, offset + limite).map(arredondar);
		// Subtotais dos grupos que aparecem na página (a tela desenha a linha do grupo antes do primeiro título dele)
		const subtotais = {};
		for (const g of grupos) if (pagina.some((t) => t.grupo_chave === g.chave)) subtotais[g.chave] = arredondar(g);
		return res.json({ ...comum, data: pagina, total: lista.length, subtotais, ordem: campo, direcao });
	} catch (erro) {
		console.error('Erro em relatorio_recebimentos:', erro);
		res.status(500).json({ message: 'Erro ao montar o relatório de recebimentos.' });
	}
};

module.exports.opcoes = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) {
			const e = negado();
			return res.status(e.status).json(e.corpo);
		}
		const permitidas = await filiais.permitidas(req);
		const exibir = await parametro('EXIBIR_NOME_FILIAL');
		const [empresas, projeto, nome] = await Promise.all([
			consultar(`SELECT FILIAL AS valor, CONCAT(FILIAL, ' - ', IFNULL(NULLIF(TRIM(${nomeEmpresa(exibir)}), ''), TRIM(e.RAZAO_SOCIAL))) AS texto
				FROM ${PRI()}.empresas e${permitidas === null ? '' : ` WHERE FILIAL IN (${permitidas.length ? permitidas.map(Number).join(',') : '-1'})`} ORDER BY FILIAL`),
			modulos.ativo('projeto').catch(() => false),
			parametro('EXIBIR_NOME_CLI_FOR'),
		]);
		res.json({
			agrupamentos: cat.agrupamentosPublicos({ projeto }),
			situacoes: Object.entries(cat.SITUACOES).map(([valor, texto]) => ({ valor, texto })),
			tipos_data: Object.entries(cat.TIPOS_DATA).map(([valor, t]) => ({ valor, texto: t.rotulo })),
			empresas,
			nome_exibido: nome === 'F' ? 'F' : 'R',
		});
	} catch (erro) {
		console.error('Erro em relatorio_recebimentos/opcoes:', erro);
		res.status(500).json({ message: 'Erro ao carregar as opções do relatório.' });
	}
};

module.exports.filtros = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId).catch(() => false))) {
		const e = negado();
		return res.status(e.status).json(e.corpo);
	}
	return cat.catalogo(req, res);
};

// Para os testes
module.exports._interno = { contexto, condicoes, condicaoSituacao, sqlTitulos, montarTitulo, aplicarRateio, grupoDe, somar, agrupar, comparar, compararGrupos, cache };
