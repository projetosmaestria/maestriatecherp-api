const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const modulos = require('../../utils/modulos_cliente');
const { sqlComValores } = require('../../utils/filtro_avancado');
const rt = require('../../services/financeiro/relatorio_titulos');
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
 *     rateio, na proporção de cada uma (decisão 9a); o filtro avançado por plano, centro de custo, projeto ou atividade
 *     e os planos fora do resultado valem para cada parte do rateio: só a parte que atende entra (ajuste de 12/12/2026);
 *   - na "Posição em", o título recebido depois da data aparece em aberto (sem o valor recebido) e o pendente também
 *     exclui os perdidos, em caução e em cartório até a data.
 *
 * Permissão 375.01 (Aba Financeiro > Relatório Gerencial > 375). Partes comuns com o relatório de pagamentos (386) em
 * services/financeiro/relatorio_titulos.js; o resultado fica 3 minutos em memória por usuário e filtros.
 */

const PERMISSAO = '375.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Relatório Gerencial &gt; 375 - Relatório de recebimentos';
const VALORES = ['valor', 'desconto', 'acrescimo', 'juros', 'multa', 'valor_pago', 'total_atualizado'];
const cache = new Map();

const { PRI, PUB, FIN, consultar, n, iso, dataOu, inteiro, valida, semData, limpo, telefone, parametro, nomeEmpresa } = rt;

const negado = () => ({
	status: 403,
	corpo: { message: `Você não tem permissão para acessar o relatório de recebimentos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Visualizar (${PERMISSAO})</small>`, permissao: PERMISSAO },
});

/** Permissão, filtros, visibilidade, filtro avançado e colunas da requisição. */
async function contexto(req) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return { erro: negado() };
	const q = req.query || {};

	const tipo = q.tipo === 'analitico' ? 'analitico' : 'sintetico';
	const agrupar = cat.AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'cliente';
	const sit = rt.situacoesDe(q, cat.SITUACOES);
	if (sit.erro) return { erro: sit.erro };
	const tipoData = cat.TIPOS_DATA[q.tipo_data] ? q.tipo_data : 'vencimento';
	const per = rt.periodo(q);
	if (per.erro) return { erro: per.erro };
	const emp = await rt.filiaisDoFiltro(req, q);
	if (emp.erro) return { erro: emp.erro };
	const av = await rt.avancadoDe(q, cat, req);
	if (av.erro) return { erro: av.erro };

	// Visibilidade da listagem de Contas a receber; a permissão da tela é a 375 (não exige a 102.01)
	const acesso = { ...(await receber.acessoRecebimentos(req)), permitido: true };

	const catalogoColunas = cat.colunas();
	const colunas = q.colunas ? colunasValidas(catalogoColunas, q.colunas) : colunasPadrao(catalogoColunas);
	const nomeParametro = await parametro('EXIBIR_NOME_CLI_FOR');
	const nome = ['R', 'F'].includes(q.nome) ? q.nome : (nomeParametro === 'F' ? 'F' : 'R');

	return {
		tipo, agrupar, situacoes: sit.lista, tipoData, ini: per.ini, fim: per.fim, posicao: per.posicao, filiais: emp.lista, avancado: av.compilado, acesso, colunas, nome,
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
	const regraFiliais = rt.condicaoFiliais(ctx.filiais, 'ct_receb.FILIAL');
	if (regraFiliais) cond.push(regraFiliais);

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
	// Planos fora do resultado: pelo plano de cada parte do rateio (o do título quando não tem rateio)
	if (!f.fora_resultado) cond.push(rt.sqlPartes('ct_receb', 'RECEBER_ID').foraResultado);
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

/** SELECT dos títulos (uma linha por parte do rateio que atende, rt.juntarPartes; os grupos e os juros são feitos em memória). */
function sqlTitulos(ctx, exibirFilial) {
	const { cond, repl } = condicoes(ctx);
	return {
		sql: `SELECT ct_receb.CODIGO codigo, rta.ID rateio_id, ct_receb.FILIAL filial, TRIM(ct_receb.DOCUMENTO) documento, ct_receb.PARCELA parcela,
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
		  ${rt.sqlPartes('ct_receb', 'RECEBER_ID').join}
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
		 LIMIT ${rt.LIMITE_LINHAS + 1}`,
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
	rt.projetoAtividade(t, l.projeto_nome, l.atividade_desc);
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

/** Rateio (decisão 9a): o título com rateio entra dividido na proporção de cada linha (services/financeiro/relatorio_titulos.js). */
const aplicarRateio = (titulos, opcoes = {}) => rt.aplicarRateio(titulos, { coluna: 'RECEBER_ID', valores: VALORES, ...opcoes });

/** Resultado (títulos já montados e agrupados), com cache de 3 minutos por usuário e filtros. */
function resultado(ctx, req) {
	const chave = JSON.stringify([rt.P(), ctx.usuario, ctx.agrupar, ctx.situacoes, ctx.tipoData, ctx.ini, ctx.fim, ctx.posicao, ctx.filiais,
		ctx.filtros, ctx.nome, ctx.acesso, ctx.hoje, req.query.avancado || '']);
	const a = cat.AGRUPAMENTOS[ctx.agrupar];
	return rt.cacheado(cache, chave, a, async () => {
		const exibirFilial = await parametro('EXIBIR_NOME_FILIAL');
		const s = sqlTitulos(ctx, exibirFilial);
		const brutas = await consultar(s.sql, s.repl);
		if (brutas.length > rt.LIMITE_LINHAS) return { excedeu: true };
		const { linhas, atende } = rt.juntarPartes(brutas);
		if (linhas.length > rt.LIMITE_TITULOS) return { excedeu: true };
		const regras = await juros.regras(null, linhas.map((l) => l.tipo_recebimento)).catch(() => new Map());
		const dataRef = ctx.posicao || ctx.hoje;
		let titulos = linhas.map((l) => montarTitulo(l, ctx, regras, dataRef));
		// Só as partes do rateio que atendem às condições; dividido nos agrupamentos pelo rateio
		titulos = await aplicarRateio(titulos, { atende, dividir: !!a.rateio });
		return { titulos, data_referencia: dataRef };
	});
}

const CONFIG = {
	agrupamentos: cat.AGRUPAMENTOS,
	get colunas() { return cat.colunas(); },
	valores: VALORES,
	extras: ['cliente_credito'],
	total: 'total_atualizado',
	texto: (t) => `${t.cliente_nome} ${t.cliente_sub} ${t.documento} ${t.grupo_nome} ${t.codigo}`,
	extraGrupo: (itens, a) => (a === cat.AGRUPAMENTOS.cliente ? { cliente_credito: n(itens[0].cliente_credito) } : {}),
};

module.exports.listar = async function (req, res) {
	try {
		const ctx = await contexto(req);
		if (ctx.erro) return res.status(ctx.erro.status).json(ctx.erro.corpo);
		return rt.responder(res, ctx, await resultado(ctx, req), req.query, CONFIG);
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
		const [empresas, projeto, nome] = await Promise.all([
			rt.empresasDoUsuario(req),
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
module.exports._interno = { contexto, condicoes, condicaoSituacao, sqlTitulos, montarTitulo, aplicarRateio, cache };
